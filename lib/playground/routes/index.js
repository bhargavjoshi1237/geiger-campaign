// The playground's stand-ins for this app's /api/* routes, answered from the in-memory seed (see
// ../intercept_fetch.js). Each area keeps its own in ./<area>.js as [method, path, handler] entries; list it here.
// The first match wins, and the last entries answer whatever has no stand-in, so no call ever reaches the server.

import { acquisitionRoutes } from "./acquisition.js";
import { aiRoutes } from "./ai.js";
import { audienceRoutes } from "./audience.js";
import { automationsRoutes } from "./automations.js";
import { campaignsRoutes } from "./campaigns.js";
import { channelsRoutes } from "./channels.js";
import { commerceRoutes } from "./commerce.js";
import { communitiesRoutes } from "./communities.js";
import { creatorsRoutes } from "./creators.js";
import { crmRoutes } from "./crm.js";
import { dataRoutes } from "./data.js";
import { deliverabilityRoutes } from "./deliverability.js";
import { inboxRoutes } from "./inbox.js";
import { integrationsRoutes } from "./integrations.js";
import { reportingRoutes } from "./reporting.js";
import { transactionalRoutes } from "./transactional.js";
import { refuse } from "./demo.js";

export const NOT_IN_DEMO = "This doesn't work in the demo.";

const everythingElse = ["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => [method, "/api/*", () => refuse(NOT_IN_DEMO)]);

export const playgroundApiRoutes = [
  ...audienceRoutes,
  ...campaignsRoutes,
  ...automationsRoutes,
  ...channelsRoutes,
  ...creatorsRoutes,
  ...transactionalRoutes,
  ...deliverabilityRoutes,
  ...crmRoutes,
  ...inboxRoutes,
  ...acquisitionRoutes,
  ...commerceRoutes,
  ...communitiesRoutes,
  ...reportingRoutes,
  ...aiRoutes,
  ...dataRoutes,
  ...integrationsRoutes,
  ...everythingElse,
];
