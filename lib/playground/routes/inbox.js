// Stand-ins for the inbox routes: assigning, routing, tagging and status changes work in memory with the app's own
// routing and reply-time rules. Replies and comments aren't sent anywhere, so they refuse.

import { PLAYGROUND_USER } from "../db.js";
import { change, find, invalid, listOf, now, off, PROJECT, SENDING_OFF, table, uuid } from "./demo.js";
import { openCountsByAssignee, pickAssignee, selectRule, selectSlaPolicy } from "../../inbox/routing.js";
import { slaDeadlines } from "../../inbox/sla.js";

const REPLY_OFF = `${SENDING_OFF} You can add a private note instead.`;
const PRIORITIES = ["low", "normal", "high", "urgent"];
const STATUSES = ["open", "pending", "snoozed", "resolved"];

const picked = (projectId, ids) => (Array.isArray(ids) ? [...new Set(ids)] : []).map((id) => find("conversations", projectId, id)).filter(Boolean);

function systemNote(conversation, body, metadata) {
  const at = now();
  table("conversation_messages").push({
    id: uuid(),
    project_id: conversation.project_id,
    conversation_id: conversation.id,
    direction: "note",
    sender_type: "system",
    sender_id: PLAYGROUND_USER.id,
    body,
    attachments: [],
    status: "sent",
    sent_at: at,
    metadata,
    created_at: at,
    updated_at: at,
    deleted_at: null,
  });
}

function routeOne(projectId, conversation, force) {
  if (!conversation.sla_policy_id && !conversation.first_response_at && conversation.status !== "resolved") {
    const policy = selectSlaPolicy(listOf("sla_policies", projectId).filter((p) => p.active), conversation);
    const due = policy && slaDeadlines(policy, conversation.last_inbound_at || conversation.created_at);
    if (due) change(conversation, { sla_policy_id: policy.id, sla_due_at: due.slaDueAt, resolution_due_at: due.resolutionDueAt });
  }
  if (conversation.assignee_id && !force) return { id: conversation.id, reason: "Already assigned." };
  const firstMessage = listOf("conversation_messages", projectId)
    .filter((m) => m.conversation_id === conversation.id && m.direction === "inbound")
    .sort((a, b) => a.sent_at.localeCompare(b.sent_at))[0]?.body;
  const rule = selectRule(listOf("assignment_rules", projectId).filter((r) => r.active), conversation, { firstMessage });
  if (!rule) return { id: conversation.id, reason: "No routing rule matches." };
  const open = listOf("conversations", projectId).filter((c) => c.assignee_id && ["open", "pending"].includes(c.status));
  const pick = pickAssignee(rule, { openCounts: openCountsByAssignee(open) });
  if (!pick.assigneeId) return { id: conversation.id, reason: pick.reason };
  change(conversation, { assignee_id: pick.assigneeId });
  change(rule, { next_index: pick.nextIndex, assigned_count: (rule.assigned_count || 0) + 1, last_assigned_at: now() });
  systemNote(conversation, `Routed by “${rule.name}”`, { event: "assigned", assigneeId: pick.assigneeId, ruleId: rule.id });
  return { id: conversation.id, assigneeId: pick.assigneeId, ruleId: rule.id, ruleName: rule.name };
}

function assign({ params, body }) {
  const conversations = picked(params.projectId, body?.conversationIds);
  if (!conversations.length) return invalid("Pick at least one conversation.");
  if (body.mode === "auto") {
    const results = conversations.map((c) => routeOne(params.projectId, c, Boolean(body.force)));
    return { mode: "auto", assigned: results.filter((r) => r.assigneeId), skipped: results.filter((r) => !r.assigneeId) };
  }
  const assigneeId = body.assigneeId || null;
  for (const c of conversations) {
    change(c, { assignee_id: assigneeId });
    systemNote(c, assigneeId ? "Assigned" : "Unassigned", { event: assigneeId ? "assigned" : "unassigned", assigneeId });
  }
  return { mode: "manual", assigned: conversations.map((c) => ({ id: c.id, assigneeId })), skipped: [] };
}

const RESOLVED = () => ({ status: "resolved", resolved_at: now(), sla_due_at: null });

// { action: (value, conversation) => the changes, or null when the value makes no sense }
const BULK = {
  resolve: () => ({ ...RESOLVED(), snoozed_until: null, unread_count: 0 }),
  reopen: () => ({ status: "open", resolved_at: null, snoozed_until: null }),
  snooze: (value) => (Date.parse(value) > Date.now() ? { status: "snoozed", snoozed_until: new Date(value).toISOString() } : null),
  priority: (value) => (PRIORITIES.includes(value) ? { priority: value } : null),
  status: (value) => (STATUSES.includes(value) ? { status: value, ...(value === "resolved" ? RESOLVED() : {}) } : null),
  mark_read: () => ({ unread_count: 0 }),
  mark_unread: () => ({ unread_count: 1 }),
  handled_by: (value) => (["bot", "human"].includes(value) ? { handled_by: value } : null),
  tag: (value, c) => (value ? { tags: [...new Set([...(c.tags || []), value])] } : null),
  untag: (value, c) => ({ tags: (c.tags || []).filter((t) => t !== value) }),
};

function bulk({ params, body }) {
  const { action, value } = body || {};
  if (action === "assign" || action === "unassign") {
    return assign({ params, body: { conversationIds: body.conversationIds, mode: "manual", assigneeId: action === "assign" ? value : null } });
  }
  const conversations = picked(params.projectId, body?.conversationIds);
  if (!conversations.length) return invalid("Pick at least one conversation.");
  if (!BULK[action]) return invalid("Unknown bulk action.");
  const wanted = action === "tag" || action === "untag" ? String(value || "").trim().toLowerCase() : value;
  for (const c of conversations) {
    const patch = BULK[action](wanted, c);
    if (!patch) return invalid("That value doesn't work for this action.");
    change(c, patch);
  }
  return { updated: conversations.length };
}

function templates({ params, query }) {
  const rows = listOf("message_templates", params.projectId)
    .filter((t) => t.channel === "whatsapp" && t.status === "approved")
    .filter((t) => !query.connectionId || !t.connection_id || t.connection_id === query.connectionId)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { templates: rows.map((t) => ({ id: t.id, name: t.name, language: t.language, category: t.category, connectionId: t.connection_id, components: t.components || [] })) };
}

const BASE = `${PROJECT}/inbox`;

export const inboxRoutes = [
  ["POST", `${BASE}/assign`, assign],
  ["POST", `${BASE}/bulk`, bulk],
  ["GET", `${BASE}/templates`, templates],
  ["POST", `${BASE}/conversations/:conversationId/reply`, off(REPLY_OFF)],
  ["POST", `${BASE}/conversations/:conversationId/comment`, off(REPLY_OFF)],
];
