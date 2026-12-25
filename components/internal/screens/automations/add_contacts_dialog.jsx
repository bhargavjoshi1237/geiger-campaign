"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Search, UserPlus } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, LogoLoading } from "@geiger/ui";

import { listContacts } from "@/lib/supabase/contacts";
import { enrollContacts } from "@/lib/automations/client";

const plural = (n) => `${n} ${n === 1 ? "contact" : "contacts"}`;

// Adds chosen contacts to a live automation by hand; they start at the first step right away.
export function AddContactsDialog({ open, onOpenChange, projectId, automation, onDone }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [picked, setPicked] = useState([]);
  const [saving, setSaving] = useState(false);
  const [skipped, setSkipped] = useState([]);

  useEffect(() => {
    if (!open || !projectId) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      listContacts(projectId, { search: query, limit: 20 }).then((rows) => {
        if (alive) setResults(rows ?? []);
      });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, projectId, query]);

  const close = (next) => {
    if (!next) {
      setQuery("");
      setPicked([]);
      setSkipped([]);
    }
    onOpenChange(next);
  };

  const toggle = (contact) => setPicked((p) => (p.some((c) => c.id === contact.id) ? p.filter((c) => c.id !== contact.id) : [...p, contact]));

  const add = async () => {
    setSaving(true);
    const res = await enrollContacts(projectId, automation.id, picked.map((c) => c.id));
    setSaving(false);
    if (!res.ok) {
      toast.error(res.error || "Couldn't add the contacts.");
      return;
    }
    if (res.data.added) {
      toast.success(`Added ${plural(res.data.added)}.`);
      onDone?.();
    }
    if (!res.data.skipped.length) {
      close(false);
      return;
    }
    const names = new Map(picked.map((c) => [c.id, c.name]));
    setSkipped(res.data.skipped.map((s) => ({ ...s, name: names.get(s.contactId) || "Contact" })));
    setPicked([]);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add contacts</DialogTitle>
          <DialogDescription>They start at the first step of “{automation.name}” right away, whatever its trigger is.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {skipped.length ? (
            <ul className="space-y-1 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              {skipped.map((s) => (
                <li key={s.contactId}>
                  {s.name} wasn&apos;t added. {s.reason}
                </li>
              ))}
            </ul>
          ) : null}
          <Field label="Contacts" htmlFor="ac-search">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
              <Input id="ac-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, email or phone" className="pl-8" autoFocus />
            </div>
          </Field>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
            {results === null ? (
              <div className="flex justify-center py-6">
                <LogoLoading size={32} aria-label="Searching contacts" />
              </div>
            ) : results.length ? (
              results.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 transition-colors last:border-b-0 hover:bg-surface-hover">
                  <Checkbox checked={picked.some((p) => p.id === c.id)} onCheckedChange={() => toggle(c)} aria-label={`Choose ${c.name}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">{c.name}</span>
                    <span className="block truncate text-xs text-text-secondary">{c.email || c.phone || "No address"}</span>
                  </span>
                  {c.status !== "subscribed" ? <Badge variant="warning">{c.status}</Badge> : null}
                </label>
              ))
            ) : (
              <p className="px-3 py-6 text-center text-sm text-text-secondary">No contacts match.</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            {skipped.length ? "Close" : "Cancel"}
          </Button>
          <Button onClick={add} disabled={!picked.length || saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            {picked.length ? `Add ${plural(picked.length)}` : "Add contacts"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default AddContactsDialog;
