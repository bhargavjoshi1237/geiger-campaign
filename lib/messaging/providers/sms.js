import { notConnected } from "../connections";
import { sendMessage, toE164 } from "@/lib/channels/twilio";
import { channelSettings } from "@/lib/channels/policy";
import { CONSENT_UNKNOWN, deliveryContext, findContact, latestConsent } from "@/lib/channels/records";
import { publicUrl } from "@/lib/server/urls";

// SMS and MMS through Twilio's Messages API. message = { body, from?, attachments? | mediaUrls? | imageUrl? };
// `from` falls back to the connection's default sender. Refuses numbers whose latest SMS consent is opted out
// (STOP) and appends the opt-out notice to a recipient's first message when the SMS settings ask for it.
export const name = "twilio";

const mediaFrom = (message) =>
  [...(message?.attachments || []).map((a) => a?.url), ...(Array.isArray(message?.mediaUrls) ? message.mediaUrls : []), message?.imageUrl]
    .filter((url) => /^https:\/\//i.test(url || ""))
    .slice(0, 10);

export async function send({ db, projectId, deliveryId, to, message, connection, secrets }) {
  if (!connection) return notConnected("SMS");
  const base = { provider: name, connectionId: connection.id };
  if (connection.status !== "connected") return { ...base, status: "not_sent", error: "The SMS connection needs attention — verify it on the SMS screen." };

  const phone = toE164(to);
  if (!phone) return { ...base, status: "failed", error: "The recipient phone number is invalid." };
  const body = String(message?.body ?? message?.text ?? "").trim();
  const mediaUrls = mediaFrom(message);
  if (!body && !mediaUrls.length) return { ...base, status: "failed", error: "An SMS needs text or a picture." };

  const settings = channelSettings(connection);
  const numbers = Array.isArray(connection.config?.numbers) ? connection.config.numbers : [];
  const from = message.from || settings.defaultSender || numbers.find((n) => n.capabilities?.includes("sms"))?.number;
  if (!from) return { ...base, status: "not_sent", error: "Choose a default SMS sender on the SMS screen." };
  const sender = numbers.find((n) => n.number === from);
  if (mediaUrls.length && sender && !sender.capabilities?.includes("mms")) {
    return { ...base, status: "not_sent", error: `${from} can't send pictures or files (MMS). Send text only, or use a number that supports MMS.` };
  }

  const ctx = await deliveryContext(db, deliveryId);
  const contactId = ctx?.contact_id || (await findContact(db, projectId, { phone }))?.id || null;
  const consent = await latestConsent(db, projectId, contactId, "sms");
  if (consent?.status === "opted_out") return { ...base, status: "not_sent", error: "The recipient opted out of SMS (STOP)." };
  if (consent?.status === "unknown") return { ...base, status: "failed", temporary: true, error: CONSENT_UNKNOWN };

  let text = body;
  if (settings.appendOptOutNotice && settings.optOutNotice && !/\bSTOP\b/i.test(body)) {
    const { count } = await db
      .from("deliveries")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("channel", "sms")
      .in("to_address", Array.from(new Set([String(to), phone])))
      .in("status", ["sent", "delivered", "read", "replied"]);
    if (!count) text = [body, settings.optOutNotice].filter(Boolean).join("\n\n");
  }

  const res = await sendMessage(secrets, {
    to: phone,
    from,
    body: text,
    mediaUrls,
    statusCallback: publicUrl("/api/webhooks/twilio/status"),
  });
  const subject = (text || "Picture message").slice(0, 140);
  if (!res.ok) return { ...base, status: "failed", error: res.error.message, uncertain: res.error.uncertain, subject };
  return { ...base, status: "sent", providerId: res.data?.sid || null, subject, cost: Math.abs(Number(res.data?.price)) || 0 };
}
