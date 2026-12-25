"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, Loader2, X } from "lucide-react";
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from "@geiger/ui";

// Picks one row out of any number of them: every keystroke asks the database, so nothing depends on the rows
// that happen to be loaded. value = { id, label } | null; load(term) resolves [{ id, label, sub }].
export function SearchPicker({ value, onChange, load, emptyLabel, searchPlaceholder = "Search…", disabled = false, id, ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [state, setState] = useState({ loading: true, rows: [] });
  const loadRef = useRef(load);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      setState((s) => ({ ...s, loading: true }));
      const rows = await loadRef.current(term.trim());
      if (alive) setState({ loading: false, rows: rows ?? [] });
    }, term ? 250 : 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, term]);

  const choose = (row) => {
    onChange(row);
    setOpen(false);
    setTerm("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" disabled={disabled} aria-label={ariaLabel} className="w-full justify-between border-border bg-surface-card font-normal text-foreground hover:bg-surface-hover">
          <span className={cn("truncate", !value && "text-text-tertiary")}>{value ? value.label : emptyLabel}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-text-tertiary" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-72 border-border bg-surface-subtle p-0">
        <div className="relative border-b border-border p-2">
          <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="h-8 pr-8" autoFocus />
          {state.loading ? <Loader2 className="absolute right-4 top-4 h-4 w-4 animate-spin text-text-tertiary" /> : null}
        </div>
        <div className="max-h-72 overflow-y-auto p-1">
          {value ? (
            <button type="button" onClick={() => choose(null)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-surface-hover hover:text-foreground">
              <X className="h-3.5 w-3.5" /> {emptyLabel}
            </button>
          ) : null}
          {state.rows.map((row) => (
            <button key={row.id} type="button" onClick={() => choose(row)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-foreground hover:bg-surface-hover">
              <span className="min-w-0 flex-1 truncate">
                {row.label}
                {row.sub ? <span className="ml-1.5 text-xs text-text-tertiary">{row.sub}</span> : null}
              </span>
              {value?.id === row.id ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
            </button>
          ))}
          {!state.loading && !state.rows.length ? <p className="px-2 py-6 text-center text-sm text-text-tertiary">{term ? "No matches." : "Nothing here yet."}</p> : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
