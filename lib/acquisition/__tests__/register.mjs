// Runs server code against an in-memory database (./fake_db.mjs): the `@/` alias comes from the playground
// hooks, and the admin client is swapped for the fake one. Run from the app root:
//   node --import ./lib/acquisition/__tests__/register.mjs --test lib/acquisition/__tests__/*.test.mjs
import { register } from "node:module";

register(new URL("../../playground/__tests__/resolve_hooks.mjs", import.meta.url));
register(new URL("./hooks.mjs", import.meta.url));
