// Everything the playground swaps into the data layer while it is mounted (see ./mode.js and
// ./use_playground_mode.js). Campaign builds every Supabase client through lib/supabase/client.js, so createClient
// is the only stand-in; its own /api/* routes are always answered by ./routes, never by the server.

import { playgroundClient } from "./client.js";
import { playgroundApiRoutes } from "./routes/index.js";

export const playgroundHandlers = { createClient: playgroundClient };

export const playgroundRoutes = playgroundApiRoutes;
