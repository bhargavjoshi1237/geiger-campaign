// Stand-ins for the communities routes (a Later tab). Join links can be made and removed in memory; there is no bot
// behind the demo, so linking a chat and posting are switched off.

import { find, invalid, listOf, missing, now, off, PROJECT, refuse, table, uuid } from "./demo.js";

const NO_BOT = "The demo has no Telegram bot, so chats can't be linked or checked.";

function createLink({ params, body }) {
  const channel = find("community_channels", params.projectId, body?.channelId);
  if (!channel) return missing("Channel not found.");
  const name = String(body.name || "").trim() || "Join link";
  const slug = String(body.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  if (slug.length < 3) return invalid("Give the link a longer name.");
  if (listOf("join_links", params.projectId).some((l) => l.slug === slug)) return refuse("That slug is already taken.");
  const at = now();
  const link = {
    id: uuid(),
    project_id: params.projectId,
    channel_id: channel.id,
    slug,
    name,
    platform_url: channel.invite_url || `https://community.example.com/${slug}`,
    utm: body.utm || {},
    clicks: 0,
    joins: 0,
    last_click_at: null,
    last_join_at: null,
    metadata: {},
    created_by: null,
    created_at: at,
    updated_at: at,
    deleted_at: null,
  };
  table("join_links").push(link);
  return { link };
}

function removeLink({ params }) {
  const link = find("join_links", params.projectId, params.linkId);
  if (!link) return missing("Join link not found.");
  link.deleted_at = now();
  return { ok: true, revoked: true };
}

const BASE = `${PROJECT}/communities`;

export const communitiesRoutes = [
  ["POST", `${BASE}/telegram/link`, off(NO_BOT)],
  ["POST", `${BASE}/channels/:channelId/verify`, off(NO_BOT)],
  ["POST", `${BASE}/channels/:channelId/sync`, off(NO_BOT)],
  ["POST", `${BASE}/join-links`, createLink],
  ["DELETE", `${BASE}/join-links/:linkId`, removeLink],
  ["POST", `${BASE}/posts/:postId/publish`, off("Posting is switched off in the demo.")],
];
