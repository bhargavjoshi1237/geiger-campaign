// Stand-ins for the transactional routes. An inbound route is tried on a sample email, as the real test does; a route
// that posts to a web address would have to call out, so it refuses.

import { change, find, missing, now, off, PROJECT, refuse } from "./demo.js";

function testInboundRoute({ params }) {
  const route = find("inbound_routes", params.projectId, params.routeId);
  if (!route) return missing("That route doesn't exist.");
  if (route.action === "forward_webhook") return refuse("The demo doesn't call other addresses.");
  const to = String(route.match_recipient || "inbound@example.com").replace(/\*/g, "test");
  const subject = String(route.match_subject || "Test message").replace(/\*/g, "test");
  const lastResult = { at: now(), test: true, ok: true, error: null, from: "sender@example.com", subject };
  change(route, { metadata: { ...route.metadata, lastResult } });
  return { email: { to, subject }, result: { matched: true, ok: true, action: route.action } };
}

export const transactionalRoutes = [
  ["POST", `${PROJECT}/transactional/templates/:templateId/test`, off()],
  ["POST", `${PROJECT}/transactional/inbound/:routeId/test`, testInboundRoute],
];
