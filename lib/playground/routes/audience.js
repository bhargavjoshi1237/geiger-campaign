// Stand-ins for the Audience routes: the app's own resolver, segment evaluation, lead scoring and CSV import run over
// the in-memory tables, so the numbers are what the real routes would compute.

import { campaignDb } from "../client.js";
import { PLAYGROUND_USER } from "../db.js";
import { change, find, invalid, missing, now, PROJECT } from "./demo.js";
import { CONSENT_CHANNELS } from "../../audience/contact_model.js";
import { importContacts, MAX_IMPORT_ROWS } from "../../audience/import.js";
import { countSegment, resolveAudienceDetailed } from "../../audience/resolve.js";
import { recomputeLeadScores } from "../../audience/scoring.js";

const CHANNELS = new Set(CONSENT_CHANNELS.map((c) => c.key));

async function estimate({ params, body }) {
  const channel = body?.channel || "email";
  if (!CHANNELS.has(channel)) return invalid("Unknown channel.");
  const { recipients, excluded, candidates } = await resolveAudienceDetailed(campaignDb(), params.projectId, body?.audience || {}, { channel });
  return { channel, recipients: recipients.length, candidates, excluded };
}

async function evaluateSegment({ params }) {
  const segment = find("segments", params.projectId, params.segmentId);
  if (!segment) return missing("That segment no longer exists.");
  const { count, total, sampleIds } = await countSegment(campaignDb(), params.projectId, segment);
  change(segment, { contact_count: count, computed_at: now() });
  return { count, total, sampleIds, computedAt: segment.computed_at };
}

async function recompute({ params }) {
  const result = await recomputeLeadScores(campaignDb(), params.projectId);
  return result.rules ? result : invalid("Turn on at least one scoring rule first.");
}

async function importChunk({ params, body }) {
  const rows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rows) return invalid("Send the parsed rows as `rows`.");
  if (rows.length > MAX_IMPORT_ROWS) return invalid(`Send at most ${MAX_IMPORT_ROWS} rows per request.`);
  const options = body.options && typeof body.options === "object" ? body.options : {};
  if (options.consent?.channels?.length && options.consent.attested !== true) return invalid("Confirm these contacts gave consent before recording it.");
  return importContacts(campaignDb(), params.projectId, rows, { ...options, userId: PLAYGROUND_USER.id, ip: null, userAgent: null });
}

export const audienceRoutes = [
  ["POST", `${PROJECT}/audience/estimate`, estimate],
  ["POST", `${PROJECT}/audience/segments/:segmentId/evaluate`, evaluateSegment],
  ["POST", `${PROJECT}/audience/scoring/recompute`, recompute],
  ["POST", `${PROJECT}/audience/import`, importChunk],
];
