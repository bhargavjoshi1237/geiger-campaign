export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@/lib/supabase/admin" || specifier === "@/supabase/components/campaign-client") return { url: new URL("./fake_db.mjs", import.meta.url).href, shortCircuit: true };
  if (specifier === "next/server") return nextResolve("next/server.js", context);
  return nextResolve(specifier, context);
}
