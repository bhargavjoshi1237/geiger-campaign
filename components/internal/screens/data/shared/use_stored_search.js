"use client";

import { useEffect, useRef, useState } from "react";

// Searches the database while a list holds only the newest rows. `term` empty means off. `stamp` changes when a
// row was saved or deleted, so the results are asked for again.
export function useStoredSearch(term, load, stamp = 0) {
  const [state, setState] = useState({ term: "", rows: [], loading: false });
  const loadRef = useRef(load);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    if (!term) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      setState((s) => ({ ...s, loading: true }));
      const rows = await loadRef.current(term);
      if (alive) setState({ term, rows: rows ?? [], loading: false });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [term, stamp]);

  return { rows: term ? state.rows : [], loading: Boolean(term) && (state.loading || state.term !== term) };
}
