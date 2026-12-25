// Reads past PostgREST's per-request row cap: `build()` returns a fresh filtered query with a stable order,
// fetched with .range() until `limit` rows or a short page. Resolves { data, error } like supabase-js.

const PAGE = 1000;
// Pages asked for at once after a full first page, so long lists don't wait for one page after another.
const AT_ONCE = 4;

export async function pagedSelect(build, limit = PAGE) {
  const rows = [];
  for (let from = 0, wanted = 1; from < limit; from += PAGE * wanted, wanted = AT_ONCE) {
    const starts = Array.from({ length: wanted }, (_, i) => from + i * PAGE).filter((start) => start < limit);
    const pages = await Promise.all(starts.map((start) => build().range(start, Math.min(limit, start + PAGE) - 1)));
    for (const [i, { data, error }] of pages.entries()) {
      if (error) return { data: null, error };
      rows.push(...(data || []));
      if ((data?.length || 0) < Math.min(limit, starts[i] + PAGE) - starts[i]) return { data: rows, error: null };
    }
  }
  return { data: rows, error: null };
}
