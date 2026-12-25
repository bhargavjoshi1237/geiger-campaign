// AI & Settings seed: Halcyon Studio's workspace settings row and a short AI assistant history. The history is
// sample text marked "sample"; no model wrote it.

import { PLAYGROUND_PERSON, STUDIO, personId, studioMail } from "./people.js";
import { daysAgo, hoursAgo, record, seedIds } from "./helpers.js";

// AI & Settings code block 1200-1299.
const aid = seedIds({ workspace_setting: 1200, ai_generation: 1201 });

export const SAMPLE_MODEL = "sample";

const generation = (n, created, fields) =>
  record(aid("ai_generation", n), created, { model: SAMPLE_MODEL, campaign_id: null, segment_id: null, created_by: PLAYGROUND_PERSON.id, ...fields });

const BRIEF = {
  title: "Alfama opening week",
  objective: "Fill the first three evenings at the new Atlas café with people who already know the coffee.",
  audienceRationale: "Clients and Lisbon contacts have opened Atlas emails before and can walk there.",
  keyMessage: "Atlas opens in Alfama, and you're invited before the doors open to everyone.",
  offerFraming: "The first coffee is on the house for anyone who brings the invitation.",
  channelPlan: [
    { channel: "email", step: "Invitation", timing: "Ten days before", purpose: "Say where, when and why it matters." },
    { channel: "whatsapp", step: "Reminder with the address", timing: "The day before", purpose: "Reach the ones who opened but didn't answer." },
    { channel: "email", step: "Thank you with photos", timing: "Three days after", purpose: "Keep the people who came." },
  ],
  variants: [
    { label: "A", angle: "The invitation", subject: "You're invited: Atlas opens in Alfama", preheader: "Three evenings, one long counter.", headline: "Come before the doors open", body: "Hi {{first_name|there}},\n\nWe're opening the shutters in Alfama a little early, for people who already know the coffee.\n\nBring this email and the first cup is on us.", cta: "Say you're coming" },
    { label: "B", angle: "The place", subject: "A counter made of old shelves", preheader: "The new Atlas café, before anyone else.", headline: "The shop is smaller than we planned", body: "Hi {{first_name|there}},\n\nThe counter is made from the shelves we took out. There's room for eleven people and a dog.\n\nCome and see it on one of the first three evenings.", cta: "Pick an evening" },
  ],
  subjectLines: ["Three evenings in Alfama", "The first cup is on us", "Atlas has a new address"],
  schedule: { recommendation: "Send ten days ahead, on a weekday morning.", rationale: "People need a weekend in between to make plans." },
  kpis: [
    { metric: "Open rate", target: "45%", rationale: "A small list of people who know the brand." },
    { metric: "Click rate", target: "12%", rationale: "One clear button." },
  ],
};

export function settingsSeed() {
  return {
    workspace_settings: [
      record(aid("workspace_setting", 1), daysAgo(410), {
        // The stores sell in dollars, and amounts in another currency are never added to the totals.
        general: { name: STUDIO.name, timezone: "Europe/Lisbon", locale: "en-US", currency: "USD" },
        sending: { fromName: STUDIO.name, fromEmail: "", replyTo: studioMail("hello"), quietHours: { start: "21:00", end: "08:00" }, weeklyFrequencyCap: 3 },
        tracking: { opens: true, clicks: true, linkDomain: "", utm: { enabled: true, source: "halcyon", medium: "" } },
        advanced: { doubleOptInDefault: true, retentionMonths: 24 },
        billing: {},
        created_by: PLAYGROUND_PERSON.id,
        updated_at: daysAgo(12),
      }),
    ],
    ai_generations: [
      generation(1, daysAgo(11, 3), {
        tool: "subject_lines",
        title: "Kestrel Aero pre-orders open to the waitlist",
        input: { description: "Kestrel Aero pre-orders open to the waitlist", tone: "Bold", count: 6, personalize: true },
        output: {
          lines: [
            { subject: "Kestrel Aero pre-orders are open", preheader: "The waitlist goes first, 48 hours before everyone else.", angle: "news" },
            { subject: "{{first_name|You}}, your Aero is waiting", preheader: "Reserve yours before the public launch.", angle: "personal" },
            { subject: "48 hours of early access", preheader: "The waitlist gets first pick of the launch colours.", angle: "early access" },
            { subject: "Ready to ride the Aero?", preheader: "Pre-orders just opened for the waitlist.", angle: "question" },
            { subject: "The bike we filmed is real", preheader: "Watch the film, then reserve the bike.", angle: "curiosity" },
            { subject: "Reserve your Aero today", preheader: "Fully refundable until it ships.", angle: "benefit" },
          ],
        },
      }),
      generation(2, hoursAgo(30), {
        tool: "copy",
        title: "Summit workshops open for booking",
        input: { prompt: "Summit workshops open for booking", contentType: "sms", tone: "Friendly", length: "Short", useBrandVoice: true },
        output: {
          contentType: "sms",
          voiceUsed: true,
          variants: [
            { label: "Variant A", angle: "News", text: "Halcyon Summit: workshops are open. Twelve seats each. Pick yours: halcyon.example.com/summit Reply STOP to opt out" },
            { label: "Variant B", angle: "Personal", text: "Hi {{first_name|there}}, the summit workshops just opened. Want a seat? halcyon.example.com/summit Reply STOP to opt out" },
            { label: "Variant C", angle: "Benefit", text: "Two hours, twelve people, one thing you can use on Monday. Summit workshops: halcyon.example.com/summit Reply STOP to opt out" },
          ],
        },
      }),
      generation(3, daysAgo(17, 2), {
        tool: "brief",
        title: BRIEF.title,
        input: { goal: "Get people to the opening of the Atlas café in Alfama", goalType: "Event promotion", audience: { kind: "list", id: aid("list", 2) }, offer: "First coffee free", channel: "email", tone: "Warm", constraints: "" },
        output: { brief: BRIEF, sendTime: null, suggestedSendAt: null, baseline: null, audience: { kind: "list", id: aid("list", 2), name: "Clients", size: null } },
        campaign_id: aid("campaign", 9),
        created_by: personId(4),
      }),
      generation(4, daysAgo(5, 4), {
        tool: "segment",
        title: "People who might come to the summit but haven't registered",
        input: { goal: "People who might come to the summit but haven't registered" },
        output: {
          suggestions: [
            {
              name: "Newsletter readers in Lisbon",
              description: "Subscribed contacts tagged Lisbon.",
              rationale: "They live near the venue and already hear from you.",
              match: "all",
              conditions: [{ id: "c1", field: "status", operator: "eq", value: "subscribed" }, { id: "c2", field: "tags", operator: "has", value: "lisbon" }],
              dropped: [],
            },
          ],
        },
      }),
    ],
  };
}
