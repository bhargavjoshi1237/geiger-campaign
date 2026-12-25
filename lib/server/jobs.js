import * as campaigns from "@/lib/campaigns/worker";
import * as automations from "@/lib/automations/worker";
import * as audience from "@/lib/audience/worker";
import * as reports from "@/lib/reporting/worker";
import * as settings from "@/lib/settings/worker";
import * as commerce from "@/lib/commerce/worker";
import * as webhooks from "@/lib/webhooks/worker";
import * as deliverability from "@/lib/deliverability/worker";
import * as social from "@/lib/social/worker";
import * as chat from "@/lib/chat/worker";
import * as communities from "@/lib/communities/worker";
import * as ads from "@/lib/ads/worker";
import * as creators from "@/lib/creators/worker";

// Every scheduled job with the most time (ms) its first turn may take. Each area owns its worker module
// ({ name, run({ db, now, deadline }) }).

// Sending comes first in every run, commerce at its head so a cart it finds abandoned starts its automation in the same run.
const SENDING = [
  { job: commerce, share: 20_000 },
  { job: campaigns, share: 70_000 },
  { job: automations, share: 45_000 },
  { job: webhooks, share: 20_000 },
];

const OTHERS = [
  { job: reports, share: 20_000 },
  { job: chat, share: 20_000 },
  { job: social, share: 60_000 },
  { job: communities, share: 30_000 },
  { job: ads, share: 20_000 },
  { job: creators, share: 20_000 },
  { job: audience, share: 20_000 },
  { job: deliverability, share: 30_000 },
  { job: settings, share: 15_000 },
];

// Starts at the first, fourth or seventh of these: each gets its full time at least every third hour, however busy the rest are.
const STEP = 3;

// The run order at a moment. When a busy run leaves too little time for every job, the next hour starts with others.
export function jobsAt(now) {
  const start = (Math.floor(now / 3_600_000) * STEP) % OTHERS.length;
  return [...SENDING, ...OTHERS.slice(start), ...OTHERS.slice(0, start)];
}

// Jobs that take more turns with the time left over, for as long as they report `more` due work.
export const REPEATING = [campaigns, automations, webhooks, commerce];
