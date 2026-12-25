// Every visible tab finds data in the demo: the reads each screen makes first, run through the real data layer.
//   node --import ./lib/playground/__tests__/register.mjs --test lib/playground/__tests__/tabs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { laterNav, projectNav, settingsNav } from "../../../components/internal/sidebar/projects/sidebar_data.js";
import { playgroundHandlers } from "../handlers.js";
import { enterPlayground, PLAYGROUND_PROJECT } from "../mode.js";

const P = PLAYGROUND_PROJECT.id;
const CRM = ["deals.listDeals", "pipelines.listPipelines", "companies.listCompanies"];
const INBOX = ["conversations.listConversations", "conversations.listRecentMessages", "channel_connections.listConnections", "saved_replies.listSavedReplies"];
const REPORTS = ["report_sources.loadDeliveries", "report_sources.loadReportEvents", "report_sources.loadListsWithMembers", "report_sources.loadSegments", "campaigns.listCampaigns"];
const CREATORS = ["creators.listCreators"];
const AI = ["ai_generations.listGenerations", "campaigns.listCampaigns"];

// { tab: the reads that fill it }, as "file in lib/supabase.function".
const TAB_READS = {
  Overview: [...REPORTS, "contacts.countContacts"],
  Contacts: ["contacts.listContactsPage", "contacts.countContacts", "lists.listLists", "tags.listTags", "custom_fields.listCustomFields"],
  Lists: ["lists.listLists", "lists.listAllMemberships"],
  Segments: ["segments.listSegments", "contacts.listAllContacts"],
  "Tags & Fields": ["tags.listTags", "custom_fields.listCustomFields"],
  "Lead Scoring": ["lead_scoring.listScoringRules", "contacts.listAllContacts"],
  Suppression: ["suppressions.listSuppressions"],
  "All Campaigns": ["campaigns.listCampaigns"],
  "Email Builder": ["campaigns.listCampaigns", "email_templates.listEmailTemplates"],
  Templates: ["email_templates.listEmailTemplates"],
  "Content Blocks": ["content_blocks.listContentBlocks"],
  Personalization: ["custom_fields.listCustomFields", "content_blocks.listContentBlocks", "contacts.listContacts"],
  "A/B Testing": ["campaigns.listCampaigns"],
  "Send-Time Optimization": ["send_time_settings.getSendTimeSettings"],
  Calendar: ["campaigns.listCampaigns"],
  Workflows: ["automations.listAutomations", "automations.listRecentEnrollments"],
  Journeys: ["automations.listAutomations", "automations.listRecentEnrollments"],
  Triggers: ["automations.listAutomations", "automations.getAutomationCursor", "tracked_events.listTrackedEvents"],
  "Conditions & Goals": ["automation_library.listConditionSets", "automation_library.listGoals"],
  Recipes: ["automations.listAutomations"],
  Email: ["channel_connections.listConnections", "deliveries.listDeliveries", "brand_kits.getBrandKit"],
  SMS: ["channel_connections.listConnections", "deliveries.listDeliveries"],
  WhatsApp: ["channel_connections.listConnections", "message_templates.listMessageTemplates"],
  Push: ["channel_connections.listConnections", "push_subscriptions.listPushSubscriptions"],
  "In-App": ["in_app_messages.listInAppMessages", "in_app_messages.countInAppMessages"],
  "Creator Discovery": CREATORS,
  Outreach: [...CREATORS, "creator_outreach.listOutreach", "creator_outreach.listOutreachRecipients", "creator_outreach.listOutreachLog"],
  Collaborations: [...CREATORS, "collaborations.listCollaborations"],
  "UGC Library": [...CREATORS, "ugc_items.listUgcItems"],
  "Affiliate Links": [...CREATORS, "affiliate_links.listAffiliateLinks", "affiliate_links.listAffiliateConversions"],
  Payouts: [...CREATORS, "payouts.listPayouts"],
  "Email API": ["api_keys.listApiKeys", "deliveries.listDeliveries", "transactional_templates.listTransactionalTemplates"],
  "Transactional Templates": ["transactional_templates.listTransactionalTemplates"],
  "Inbound Routing": ["inbound_routes.listInboundRoutes"],
  "Message Logs": ["deliveries.listDeliveries"],
  "IP Warmup": ["warmup_plans.listWarmupPlans"],
  "Inbox Placement": ["placement_tests.listPlacementTests"],
  "Blocklist Monitor": ["blocklist_checks.listBlocklistChecks"],
  "Email Validation": ["email_validations.listEmailValidations"],
  Deals: CRM,
  Pipelines: CRM,
  Tasks: ["crm_tasks.listTasks", "deals.listDeals"],
  Companies: CRM,
  Activity: ["crm_activities.listActivities", "tracked_events.listTrackedEvents"],
  Conversations: INBOX,
  "SMS Inbox": INBOX,
  "WhatsApp Inbox": INBOX,
  "Live Chat": [...INBOX, "chat_widgets.listChatWidgets"],
  Forms: ["forms.listForms", "forms.listFormSubmissions"],
  "Landing Pages": ["landing_pages.listLandingPages", "forms.listForms"],
  Popups: ["popups.listPopups", "forms.listForms"],
  Surveys: ["surveys.listSurveys", "surveys.listSurveyResponses"],
  "Link in Bio": ["bio_pages.listBioPages", "bio_pages.listBioLinks"],
  "Source Tracking": ["tracking_links.listTrackingLinks", "tracking_links.listAttributionEvents"],
  Stores: ["stores.listStores"],
  Products: ["products.listProducts", "products.listProductCategories"],
  Orders: ["orders.listOrders"],
  "Abandoned Carts": ["carts.listCarts"],
  Coupons: ["coupons.listCoupons", "coupons.listRedeemedCodes"],
  Recommendations: ["recommendation_rules.listRecommendationRules", "products.listProducts"],
  "Asset Library": ["assets.listAssets"],
  "Brand Kit": ["brand_kits.getBrandKit"],
  "Image Editor": ["assets.listAssets"],
  Files: ["assets.listAssets"],
  Dashboards: ["dashboards.listDashboards"],
  "Campaign Comparison": REPORTS,
  Engagement: REPORTS,
  Attribution: REPORTS,
  "Deliverability Reports": REPORTS,
  "Custom Reports": [...REPORTS, "reports.listReports"],
  "Campaign Brief": AI,
  "Copy Generator": AI,
  "Subject Lines": AI,
  "Segment Suggestions": AI,
  "Campaign Health": AI,
  "Custom Objects": ["custom_objects.listObjectTypes"],
  Catalogs: ["catalogs.listCatalogs"],
  "Event Tracking": ["event_definitions.listEventDefinitions", "event_definitions.countTrackingIdentities"],
  "Warehouse Sync": ["warehouse_syncs.listWarehouseSyncs", "warehouse_syncs.listSyncRuns"],
  Apps: ["integrations.listIntegrations", "webhook_endpoints.listWebhookEndpoints", "stores.listStores"],
  Webhooks: ["webhook_endpoints.listWebhookEndpoints", "webhook_deliveries.listWebhookDeliveries"],
  "API Keys": ["api_keys.listApiKeys"],
  General: ["workspace_settings.getWorkspaceSettings"],
  "Team & Roles": ["rbac.listRoles", "rbac.listMembers", "rbac.listOrgCandidates"],
  Approvals: ["approvals.getApprovalPolicy", "approvals.listApprovalRequests"],
  Branding: ["brand_kits.getBrandKit"],
  Billing: ["deliveries.countDeliveries", "contacts.countContacts"],
  Connections: ["workspace_settings.listLinkedAccounts"],
  Advanced: ["workspace_settings.getWorkspaceSettings"],
};

const titles = (nav) => nav.flatMap((item) => (item.subItems ? item.subItems.map((s) => s.title) : [item.title]));
const visible = [...titles(projectNav).filter((t) => t !== "Settings"), ...titles(settingsNav)];

enterPlayground(playgroundHandlers);

function isEmpty(value) {
  if (value == null) return true;
  if (typeof value === "number") return value === 0;
  if (Array.isArray(value)) return value.length === 0;
  const lists = Object.values(value).filter(Array.isArray);
  return "rows" in value || "lists" in value ? lists.every((l) => l.length === 0) : Object.keys(value).length === 0;
}

test("the list of tabs here is the one in the menu", () => {
  assert.deepEqual(Object.keys(TAB_READS).sort(), [...visible].sort());
});

for (const [tab, reads] of Object.entries(TAB_READS)) {
  test(`${tab} has data`, async () => {
    for (const read of reads) {
      const [file, name] = read.split(".");
      const layer = await import(`../../supabase/${file}.js`);
      assert.equal(typeof layer[name], "function", `${read} doesn't exist`);
      assert.ok(!isEmpty(await layer[name](P)), `${read} is empty`);
    }
  });
}

test("no read of the data layer fails, including those of the Later tabs", async (t) => {
  const failures = [];
  t.mock.method(console, "error", (...args) => failures.push(args.map((a) => a?.message || String(a)).join(" ")));
  const skip = new Set(["server.js", "admin.js", "client.js", "activity.js"]);
  for (const file of readdirSync(path.join(process.cwd(), "lib", "supabase")).filter((f) => f.endsWith(".js") && !skip.has(f))) {
    const layer = await import(`../../supabase/${file}`);
    for (const [name, read] of Object.entries(layer)) if (typeof read === "function" && /^(list|count|load)(?!.*ToRow)[A-Z]/.test(name)) await read(P);
  }
  assert.deepEqual(failures, []);
  assert.ok(titles(laterNav).length > 0);
});

// The demo's code is part of a public page: nothing it imports may need the server or Node.
test("nothing server-side is reachable from the demo", () => {
  const root = process.cwd();
  const seen = new Set();
  const outside = new Set();
  const resolve = (from, specifier) => {
    const base = specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : path.resolve(path.dirname(from), specifier);
    return [base, `${base}.js`, `${base}.jsx`, path.join(base, "index.js")].find((f) => /\.jsx?$/.test(f) && existsSync(f));
  };
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(/(?:^|\n)\s*(?:(?:import|export)\b[^;'"]*?\bfrom\s*|import\s*)["']([^"'\n]+)["']/g)) {
      const specifier = match[1];
      if (!/^(\.|@\/)/.test(specifier)) outside.add(specifier);
      else {
        const next = resolve(file, specifier);
        assert.ok(next, `${specifier} in ${path.relative(root, file)} doesn't exist`);
        walk(next);
      }
    }
  };
  walk(path.join(root, "lib", "playground", "handlers.js"));
  const server = [...seen].map((f) => path.relative(root, f).replaceAll("\\", "/")).filter((f) => /^lib\/server\/|\/server\/|supabase\/(admin|server)\.js$/.test(f));
  assert.deepEqual(server, []);
  assert.deepEqual([...outside], ["@geiger/rbac"]);
});
