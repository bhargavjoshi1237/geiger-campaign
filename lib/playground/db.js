// The playground's in-memory database. Each area of the demo is built the first time one of its tables is read and
// kept for the rest of the page session, so edits survive tab switches and a reload starts fresh. Bare table names
// serve both client.schema("public") and client.schema("campaign").

import { createMemoryDb } from "./memory_client.js";
import { PLAYGROUND_PERSON } from "./seed/people.js";
import { acquisitionSeed } from "./seed/acquisition.js";
import { audienceSeed, contactsSeed } from "./seed/audience.js";
import { automationsSeed } from "./seed/automations.js";
import { campaignsSeed } from "./seed/campaigns.js";
import { channelsSeed } from "./seed/channels.js";
import { commerceSeed } from "./seed/commerce.js";
import { communitiesSeed } from "./seed/communities.js";
import { contentSeed } from "./seed/content.js";
import { creatorsSeed } from "./seed/creators.js";
import { crmSeed } from "./seed/crm.js";
import { dataSeed } from "./seed/data.js";
import { deliverabilitySeed } from "./seed/deliverability.js";
import { deliveriesSeed } from "./seed/deliveries.js";
import { inboxSeed } from "./seed/inbox.js";
import { integrationsSeed } from "./seed/integrations.js";
import { notificationsSeed } from "./seed/notifications.js";
import { reportingSeed } from "./seed/reporting.js";
import { settingsSeed } from "./seed/settings.js";
import { teamSeed } from "./seed/team.js";
import { transactionalSeed } from "./seed/transactional.js";
import { workspaceSeed } from "./seed/workspace.js";
import { netOfRefunds, rollupCampaignMetrics } from "../campaigns/metrics.js";

// Shaped like a Supabase auth user so the app's session parsing reads it unchanged. `avatar_version: 0` makes
// lib/supabase/user.js use initials instead of a storage URL on the real project.
export const PLAYGROUND_USER = {
  id: PLAYGROUND_PERSON.id,
  email: PLAYGROUND_PERSON.email,
  user_metadata: { full_name: PLAYGROUND_PERSON.name, avatar_url: PLAYGROUND_PERSON.avatar_url, avatar_version: 0 },
  app_metadata: {},
  aud: "authenticated",
  role: "authenticated",
};

// The tables each area fills. deliveries and tracked_events are shared: most areas add rows to them.
export const AREA_TABLES = {
  workspace: ["projects", "organizations", "organization_users", "profiles"],
  team: ["roles", "role_grants"],
  notifications: ["flow_notifications"],
  settings: ["workspace_settings", "ai_generations"],
  campaigns: ["campaigns", "email_templates", "content_blocks", "approval_policies", "approval_requests"],
  engine: ["campaign_sends", "campaign_send_recipients", "send_time_settings"],
  automations: ["automations", "automation_enrollments", "automation_step_logs", "automation_conditions", "automation_goals", "automation_cursors"],
  channels: ["channel_connections", "message_templates", "push_subscriptions", "in_app_messages"],
  transactional: ["transactional_templates", "inbound_routes"],
  commerce: ["stores", "store_imports", "products", "orders", "carts", "coupons", "coupon_codes", "recommendation_rules"],
  creators: ["creators", "creator_outreach", "creator_outreach_recipients", "creator_outreach_steps_log", "collaborations", "ugc_items", "affiliate_links", "affiliate_conversions", "payouts"],
  acquisition: ["forms", "form_submissions", "landing_pages", "popups", "surveys", "survey_responses", "bio_pages", "bio_links", "tracking_links"],
  crm: ["companies", "pipelines", "deals", "crm_tasks", "crm_activities"],
  communities: ["community_channels", "community_posts", "community_groups", "group_rules", "community_group_events", "join_links", "member_snapshots"],
  history: ["deliveries", "tracked_events"],
  audience: ["contacts", "lists", "list_members", "segments", "tags", "custom_fields", "contact_consents", "suppressions", "scoring_rules"],
  inbox: ["conversations", "conversation_messages", "saved_replies", "assignment_rules", "sla_policies", "chat_widgets"],
  content: ["assets", "brand_kits"],
  deliverability: ["sending_domains", "dedicated_ips", "warmup_plans", "placement_tests", "blocklist_checks", "email_validations"],
  reporting: ["dashboards", "reports"],
  data: ["custom_object_types", "custom_object_records", "catalogs", "catalog_items", "event_definitions", "tracking_identities", "warehouse_syncs", "warehouse_sync_runs"],
  integrations: ["api_keys", "webhook_endpoints", "webhook_deliveries", "integrations"],
};

const WITH_HISTORY = ["engine", "automations", "channels", "transactional", "commerce", "creators", "acquisition", "crm", "communities"];

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (!row[key]) continue;
    if (!groups.has(row[key])) groups.set(row[key], []);
    groups.get(row[key]).push(row);
  }
  return groups;
}

// { [area]: () => its rows }, each built once, from the areas it depends on.
export function createAreas() {
  const once = (build) => {
    let rows = null;
    return () => (rows ??= build());
  };
  const people = once(contactsSeed);
  const planned = once(campaignsSeed);

  const areas = {
    workspace: once(workspaceSeed),
    team: once(teamSeed),
    notifications: once(notificationsSeed),
    settings: once(settingsSeed),
    content: once(contentSeed),
    reporting: once(reportingSeed),
    crm: once(crmSeed),
    communities: once(communitiesSeed),
    engine: once(() => deliveriesSeed({ contacts: people(), campaigns: planned().campaigns })),
    automations: once(() => automationsSeed({ contacts: people() })),
    channels: once(() => channelsSeed({ contacts: people(), campaigns: planned().campaigns })),
    // Purchases recorded by campaigns and automations become orders in the stores.
    commerce: once(() => commerceSeed({ trackedEvents: [...areas.engine().tracked_events, ...areas.automations().tracked_events], deliveries: areas.engine().deliveries, contacts: people() })),
    transactional: once(() => transactionalSeed({ contacts: people(), orders: areas.commerce().orders })),
    creators: once(() => creatorsSeed({ orders: areas.commerce().orders })),
    acquisition: once(() => acquisitionSeed({ contacts: people() })),
    inbox: once(() => inboxSeed({ contacts: people() })),
    history: once(() => {
      const all = (table) => WITH_HISTORY.flatMap((area) => areas[area]()[table] || []);
      return { deliveries: all("deliveries"), tracked_events: all("tracked_events") };
    }),
    audience: once(() => audienceSeed({ contacts: people(), history: areas.history() })),
    // Results are counted from the seeded deliveries, never typed in.
    campaigns: once(() => {
      const deliveries = groupBy(areas.history().deliveries, "campaign_id");
      const events = groupBy(areas.history().tracked_events, "campaign_id");
      const rows = planned();
      for (const c of rows.campaigns) if (deliveries.has(c.id)) c.metrics = { ...rollupCampaignMetrics(deliveries.get(c.id), netOfRefunds(events.get(c.id), areas.commerce().orders)), updatedAt: c.updated_at };
      return rows;
    }),
    deliverability: once(() => deliverabilitySeed({ contacts: areas.audience().contacts, campaigns: planned().campaigns })),
    data: once(() => dataSeed({ contacts: areas.audience().contacts, events: areas.history().tracked_events, orders: areas.commerce().orders })),
    integrations: once(() =>
      integrationsSeed({
        contacts: areas.audience().contacts,
        history: areas.history(),
        orders: areas.commerce().orders,
        forms: areas.acquisition().forms,
        submissions: areas.acquisition().form_submissions,
        campaigns: areas.campaigns().campaigns,
        conversations: areas.inbox().conversations,
      }),
    ),
  };
  return areas;
}

// An object that looks like { table: rows } but builds an area only when one of its tables is read.
function lazyTables() {
  const areas = createAreas();
  const tables = {};
  for (const [area, names] of Object.entries(AREA_TABLES)) {
    for (const name of names) {
      let replaced = null;
      Object.defineProperty(tables, name, { enumerable: true, configurable: true, get: () => replaced ?? areas[area]()[name], set: (rows) => (replaced = rows) });
    }
  }
  return tables;
}

export const getPlaygroundDb = createMemoryDb(lazyTables);
