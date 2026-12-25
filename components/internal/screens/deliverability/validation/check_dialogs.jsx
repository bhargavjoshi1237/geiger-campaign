"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { apiPost } from "@/lib/api/client";
import { splitEmails } from "@/lib/deliverability/email_check";
import { listLists } from "@/lib/supabase/lists";
import { listSegments } from "@/lib/supabase/segments";
import { OUTLINE_BUTTON, PRIMARY_BUTTON, number, plural } from "../deliverability_kit";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@geiger/ui";

const PER_CALL = 200;
const MAX_PASTE = 5000;

const EMPTY_RUN = { running: false, done: 0, total: null, skipped: 0, counts: { valid: 0, risky: 0, invalid: 0, unknown: 0 }, error: null, finished: false };
const addCounts = (a, b = {}) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + (b[k] || 0)]));

// Runs one request after another until `next` returns null; closing the dialog stops after the current one.
function useBatchRun(onRows) {
  const [run, setRun] = useState(EMPTY_RUN);
  const stopped = useRef(false);
  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
    };
  }, []);

  const start = async (total, request) => {
    setRun({ ...EMPTY_RUN, running: true, total });
    let cursor = 0;
    while (cursor !== null) {
      const res = await request(cursor);
      if (res.ok) onRows(res.data.rows || []);
      if (stopped.current) return;
      if (!res.ok) {
        setRun((r) => ({ ...r, running: false, error: res.error || "The check stopped.", finished: r.done > 0 }));
        return;
      }
      const { checked, scanned, next, skipped = 0, total: known } = res.progress(res.data);
      setRun((r) => ({ ...r, done: r.done + scanned, skipped: r.skipped + skipped, total: known ?? r.total, counts: addCounts(r.counts, res.data.counts), checked: (r.checked || 0) + checked }));
      cursor = next;
    }
    setRun((r) => ({ ...r, running: false, finished: true }));
  };
  return { run, start };
}

function RunStatus({ run }) {
  if (!run.running && !run.finished && !run.error) return null;
  const { valid, risky, invalid, unknown } = run.counts;
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface-card px-3 py-2.5" aria-live="polite">
      {run.running ? (
        <>
          <Progress value={run.total ? Math.min(100, (run.done / run.total) * 100) : 0} className="h-1.5 bg-surface-hover" />
          <p className="text-xs text-text-secondary">
            Checked {number(run.done)}
            {run.total ? ` of ${number(run.total)}` : ""}. Keep this window open.
          </p>
        </>
      ) : null}
      {run.done ? (
        <p className="text-sm text-foreground">
          {number(valid)} valid, {number(risky)} risky, {number(invalid)} invalid{unknown ? `, ${number(unknown)} unknown` : ""}
          {run.skipped ? <span className="text-text-secondary"> ({number(run.skipped)} skipped)</span> : null}
        </p>
      ) : run.finished ? (
        <p className="text-sm text-text-secondary">There was nothing to check.</p>
      ) : null}
      {run.error ? <p className="text-sm text-red-600 dark:text-red-400">{run.error}</p> : null}
    </div>
  );
}

function RunFooter({ run, onClose, disabled, onStart, label }) {
  return (
    <DialogFooter>
      <Button variant="ghost" onClick={onClose}>{run.running ? "Stop" : run.finished ? "Done" : "Cancel"}</Button>
      {run.finished && !run.error ? null : (
        <Button className={PRIMARY_BUTTON} disabled={disabled || run.running} onClick={onStart}>
          {run.running ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {label}
        </Button>
      )}
    </DialogFooter>
  );
}

export function CheckAddressesDialog({ projectId, onClose, onRows }) {
  const [text, setText] = useState("");
  const { run, start } = useBatchRun(onRows);
  const emails = splitEmails(text);
  const tooMany = emails.length > MAX_PASTE;

  const begin = () =>
    start(emails.length, async (cursor) => {
      const chunk = emails.slice(cursor, cursor + PER_CALL);
      const res = await apiPost(`/api/projects/${projectId}/deliverability/validations`, { emails: chunk });
      const next = cursor + PER_CALL < emails.length ? cursor + PER_CALL : null;
      return { ...res, progress: () => ({ checked: chunk.length, scanned: chunk.length, next }) };
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Check addresses</DialogTitle>
          <DialogDescription>We check the spelling, the domain and its mail server. No email is sent.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Addresses" htmlFor="ev-emails" hint={tooMany ? `Paste up to ${number(MAX_PASTE)} at a time.` : emails.length ? plural(emails.length, "address", "addresses") : "Separate them with new lines, commas or spaces."}>
            <Textarea
              id="ev-emails"
              value={text}
              disabled={run.running}
              onChange={(e) => setText(e.target.value)}
              placeholder={"jordan@example.com\nsales@example.com"}
              className="max-h-72 min-h-[160px] font-mono"
              autoFocus
            />
          </Field>
          <RunStatus run={run} />
        </div>
        <RunFooter run={run} onClose={onClose} disabled={!emails.length || tooMany} onStart={begin} label="Check addresses" />
      </DialogContent>
    </Dialog>
  );
}

export function CheckContactsDialog({ projectId, onClose, onRows }) {
  const [options, setOptions] = useState(null);
  const [scope, setScope] = useState("all");
  const [skipFresh, setSkipFresh] = useState(true);
  const { run, start } = useBatchRun(onRows);

  useEffect(() => {
    let alive = true;
    Promise.all([listLists(projectId), listSegments(projectId)]).then(([lists, segments]) => {
      if (!alive) return;
      setOptions([...(lists || []).map((l) => ({ value: `list:${l.id}`, label: `List: ${l.name}` })), ...(segments || []).map((s) => ({ value: `segment:${s.id}`, label: `Segment: ${s.name}` }))]);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const begin = () => {
    const [type, id] = scope.split(":");
    return start(null, async (cursor) => {
      const res = await apiPost(`/api/projects/${projectId}/deliverability/validations/contacts`, { scope: id ? { type, id } : { type }, cursor, skipFresh });
      return {
        ...res,
        progress: (d) => ({ checked: d.validated, scanned: d.nextCursor - cursor, skipped: d.skipped, total: d.total ?? undefined, next: d.done ? null : d.nextCursor }),
      };
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Check contacts</DialogTitle>
          <DialogDescription>Checks the email address of your existing contacts and saves the result on each one.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Who to check">
            <Select value={scope} onValueChange={setScope} disabled={run.running}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All contacts</SelectItem>
                {(options || []).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <label className="flex items-center gap-2.5 text-sm text-foreground">
            <Checkbox checked={skipFresh} disabled={run.running} onCheckedChange={(v) => setSkipFresh(v === true)} /> Skip contacts checked in the last 30 days
          </label>
          <RunStatus run={run} />
        </div>
        <RunFooter run={run} onClose={onClose} onStart={begin} label="Check contacts" />
      </DialogContent>
    </Dialog>
  );
}

// Asks before blocking addresses, because campaigns and automations skip everyone on the suppression list.
export function SuppressDialog({ rows, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const one = rows.length === 1;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{one ? "Stop sending to this address?" : `Stop sending to ${number(rows.length)} addresses?`}</DialogTitle>
          <DialogDescription>
            {one ? <span className="font-medium text-foreground">{rows[0].email}</span> : "They"} {one ? "goes" : "go"} on your suppression list, so campaigns and automations skip {one ? "it" : "them"}. You can take {one ? "it" : "them"} off again under Audience → Suppression.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" className={OUTLINE_BUTTON} onClick={onClose}>Cancel</Button>
          <Button
            className={PRIMARY_BUTTON}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm(rows);
              setBusy(false);
            }}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Suppress
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
