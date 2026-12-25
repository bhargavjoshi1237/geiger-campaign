// Acquisition seed: forms and who filled them in, landing pages, popups, surveys with their answers, the
// link-in-bio page and the tagged links behind Source Tracking. Counters are counted from the rows, never
// typed in. Tracked_events n=10000..11999.

import { personId } from "./people.js";
import { between, daysAgo, eventRow, hoursAgo, noise, pick, record, seedIds, weighted } from "./helpers.js";
import { demoImage, demoLogo } from "./images.js";

const aid = seedIds({
  form: 660,
  form_submission: 661,
  landing_page: 662,
  popup: 663,
  survey: 664,
  survey_response: 665,
  bio_page: 666,
  bio_link: 667,
  tracking_link: 668,
});

export const formId = (n) => aid("form", n);

const SITE = "https://halcyon.example.com";
const AERO = "https://kestrelbikes.example.com";
const DAY = 86_400_000;
const LATEST = Date.now() - 5 * 60_000;
const iso = (ms) => new Date(Math.min(ms, LATEST)).toISOString();

const field = (id, type, key, label, extra = {}) => ({ id, type, key, label, placeholder: "", helpText: "", required: type === "email", options: [], channel: "", param: "", defaultValue: "", ...extra });
const EMAIL_FIELD = field("f_email", "email", "email", "Email", { placeholder: "you@example.com" });
const NAME_FIELD = field("f_name", "text", "first_name", "First name");
const UTM_FIELD = field("f_utm", "hidden", "utm_source", "utm_source", { param: "utm_source" });

const SETTINGS = {
  listIds: [], tags: [], doubleOptIn: false, consentText: "I'd like to get email from Halcyon Studio. I can leave at any time.", consentChannels: ["email"],
  redirectUrl: "", successMessage: "Thanks, you're on the list.", submitLabel: "Subscribe", title: "", intro: "",
};

const FORMS = [
  {
    n: 1, name: "Newsletter signup", kind: "embedded", status: "live", created: 210, views: 1640,
    description: "In the journal and the site footer.",
    fields: [EMAIL_FIELD, NAME_FIELD, UTM_FIELD],
    settings: { listIds: [aid("list", 1)], title: "Halcyon notes", intro: "One email every other week. What we made and what went wrong.", doubleOptIn: true },
    page: `${SITE}/journal`,
  },
  {
    n: 2, name: "Start a project", kind: "embedded", status: "live", created: 160, views: 412,
    description: "The contact page. Goes to the new business pipeline.",
    fields: [EMAIL_FIELD, NAME_FIELD, field("f_company", "text", "company", "Company"), field("f_budget", "select", "budget", "Budget", { options: ["Under 20k", "20k to 60k", "Over 60k", "Not sure yet"] }), field("f_message", "textarea", "message", "What are you planning?", { required: true })],
    settings: { tags: ["prospect"], title: "Start a project", submitLabel: "Send", successMessage: "Thanks. One of us writes back within a day." },
    page: `${SITE}/contact`,
  },
  {
    n: 3, name: "Aero waitlist", kind: "popup", status: "live", created: 54, views: 0,
    description: "Shown on the Kestrel shop.",
    fields: [EMAIL_FIELD, field("f_size", "select", "frame_size", "Frame size", { options: ["52", "54", "56", "58"] }), field("f_sms", "consent", "sms_consent", "Text me when mine is ready", { channel: "sms" })],
    settings: { listIds: [aid("list", 4)], tags: ["kestrel-aero"], title: "Get the first slot", submitLabel: "Hold my place" },
    page: `${AERO}/aero`,
  },
  {
    n: 4, name: "Summit registration", kind: "landing_page", status: "live", created: 47, views: 0,
    description: "The form on the summit page.",
    fields: [EMAIL_FIELD, NAME_FIELD, field("f_last", "text", "last_name", "Last name"), field("f_ticket", "select", "ticket", "Ticket", { required: true, options: ["Early bird", "Standard", "VIP"] })],
    settings: { listIds: [aid("list", 3)], tags: ["summit-2026"], title: "Save your seat", submitLabel: "Register", successMessage: "You're in. The pass is on its way." },
    page: `${SITE}/p/creative-summit`,
  },
  {
    n: 5, name: "Speaker proposals", kind: "embedded", status: "draft", created: 6, views: 0,
    description: "For next year. Waiting for the dates.",
    fields: [EMAIL_FIELD, NAME_FIELD, field("f_topic", "textarea", "topic", "What would you talk about?", { required: true })],
    settings: { title: "Talk at the summit", submitLabel: "Send my idea" },
    page: `${SITE}/summit/speak`,
  },
];

// Where visitors came from: [source, medium, campaign, how often, site they came from]
const SOURCES = [
  [{ source: "instagram", medium: "social", campaign: "kestrel-aero-launch" }, 6, "https://social.example.com/"],
  [{ source: "newsletter", medium: "email", campaign: "halcyon-notes" }, 5, null],
  [{ source: "partner", medium: "referral", campaign: "designers-list" }, 3, "https://designers.example.com/"],
  [{ source: "search", medium: "cpc", campaign: "aero-brand" }, 2, "https://search.example.com/"],
  [{}, 4, null],
];

const PROJECTS = [
  "We're opening two more rooms in spring and the menu still looks like the first one.",
  "New product line, no packaging yet. It has to survive a wet market stall.",
  "Our annual report is sixty pages. We'd like people to read ten of them.",
  "Enrolment campaign for next autumn. Small budget, patient board.",
  "A brand refresh, nothing dramatic. The logo stays.",
];

const PAGES = [
  {
    n: 1, name: "Creative Summit", slug: "creative-summit", template: "webinar", form: 4, status: "published", created: 47, views: 1284,
    seo: { title: "Halcyon Creative Summit", description: "Two days in Lisbon with twelve speakers and one long lunch.", imageUrl: "", noIndex: false },
    blocks: () => [
      ["hero", { eyebrow: "Two days in Lisbon", heading: "The Creative Summit", subheading: "Twelve speakers, six workshops and one long lunch.", ctaLabel: "Save my seat", ctaHref: "#form", imageUrl: demoImage("summit", 3, 1200, 700), imageAlt: "Evening light over the venue", align: "center" }],
      ["features", { heading: "What you get", items: [{ title: "Small rooms", body: "Workshops of twelve people." }, { title: "Honest talks", body: "Work that failed counts too." }, { title: "Lunch", body: "Long, at one table." }] }],
      ["form", { formId: aid("form", 4), heading: "Register", description: "" }],
    ],
  },
  {
    n: 2, name: "Aero test rides", slug: "aero-test-rides", template: "product", form: 3, status: "published", created: 20, views: 673,
    seo: { title: "Ride the Kestrel Aero", description: "Sixty slots, forty minutes each.", imageUrl: "", noIndex: false },
    blocks: () => [
      ["hero", { eyebrow: "Amsterdam and Lisbon", heading: "Ride it before you decide", subheading: "Forty minutes, your own shoes, a coffee after.", ctaLabel: "Pick a slot", ctaHref: "#form", imageUrl: demoImage("kestrel", 14, 1200, 700), imageAlt: "Riders lining up for a test ride", align: "left" }],
      ["image", { url: demoImage("kestrel", 9, 1200, 600), alt: "Frames in the workshop", caption: "Every frame is checked by hand." }],
      ["cta", { heading: "Sixty slots this month", body: "They went in two days last time.", buttonLabel: "Hold my place", buttonHref: "#form" }],
      ["form", { formId: aid("form", 3), heading: "Your slot", description: "We write back with a time." }],
    ],
  },
  {
    n: 3, name: "Packaging guide", slug: "packaging-guide", template: "lead_capture", form: 1, status: "draft", created: 4, views: 0,
    seo: { title: "", description: "", imageUrl: "", noIndex: true },
    blocks: () => [
      ["hero", { eyebrow: "Free guide", heading: "How we test packaging before print", subheading: "Twelve pages, three mistakes we made for you.", ctaLabel: "Send me the guide", ctaHref: "#form", imageUrl: demoImage("atlas", 1, 1200, 700), imageAlt: "Bags on a shelf", align: "left" }],
      ["form", { formId: aid("form", 1), heading: "Where should we send it?", description: "" }],
    ],
  },
];

const SURVEYS = [
  {
    n: 1, name: "How did we do?", description: "Sent two weeks after a project ends.", status: "live", created: 96, days: 88,
    settings: { kind: "nps", intro: "Two questions, one minute.", thankYouMessage: "Thank you. We read every answer.", submitLabel: "Send" },
    questions: [
      { id: "q1", type: "nps", label: "How likely are you to recommend Halcyon to a friend or colleague?", required: true, options: [], scale: null, long: false },
      { id: "q2", type: "text", label: "What's the main reason for your score?", required: false, options: [], scale: null, long: true },
    ],
    who: [1, 2, 3, 4, 5, 6, 7, 8, 21, 23, 10, 27, 31, 18],
  },
  {
    n: 2, name: "Summit feedback", description: "For everyone who came last year.", status: "live", created: 40, days: 32,
    settings: { kind: "feedback", intro: "", thankYouMessage: "Thanks for taking the time.", submitLabel: "Submit" },
    questions: [
      { id: "q1", type: "rating", label: "How useful were the two days?", required: true, options: [], scale: 5, long: false },
      { id: "q2", type: "multiple", label: "What would you like more of?", required: false, options: ["Workshops", "Talks", "Time to meet people", "Lunch"], scale: null, long: false },
      { id: "q3", type: "single", label: "Would you come again?", required: true, options: ["Yes", "Maybe", "No"], scale: null, long: false },
    ],
    who: [9, 10, 11, 15, 26, 27, 34, 36, 40, 43, 16],
  },
  {
    n: 3, name: "Next workshop", description: "One question for the newsletter.", status: "draft", created: 2, days: 0,
    settings: { kind: "poll", intro: "", thankYouMessage: "Noted!", submitLabel: "Vote" },
    questions: [{ id: "q1", type: "single", label: "Which workshop should we run next?", required: true, options: ["Packaging", "Motion", "Writing"], scale: null, long: false }],
    who: [],
  },
];

const REASONS = [
  "They told us early when something wasn't going to work.",
  "Good work, but the last round took two weeks longer than planned.",
  "Clear people. The files were always where they said they'd be.",
  "The film did more for us than the ads.",
  "Would have liked fewer meetings.",
];

const LINKS = [
  [1, "Aero launch, Instagram", "aero-ig", `${AERO}/aero`, { source: "instagram", medium: "social", campaign: "kestrel-aero-launch" }, 2, 64],
  [2, "Summit, partner list", "summit-partner", `${SITE}/summit/register`, { source: "partner", medium: "referral", campaign: "designers-list" }, null, 38],
  [3, "Aero brand search", "aero-search", `${AERO}/aero/preorder`, { source: "search", medium: "cpc", campaign: "aero-brand" }, null, 27],
  [4, "Atlas café poster", "cafe-poster", "https://atlascoffee.example.com/cafes", { source: "poster", medium: "print", campaign: "atlas-alfama" }, 6, 19],
];

const BIO = [
  ["Watch the Aero film", `${SITE}/work/kestrel-aero`, true, 148],
  ["Creative Summit: get a seat", `${SITE}/summit`, true, 96],
  ["Read the journal", `${SITE}/journal`, true, 61],
  ["Work with us", `${SITE}/contact`, true, 34],
  ["Spring open day", `${SITE}/open-day`, false, 12],
];

export function acquisitionSeed({ contacts = [] } = {}) {
  const events = [];
  const event = (at, fields) => events.push(eventRow(10001 + events.length, iso(at), fields));
  const source = (n) => SOURCES[weighted(n, SOURCES.map((s, i) => [i, s[1]]))];

  // Everybody who joined through a form left a submission behind.
  const submissions = [];
  const submit = (form, contact, at, data, consent = { email: true }) => {
    const [utm, , referrer] = source(submissions.length * 17 + form.n);
    const row = record(aid("form_submission", submissions.length + 1), iso(at), {
      form_id: aid("form", form.n),
      contact_id: contact.id,
      landing_page_id: form.n === 4 ? aid("landing_page", 1) : null,
      popup_id: form.n === 3 ? aid("popup", 1) : null,
      status: form.settings.doubleOptIn ? "confirmed" : "received",
      data: { email: contact.email, ...(contact.first_name && form.fields.includes(NAME_FIELD) ? { first_name: contact.first_name } : {}), ...data },
      consent,
      source_url: form.page,
      referrer,
      utm,
      ip: null,
      user_agent: null,
      confirmed_at: form.settings.doubleOptIn ? iso(at + 9 * 60_000) : null,
    });
    submissions.push(row);
    event(at - 4 * 60_000, { name: "page_viewed", contact_id: contact.id, url: form.page, referrer, utm, properties: { url: form.page } });
    event(at, { name: "form_submitted", source: "form", contact_id: contact.id, url: form.page, referrer, utm, properties: { formId: aid("form", form.n), formName: form.name, submissionId: row.id, landingPageId: row.landing_page_id, popupId: row.popup_id, listIds: form.settings.listIds || [], created: true } });
  };

  for (const [i, c] of contacts.entries()) {
    const n = i + 1;
    if (!c.email) continue;
    const tags = c.tags || [];
    const joined = Date.parse(c.created_at);
    if (tags.includes("prospect")) {
      submit(FORMS[1], c, joined, { company: c.attributes?.company || "", budget: pick(FORMS[1].fields[3].options, n * 5), message: PROJECTS[n % PROJECTS.length] }, {});
    } else if (c.source === "form") {
      submit(FORMS[0], c, joined, {});
    }
    if (tags.includes("summit-2026")) submit(FORMS[3], c, Date.parse(daysAgo(38 - (n % 24))), { last_name: c.last_name, ticket: pick(["Early bird", "Standard", "VIP"], n * 3) });
    if (tags.includes("kestrel-aero")) submit(FORMS[2], c, Date.parse(daysAgo(44 - n)), { frame_size: pick(["52", "54", "56", "58"], n * 7), sms_consent: Boolean(c.phone) }, { email: true, sms: Boolean(c.phone) });
  }

  // Tagged links: mostly strangers, some known contacts.
  const tracking = LINKS.map(([n, name, slug, destination, utm, campaign, clicks]) => {
    let last = null;
    for (let k = 0; k < clicks; k += 1) {
      const at = Date.now() - noise(n * 401 + k) * 40 * DAY - 3_600_000;
      if (!last || at > last) last = at;
      const known = noise(n * 409 + k) < 0.3 ? between(n * 419 + k, 1, 44) : null;
      event(at, { name: "link_clicked", contact_id: known ? aid("contact", known) : null, anonymous_id: known ? null : `anon_${n}_${k % 23}`, campaign_id: campaign ? aid("campaign", campaign) : null, url: destination, utm, properties: { linkId: aid("tracking_link", n), slug, destination } });
    }
    return record(aid("tracking_link", n), daysAgo(46 - n * 3), { name, slug, destination_url: destination, utm, campaign_id: campaign ? aid("campaign", campaign) : null, clicks, last_clicked_at: iso(last), created_by: personId(10) });
  });

  const responses = [];
  for (const s of SURVEYS) {
    s.who.forEach((c, i) => {
      const seed = s.n * 701 + c;
      const at = Date.parse(daysAgo(s.days - i * (s.days / (s.who.length + 1)), noise(seed) * 9));
      const nps = weighted(seed, [[10, 5], [9, 4], [8, 3], [7, 2], [6, 1], [4, 1]]);
      const answers =
        s.n === 1
          ? { q1: nps, ...(i % 3 !== 2 ? { q2: REASONS[(c + i) % REASONS.length] } : {}) }
          : { q1: weighted(seed, [[5, 5], [4, 4], [3, 1]]), q2: s.questions[1].options.filter((_, k) => noise(seed * 3 + k) < 0.45), q3: weighted(seed * 5, [["Yes", 7], ["Maybe", 2], ["No", 1]]) };
      const row = record(aid("survey_response", responses.length + 1), iso(at), { survey_id: aid("survey", s.n), contact_id: aid("contact", c), answers, source_url: `${SITE}/s/${aid("survey", s.n)}`, utm: {}, ip: null, user_agent: null });
      responses.push(row);
      event(at, { name: "survey_completed", contact_id: row.contact_id, url: row.source_url, properties: { surveyId: row.survey_id, surveyName: s.name, responseId: row.id, npsScore: s.n === 1 ? nps : null, npsCategory: s.n === 1 ? (nps >= 9 ? "promoter" : nps <= 6 ? "detractor" : "passive") : null } });
    });
  }

  const newest = (rows) => rows.reduce((max, r) => (!max || r.created_at > max ? r.created_at : max), null);
  const sent = (key, id) => submissions.filter((s) => s[key] === id);

  return {
    forms: FORMS.map((f) => {
      const own = sent("form_id", aid("form", f.n));
      return record(aid("form", f.n), daysAgo(f.created), {
        name: f.name, description: f.description, kind: f.kind, status: f.status, fields: f.fields, settings: { ...SETTINGS, ...f.settings },
        submission_count: own.length, view_count: f.views || own.length * 6, last_submission_at: newest(own), created_by: personId(10), updated_at: daysAgo(Math.min(f.created, 6 + f.n)),
      });
    }),
    form_submissions: submissions,
    landing_pages: PAGES.map((p) =>
      record(aid("landing_page", p.n), daysAgo(p.created), {
        name: p.name, slug: p.slug, template: p.template, seo: p.seo, status: p.status, form_id: aid("form", p.form),
        blocks: p.blocks().map(([type, props], i) => ({ id: `lp${p.n}_${i + 1}`, type, props })),
        published_at: p.status === "published" ? daysAgo(p.created - 1) : null, views: p.views, conversions: sent("landing_page_id", aid("landing_page", p.n)).length, created_by: personId(5), updated_at: daysAgo(Math.min(p.created, 3 * p.n)),
      }),
    ),
    popups: [
      record(aid("popup", 1), daysAgo(50), {
        name: "Aero waitlist", form_id: aid("form", 3), status: "active", trigger: { type: "scroll", value: 40 },
        targeting: { urls: { mode: "include", patterns: ["/aero*"] }, devices: ["desktop", "mobile"], frequency: { type: "days", days: 14 } },
        design: { layout: "slide_in", position: "bottom_right", headline: "Get the first slot", body: "Leave your size. We write when it's built.", imageUrl: demoImage("kestrel", 2, 640, 360), showClose: true },
        impressions: 386, conversions: sent("popup_id", aid("popup", 1)).length, created_by: personId(5), updated_at: daysAgo(9),
      }),
      record(aid("popup", 2), daysAgo(12), {
        name: "Journal exit", form_id: aid("form", 1), status: "paused", trigger: { type: "exit_intent", value: null },
        targeting: { urls: { mode: "include", patterns: ["/journal*"] }, devices: ["desktop"], frequency: { type: "once" } },
        design: { layout: "modal", position: "center", headline: "One email, every other week", body: "What we made and what went wrong.", imageUrl: "", showClose: true },
        impressions: 212, conversions: 0, created_by: personId(10), updated_at: daysAgo(5),
      }),
    ],
    surveys: SURVEYS.map((s) => {
      const own = responses.filter((r) => r.survey_id === aid("survey", s.n));
      return record(aid("survey", s.n), daysAgo(s.created), { name: s.name, description: s.description, status: s.status, questions: s.questions, settings: s.settings, response_count: own.length, last_response_at: newest(own), created_by: personId(2), updated_at: daysAgo(Math.min(s.created, 7)) });
    }),
    survey_responses: responses,
    bio_pages: [
      record(aid("bio_page", 1), daysAgo(85), {
        slug: "halcyon", title: "Halcyon Studio", bio: "Brand, campaign and event work. Lisbon and Brooklyn.", avatar_url: demoLogo("#E8613C", "#1F2937"),
        theme: { useBrandKit: true, buttonStyle: "solid", primaryColor: "", textColor: "", backgroundColor: "" }, status: "published", metadata: { views: 912 }, created_by: personId(10), updated_at: daysAgo(6),
      }),
    ],
    bio_links: BIO.map(([label, url, active, clicks], i) => record(aid("bio_link", i + 1), daysAgo(80 - i * 9), { page_id: aid("bio_page", 1), label, url, position: i, active, clicks, updated_at: hoursAgo(7 + i) })),
    tracking_links: tracking,
    tracked_events: events,
  };
}
