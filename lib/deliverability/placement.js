import { dispatch } from "@/lib/messaging/dispatch";
import { isEmailConfigured } from "@/lib/email/client";
import { loadEmailIdentity } from "@/lib/email/identity";
import { messageContext, testMessage } from "@/lib/campaigns/messages";
import { ApiError, badRequest, notConfigured } from "@/lib/server/http";
import { lookupMx, mapLimit } from "./dns.js";
import { parseEmail } from "./email_check.js";
import { MAX_SEEDS, mailboxProvider, runPreflight } from "./preflight.js";

// Inbox placement (server-only): one real email per mailbox the user controls, built and sent the way a campaign is.
// Where each copy landed is recorded by the user; there is no inbox API to read it automatically.

const DELIVERED = new Set(["sent", "delivered", "queued"]);
// A run that died mid-send can be picked up again after this long; its idempotency keys stop double sends.
const STALE_MS = 5 * 60_000;

// Business mailboxes: name the host from its MX so results group by Google Workspace / Microsoft 365.
async function refineProvider(email, provider) {
  if (provider !== "Other") return provider;
  const domain = email.split("@")[1];
  const mx = await lookupMx(domain);
  const host = String(mx.answers[0]?.exchange || "").toLowerCase();
  if (host.endsWith("google.com") || host.endsWith("googlemail.com")) return "Google Workspace";
  if (host.endsWith("protection.outlook.com")) return "Microsoft 365";
  if (host.includes("yahoodns") || host.includes("yahoo.com")) return "Yahoo";
  if (host.includes("zoho")) return "Zoho";
  return "Other";
}

// The campaign being tested, or a stand-in holding the test's own subject and message.
async function testCampaign(db, projectId, test) {
  if (test.content_source !== "campaign") {
    return { id: test.id, project_id: projectId, name: test.name, channel: "email", subject: test.subject, html: test.html, content: {}, metadata: {} };
  }
  const { data: campaign } = test.campaign_id
    ? await db.from("campaigns").select("*").eq("project_id", projectId).eq("id", test.campaign_id).is("deleted_at", null).maybeSingle()
    : { data: null };
  if (!campaign) throw badRequest("The campaign this test uses no longer exists.");
  if (campaign.channel !== "email") throw badRequest("Pick an email campaign.");
  return campaign;
}

export async function sendPlacementTest(db, { projectId, test, userId = null }) {
  const stale = test.status === "sending" && Date.now() - Date.parse(test.updated_at) > STALE_MS;
  if (!["draft", "failed"].includes(test.status) && !stale) throw badRequest("This test was already sent. Use Test again to run a new one.");
  if (!isEmailConfigured()) throw notConfigured("Email sending isn't switched on for this Geiger Campaign yet, so tests can't go out.");
  const seeds = (Array.isArray(test.seed_addresses) ? test.seed_addresses : [])
    .map((s) => parseEmail(s?.email))
    .filter((s) => s.ok)
    .slice(0, MAX_SEEDS);
  if (!seeds.length) throw badRequest("Add at least one mailbox you can sign in to.");

  const [campaign, identity] = await Promise.all([testCampaign(db, projectId, test), loadEmailIdentity(db, projectId)]);
  const ctx = messageContext(campaign, identity, { connectionId: identity.sender?.connectionId || null });
  // Same email as the campaign, minus the "[Test]" mark, so filters see what subscribers will get.
  const buildFor = async (email) => {
    const message = await testMessage(ctx, { id: null, first_name: "", last_name: "", email, attributes: {} })();
    return { ...message, subject: message.subject.replace(/^\[Test\] /, ""), label: "campaign.placement_test" };
  };
  const sample = await buildFor(seeds[0].email);
  if (!sample.subject || !sample.html) throw badRequest("The test needs a subject and a message.");
  const preflight = runPreflight({ subject: sample.subject, html: sample.html });

  // Compare-and-set, so two clicks can't both send.
  const { data: claimed } = await db
    .from("placement_tests")
    .update({ status: "sending", preflight })
    .eq("id", test.id)
    .eq("status", test.status)
    .eq("updated_at", test.updated_at)
    .select("id")
    .maybeSingle();
  if (!claimed) throw new ApiError(409, "This test is already being sent.", "already_sending");

  const attempt = Number(test.metadata?.attempts || 0) + 1;
  const results = await mapLimit(seeds, 4, async (seed) => {
    const provider = await refineProvider(seed.email, mailboxProvider(seed.email));
    const res = await dispatch({
      projectId,
      channel: "email",
      to: seed.email,
      connectionId: ctx.connectionId,
      source: { type: "test", id: test.id },
      idempotencyKey: `placement:${test.id}:${attempt}:${seed.email}`,
      message: await buildFor(seed.email),
      metadata: { placementTestId: test.id },
    });
    return {
      email: seed.email,
      provider,
      placement: "pending",
      deliveryId: res.deliveryId || null,
      deliveryStatus: res.status,
      error: res.error || null,
      recordedAt: null,
    };
  });

  const delivered = results.some((r) => DELIVERED.has(r.deliveryStatus));
  const { data, error } = await db
    .from("placement_tests")
    .update({
      status: delivered ? "awaiting_results" : "failed",
      results,
      subject: sample.subject,
      sent_at: delivered ? new Date().toISOString() : null,
      metadata: { ...(test.metadata || {}), attempts: attempt, sentBy: userId },
    })
    .eq("id", test.id)
    .select("*")
    .single();
  if (error) {
    console.error("[deliverability.placement.save]", error.message);
    return null;
  }
  return data;
}
