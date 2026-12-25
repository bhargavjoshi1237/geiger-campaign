"use client";

import React, { useState } from "react";
import { BarChart3, ListChecks, Loader2, RotateCcw, Save, Send, Settings2, Trash2 } from "lucide-react";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { PLACEMENTS } from "@/lib/deliverability/preflight";
import { CheckBadge, DANGER_ICON_BUTTON, OUTLINE_BUTTON, PRIMARY_BUTTON, formatDateTime } from "../deliverability_kit";
import { TEST_STATUS_MAP, htmlToMessage, isEditable, parseSeeds, seedsText, summaryOf, testProblem, textToHtml, wasSent } from "./placement_model";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  SectionCard,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatGrid,
  Textarea,
} from "@geiger/ui";
import { statValue } from "@/components/internal/shared/stat_value";

const TEST_NAV = [
  { key: "results", label: "Results", icon: BarChart3, desc: "Look in each mailbox and record where the email landed." },
  { key: "setup", label: "Setup", icon: Settings2, desc: "The email to send and the mailboxes to send it to." },
  { key: "checks", label: "Content checks", icon: ListChecks, desc: "Things in the email that spam filters look at." },
];
const SOURCES = [
  { value: "campaign", label: "A campaign" },
  { value: "custom", label: "Write one here" },
];
const percent = (n) => (n === null ? "—" : `${n}%`);

export const toForm = (t) => ({
  name: t.name || "",
  contentSource: t.contentSource || "campaign",
  campaignId: t.campaignId || "",
  subject: t.subject || "",
  message: htmlToMessage(t.html),
  seedText: seedsText(t.seeds || []),
});

// The row patch for a filled-in form.
export function fromForm(form) {
  const custom = form.contentSource === "custom";
  return {
    name: form.name.trim(),
    contentSource: form.contentSource,
    campaignId: custom ? null : form.campaignId,
    subject: custom ? form.subject.trim() : "",
    html: custom ? textToHtml(form.message) : "",
    seeds: parseSeeds(form.seedText).seeds,
  };
}

export function SetupFields({ form, set, campaigns, disabled }) {
  return (
    <div className="grid gap-5">
      <Field label="Test name" htmlFor="pl-name">
        <Input id="pl-name" value={form.name} disabled={disabled} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. January newsletter" />
      </Field>
      <Field label="Email to test">
        <SegmentedTabs tabs={SOURCES} value={form.contentSource} onChange={(v) => !disabled && set("contentSource")(v)} fullWidth />
      </Field>
      {form.contentSource === "campaign" ? (
        <Field label="Campaign" hint="Sent with the same sender, subject, content and footer your subscribers get.">
          <Select value={form.campaignId} onValueChange={set("campaignId")} disabled={disabled}>
            <SelectTrigger className="w-full"><SelectValue placeholder={campaigns.length ? "Pick a campaign" : "No email campaigns yet"} /></SelectTrigger>
            <SelectContent>{campaigns.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      ) : (
        <>
          <Field label="Subject" htmlFor="pl-subject">
            <Input id="pl-subject" value={form.subject} disabled={disabled} onChange={(e) => set("subject")(e.target.value)} placeholder="The subject you plan to use" />
          </Field>
          <Field label="Message" htmlFor="pl-message" hint="Your footer and unsubscribe link are added, like in a campaign.">
            <Textarea id="pl-message" value={form.message} disabled={disabled} onChange={(e) => set("message")(e.target.value)} className="min-h-[120px]" />
          </Field>
        </>
      )}
      <Field label="Your test mailboxes" htmlFor="pl-seeds" hint="Up to 25 addresses you can sign in to, one per line. Mix Gmail, Outlook, Yahoo and iCloud if you can.">
        <Textarea id="pl-seeds" value={form.seedText} disabled={disabled} onChange={(e) => set("seedText")(e.target.value)} placeholder={"you@gmail.com\nyou@outlook.com"} className="min-h-[100px] font-mono" />
      </Field>
    </div>
  );
}

function Results({ test, saving, canManage, onRecord }) {
  if (isEditable(test) && !test.results.length) {
    return <EmptyState icon={Send} title="Not sent yet" description="Send the test, then come back here to record where each copy landed." className="rounded-xl border border-border bg-surface-subtle" />;
  }
  const summary = summaryOf(test);
  const columns = [
    {
      key: "email",
      header: "Mailbox",
      render: (r) => (
        <div className="flex min-w-0 flex-col">
          <span className="max-w-[260px] truncate font-medium text-foreground">{r.email}</span>
          <span className="text-xs text-text-secondary">{r.provider}</span>
        </div>
      ),
    },
    {
      key: "placement",
      header: "Where it landed",
      render: (r) =>
        wasSent(r) ? (
          <Select value={r.placement || "pending"} onValueChange={(v) => onRecord(r.email, v)} disabled={!canManage || saving}>
            <SelectTrigger className="w-52" aria-label={`Where the copy to ${r.email} landed`}><SelectValue /></SelectTrigger>
            <SelectContent>{PLACEMENTS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
        ) : (
          <span className="text-sm text-red-600 dark:text-red-400">{r.error || "This copy wasn't sent."}</span>
        ),
    },
    { key: "recorded", header: "Recorded", className: "whitespace-nowrap text-muted-foreground", render: (r) => (r.recordedAt ? formatDateTime(r.recordedAt) : "—") },
  ];
  return (
    <div className="space-y-6">
      {test.status === "awaiting_results" ? (
        <SectionCard title="What to do now">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-text-secondary">
            <li>Sign in to each mailbox below. Give the email a few minutes to arrive.</li>
            <li>Look for <span className="font-medium text-foreground">{test.subject}</span> in the inbox, the Promotions tab and the spam folder.</li>
            <li>Pick where you found it. We can&apos;t look inside your mailboxes, so this part is by hand.</li>
          </ol>
        </SectionCard>
      ) : null}
      <StatGrid
        columns={3}
        stats={[
          { label: "Arrived in the inbox", value: statValue(percent(summary.inboxRate)), hint: "Including Promotions and other tabs" },
          { label: "Went to spam", value: statValue(percent(summary.spamRate)) },
          { label: "Recorded", value: `${summary.recorded} of ${summary.total}`, hint: "Rates use the mailboxes you recorded" },
        ]}
      />
      <DataTable columns={columns} data={test.results} getRowKey={(r) => r.email} />
    </div>
  );
}

function Checks({ test }) {
  const checks = test.preflight?.checks || [];
  if (!checks.length) return <EmptyState icon={ListChecks} title="Not checked yet" description="The email is checked when the test is sent." className="rounded-xl border border-border bg-surface-subtle" />;
  return (
    <SectionCard bodyPadding={false}>
      <ul className="divide-y divide-border">
        {checks.map((c) => (
          <li key={c.key} className="flex items-start justify-between gap-4 px-5 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{c.label}</p>
              <p className="text-sm text-text-secondary">{c.detail}</p>
            </div>
            <CheckBadge status={c.status} />
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

export function PlacementEditor({ record, campaigns, canManage, onBack, onSave, onSend, onRecord, onRepeat, onDelete }) {
  const [form, setForm] = useState(() => toForm(record));
  const [busy, setBusy] = useState(null);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const editable = isEditable(record) && canManage;
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(record));
  const problem = testProblem(form);

  const run = (key, fn) => async (...args) => {
    setBusy(key);
    await fn(...args);
    setBusy(null);
  };
  const persist = async (options) => {
    const saved = await onSave(record.id, fromForm(form), options);
    if (saved) setForm(toForm(saved));
    return saved;
  };
  const save = run("save", () => persist());
  const send = run("send", async () => {
    if (dirty && !(await persist({ quiet: true }))) return;
    await onSend(record.id);
  });

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Back", onClick: onBack }}
      title={record.name}
      status={record.status}
      statusMap={TEST_STATUS_MAP}
      badges={record.sentAt ? <span className="text-xs text-text-tertiary">Sent {formatDateTime(record.sentAt)}</span> : null}
      actions={
        canManage ? (
          <>
            <Button variant="ghost" size="icon" aria-label="Delete test" className={DANGER_ICON_BUTTON} onClick={() => onDelete(record)}>
              <Trash2 className="h-4 w-4" />
            </Button>
            {editable ? (
              <>
                <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || !!problem || !!busy} onClick={save}>
                  {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
                </Button>
                <Button className={PRIMARY_BUTTON} disabled={!!problem || !!busy} onClick={send}>
                  {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
                </Button>
              </>
            ) : (
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={!!busy} onClick={run("repeat", () => onRepeat(record))}>
                {busy === "repeat" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Test again
              </Button>
            )}
          </>
        ) : null
      }
      nav={TEST_NAV}
      defaultSection={record.status === "draft" ? "setup" : "results"}
    >
      {({ active }) => (
        <>
          {active === "results" ? <Results test={record} saving={busy === "record"} canManage={canManage} onRecord={run("record", (email, placement) => onRecord(record, email, placement))} /> : null}
          {active === "setup" ? (
            <SectionCard bare title="The test" description={editable ? problem || "Send it when you're ready. It really goes to these mailboxes." : "This test was already sent. Use Test again to change it."}>
              <SetupFields form={form} set={set} campaigns={campaigns} disabled={!editable} />
            </SectionCard>
          ) : null}
          {active === "checks" ? <Checks test={record} /> : null}
        </>
      )}
    </EditorShell>
  );
}

export default PlacementEditor;
