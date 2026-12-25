"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Activity, CheckCircle2, Eye, Globe, KeyRound, Loader2, Pause, Pencil, Play, Plus, RefreshCw, Send, Trash2, Webhook, XCircle, Zap } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { CodeBlock } from "@/components/internal/screens/data/shared/code_block";
import { DANGER_BUTTON, DANGER_ICON_BUTTON, OUTLINE_BUTTON } from "@/components/internal/screens/data/shared/format";
import { useDataFormat } from "@/components/internal/screens/data/shared/use_data_format";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { apiPost } from "@/lib/api/client";
import { hostOf } from "@/lib/integrations/catalog";
import { listWebhookEndpoints, normalizeWebhookEndpoint, softDeleteWebhookEndpoint, updateWebhookEndpoint } from "@/lib/supabase/webhook_endpoints";
import { normalizeWebhookDelivery } from "@/lib/supabase/webhook_deliveries";
import { ALL_EVENTS, WEBHOOK_EVENTS, isSubscribed, webhookEnvelope, webhookEvent } from "@/lib/webhooks/catalog";
import { destinationUrlError } from "@/lib/webhooks/urls";
import { DeliveryLog, toastDelivery } from "./shared/delivery_log";
import { EventPicker } from "./shared/event_picker";
import { SecretDialog } from "./shared/secret_dialog";
import { SignatureDocs } from "./shared/signature_docs";
import {
  ActionMenu,
  Badge,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Label,
  LoadingArea,
  ScreenHeader,
  SearchInput,
  SectionCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  SettingsList,
  StatsBar,
  StatusPill,
  Switch,
  Toolbar,
} from "@geiger/ui";

const MANAGE = "campaign.integration.manage";

const STATUS_MAP = {
  active: { label: "Active", variant: "success" },
  failing: { label: "Failing", variant: "danger" },
  disabled: { label: "Paused", variant: "warning" },
};

const STATUS_FILTER_OPTIONS = [{ value: "all", label: "All statuses" }, ...Object.entries(STATUS_MAP).map(([value, m]) => ({ value, label: m.label }))];
const EVENT_FILTER_OPTIONS = [{ value: "all", label: "All events" }, ...WEBHOOK_EVENTS.map((e) => ({ value: e.key, label: e.label }))];

const WEBHOOK_NAV = [
  { key: "endpoint", label: "Endpoint", icon: Globe, desc: "Where events go, and whether they are being sent." },
  { key: "events", label: "Events", icon: Zap, desc: "What this endpoint receives, with an example of each." },
  { key: "deliveries", label: "Deliveries", icon: Activity, desc: "What was sent and how your server answered." },
  { key: "signature", label: "Signing secret", icon: KeyRound, desc: "How to check that a request really came from Geiger." },
];

const HEADERS = [
  ["X-Geiger-Signature", "Timestamp and signature of the body"],
  ["X-Geiger-Event", "The event name"],
  ["X-Geiger-Event-Id", "The same for every copy of one event. Use it to ignore repeats"],
  ["X-Geiger-Delivery", "This delivery's id"],
];

const RESUME = { status: "active", disabledReason: null, failureCount: 0 };
const PAUSE = { status: "disabled", disabledReason: "manual" };

const titleOf = (w) => w.description || hostOf(w.url) || w.url;
const eventNames = (events) => (events.includes(ALL_EVENTS) ? ["Every event"] : events.map((key) => webhookEvent(key)?.label || key));
const lastActivity = (w) => [w.lastSuccessAt, w.lastFailureAt].filter(Boolean).sort().pop() || null;
const lastFailed = (w) => Boolean(w.lastFailureAt) && (!w.lastSuccessAt || w.lastFailureAt > w.lastSuccessAt);

const ErrorHint = ({ children }) => <span className="text-red-600 dark:text-red-400">{children}</span>;

function EventSelect({ value, onChange, label }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full sm:w-72" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        {WEBHOOK_EVENTS.map((e) => <SelectItem key={e.key} value={e.key}>{e.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function AddWebhookDialog({ open, onOpenChange, onCreate }) {
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [events, setEvents] = useState(["contact.created"]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const change = (next) => {
    if (!next) {
      setUrl("");
      setDescription("");
      setEvents(["contact.created"]);
      setError("");
    }
    onOpenChange(next);
  };

  const submit = async () => {
    const urlError = destinationUrlError(url);
    if (urlError) {
      setError(urlError);
      return;
    }
    if (!events.length) {
      toast.error("Choose at least one event.");
      return;
    }
    setSubmitting(true);
    const ok = await onCreate({ url: url.trim(), description: description.trim(), events });
    setSubmitting(false);
    if (ok) change(false);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add webhook</DialogTitle>
          <DialogDescription>We send a signed JSON request to this address each time a chosen event happens.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="URL" htmlFor="w-url" hint={error ? <ErrorHint>{error}</ErrorHint> : undefined}>
            <Input
              id="w-url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setError("");
              }}
              placeholder="https://api.yourapp.com/webhooks/geiger"
              className="font-mono text-sm"
              autoFocus
            />
          </Field>
          <Field label="Name" htmlFor="w-description" hint="Optional. Helps you tell endpoints apart.">
            <Input id="w-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. CRM sync" maxLength={300} />
          </Field>
          <Field label="Events">
            <EventPicker value={events} onChange={setEvents} allowAll idPrefix="new-webhook" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => change(false)}>Cancel</Button>
          <Button onClick={submit} disabled={!url.trim() || submitting}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Add webhook
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RotateDialog({ target, onCancel, onConfirm }) {
  const [expireNow, setExpireNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    await onConfirm(target, expireNow);
    setBusy(false);
    setExpireNow(false);
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Replace signing secret</DialogTitle>
          <DialogDescription>
            You get a new secret for <span className="break-all font-medium text-foreground">{target ? titleOf(target) : ""}</span>. For 24 hours requests carry a signature from both, so you can switch without missing any.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="rotate-now" className="flex cursor-pointer items-start gap-2.5 font-normal">
          <Checkbox id="rotate-now" checked={expireNow} onCheckedChange={(c) => setExpireNow(c === true)} className="mt-0.5" />
          <span>
            <span className="block text-sm text-foreground">Stop using the old secret now</span>
            <span className="block text-xs text-text-secondary">Choose this if it leaked. Your server will refuse events until it has the new one.</span>
          </span>
        </Label>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button onClick={confirm} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Replace secret
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SamplePayload({ projectId }) {
  const [key, setKey] = useState(WEBHOOK_EVENTS[0].key);
  const sample = webhookEnvelope({ id: "00000000-0000-4000-8000-0000000000e1", event: key, projectId, data: webhookEvent(key).sample, createdAt: "2026-10-01T09:00:00.000Z" });
  return (
    <SectionCard bare title="What a request looks like" description="Every field below is always sent. It is null when we don't know it.">
      <div className="space-y-3">
        <EventSelect value={key} onChange={setKey} label="Example event" />
        <CodeBlock code={JSON.stringify(sample, null, 2)} label="Copy example" />
      </div>
    </SectionCard>
  );
}

const toDraft = (w) => ({ url: w.url, description: w.description, events: w.events });
const ReadOut = ({ children }) => <span className="text-sm font-medium text-foreground">{children}</span>;

function WebhookEditor({ record, projectId, canEdit, busy, reloadKey, defaultSection, onBack, onSave, onToggle, onTest, onRotate, onDelete, onAttempt }) {
  const { relativeTime } = useDataFormat();
  const [draft, setDraft] = useState(() => toDraft(record));
  const [testEvent, setTestEvent] = useState(() => record.events.find((e) => webhookEvent(e)) || WEBHOOK_EVENTS[0].key);
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(record));
  const urlError = draft.url === record.url ? null : destinationUrlError(draft.url);
  const paused = record.state === "disabled";

  const save = async () => {
    if (urlError) {
      toast.error(urlError);
      return;
    }
    if (!draft.events.length) {
      toast.error("Choose at least one event.");
      return;
    }
    setSaving(true);
    const saved = await onSave(record.id, { url: draft.url.trim(), description: draft.description.trim(), events: draft.events });
    setSaving(false);
    if (saved) setDraft(toDraft(saved));
  };

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Back", onClick: onBack }}
      title={titleOf(record)}
      status={record.state}
      statusMap={STATUS_MAP}
      badges={<span className="break-all font-mono text-xs text-text-tertiary">{record.url}</span>}
      actions={
        canEdit ? (
          <>
            <Button variant="ghost" size="icon" aria-label="Delete webhook" className={DANGER_ICON_BUTTON} onClick={() => onDelete(record)}>
              <Trash2 className="h-4 w-4" />
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || saving} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save
            </Button>
          </>
        ) : null
      }
      nav={WEBHOOK_NAV}
      defaultSection={defaultSection}
    >
      {({ active }) => (
        <>
          {active === "endpoint" ? (
            <div className="space-y-6">
              <SectionCard bare title="Destination" description="The address we send events to.">
                <div className="grid gap-4">
                  <Field label="URL" htmlFor="we-url" hint={urlError ? <ErrorHint>{urlError}</ErrorHint> : "Must start with https:// and answer with any 2xx status within 10 seconds."}>
                    <Input id="we-url" value={draft.url} disabled={!canEdit} onChange={(e) => set("url")(e.target.value)} className="font-mono text-sm" />
                  </Field>
                  <Field label="Name" htmlFor="we-description" hint="Optional.">
                    <Input id="we-description" value={draft.description} disabled={!canEdit} maxLength={300} onChange={(e) => set("description")(e.target.value)} placeholder="e.g. CRM sync" />
                  </Field>
                </div>
              </SectionCard>
              <SectionCard bare title="Sending" description="Pause it without losing the setup.">
                <SettingsList>
                  <SettingRow
                    title="Send events"
                    description={
                      paused && record.disabledReason === "failures"
                        ? "Turned off after 15 failed attempts in a row. Fix your server, then turn it back on."
                        : "Events that happen while this is off are not sent later."
                    }
                    control={<Switch checked={!paused} disabled={!canEdit || busy} onCheckedChange={(on) => onToggle(record, on)} aria-label="Send events" />}
                  />
                  <SettingRow title="Last success" description="The last time your server accepted an event." control={<ReadOut>{relativeTime(record.lastSuccessAt)}</ReadOut>} />
                  <SettingRow title="Last failure" description={record.lastError || "The last time an attempt failed."} control={<ReadOut>{relativeTime(record.lastFailureAt)}</ReadOut>} />
                </SettingsList>
              </SectionCard>
            </div>
          ) : null}

          {active === "events" ? (
            <div className="space-y-6">
              <SectionCard bare title="Events to send" description="Changes apply to events from now on.">
                <EventPicker value={draft.events} onChange={set("events")} disabled={!canEdit} allowAll idPrefix="edit-webhook" />
              </SectionCard>
              <SamplePayload projectId={projectId} />
            </div>
          ) : null}

          {active === "deliveries" ? (
            <div className="space-y-6">
              {canEdit ? (
                <SectionCard bare title="Send a test" description="Sends the example data for one event right now, even while the webhook is paused.">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <EventSelect value={testEvent} onChange={setTestEvent} label="Test event" />
                    <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => onTest(record, testEvent)}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
                    </Button>
                  </div>
                </SectionCard>
              ) : null}
              <SectionCard bare title="Delivery log" description="We try right away. If your server doesn't accept an event we try again, up to 10 times in all.">
                <DeliveryLog projectId={projectId} endpointId={record.id} canEdit={canEdit} reloadKey={reloadKey} onAttempt={onAttempt} />
              </SectionCard>
            </div>
          ) : null}

          {active === "signature" ? (
            <div className="space-y-6">
              <SectionCard bare title="Signing secret" description="Shown in full once, when it is created.">
                <SettingsList>
                  <SettingRow
                    title={<span className="font-mono">{`••••••••${record.secretHint}`}</span>}
                    description="Lost it, or it leaked? Replace it."
                    control={
                      <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={!canEdit} onClick={() => onRotate(record)}>
                        <RefreshCw className="h-3.5 w-3.5" /> Replace
                      </Button>
                    }
                  />
                </SettingsList>
              </SectionCard>
              <SectionCard bare title="Check the signature" description="Do this before trusting a request.">
                <SignatureDocs headers={HEADERS} />
              </SectionCard>
            </div>
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export function WebhooksScreen() {
  const { projectId } = useProject();
  const { count: formatNumber, formatDateTime, relativeTime } = useDataFormat();
  const { can } = useRbac();
  const canEdit = can(MANAGE);
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const [webhooks, setWebhooks] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [eventFilter, setEventFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [rotateTarget, setRotateTarget] = useState(null);
  const [issued, setIssued] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [editorSection, setEditorSection] = useState("endpoint");
  const base = `/api/projects/${projectId}/integrations/webhooks`;

  useEffect(() => {
    let alive = true;
    listWebhookEndpoints(projectId).then((rows) => {
      if (!alive) return;
      setFailed(rows === null);
      setWebhooks(rows ?? []);
      setLoadedFor(projectId);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return webhooks.filter((w) => {
      if (statusFilter !== "all" && w.state !== statusFilter) return false;
      if (eventFilter !== "all" && !isSubscribed(w.events, eventFilter)) return false;
      return !q || `${w.url} ${w.description}`.toLowerCase().includes(q);
    });
  }, [webhooks, query, statusFilter, eventFilter]);

  const stats = useMemo(() => {
    const count = (state) => formatNumber(webhooks.filter((w) => w.state === state).length);
    return [
      { label: "Endpoints", value: formatNumber(webhooks.length) },
      { label: "Active", value: count("active") },
      { label: "Failing", value: count("failing") },
      { label: "Paused", value: count("disabled") },
    ];
  }, [webhooks, formatNumber]);

  const pager = usePagination(filtered, { resetKey: `${query}|${statusFilter}|${eventFilter}` });

  const openWebhook = (id, section = "endpoint") => {
    setEditorSection(section);
    openRecord(id);
  };
  const replaceRow = (next) => setWebhooks((p) => p.map((w) => (w.id === next.id ? next : w)));

  // The server counts failures and last results, so the rows are read again after an attempt.
  const refreshRows = async () => {
    const rows = await listWebhookEndpoints(projectId);
    if (rows) setWebhooks(rows);
  };

  const handleCreate = async (input) => {
    const res = await apiPost(base, input);
    if (!res.ok) {
      toast.error(res.error || "Couldn't add the webhook.");
      return false;
    }
    const endpoint = normalizeWebhookEndpoint(res.data.endpoint);
    setWebhooks((p) => [endpoint, ...p]);
    setIssued({ title: "Copy your signing secret", name: titleOf(endpoint), value: res.data.secret });
    openWebhook(endpoint.id);
    return true;
  };

  const handleSave = async (id, patch) => {
    const saved = await updateWebhookEndpoint(id, patch);
    if (!saved) {
      toast.error("Couldn't save the webhook.");
      return null;
    }
    replaceRow(saved);
    toast.success("Webhook saved.");
    return saved;
  };

  const handleToggle = async (w, on) => {
    setBusyId(w.id);
    const saved = await updateWebhookEndpoint(w.id, on ? RESUME : PAUSE);
    setBusyId(null);
    if (!saved) {
      toast.error(on ? "Couldn't turn it on." : "Couldn't pause it.");
      return;
    }
    replaceRow(saved);
    toast.success(on ? `Sending events to ${titleOf(w)} again.` : `Paused ${titleOf(w)}.`);
  };

  const handleTest = async (w, event) => {
    setBusyId(w.id);
    const res = await apiPost(`${base}/${w.id}/test`, event ? { event } : {});
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "Couldn't send the test.");
      return;
    }
    toastDelivery(normalizeWebhookDelivery(res.data.delivery), { sent: `${hostOf(w.url)} accepted the test.` });
    setReloadKey((n) => n + 1);
  };

  const handleRotate = async (w, expireNow) => {
    const res = await apiPost(`${base}/${w.id}/rotate`, { expireNow });
    if (!res.ok) {
      toast.error(res.error || "Couldn't replace the secret.");
      return;
    }
    setRotateTarget(null);
    replaceRow(normalizeWebhookEndpoint(res.data.endpoint));
    setIssued({
      title: "Copy your new signing secret",
      name: titleOf(w),
      value: res.data.secret,
      note: res.data.previousExpiresAt ? `Shown only now, so store it somewhere safe. The old secret keeps working until ${formatDateTime(res.data.previousExpiresAt)}.` : undefined,
    });
  };

  const handleDelete = async (w) => {
    setDeleteTarget(null);
    if (!(await softDeleteWebhookEndpoint(w.id))) {
      toast.error("Couldn't delete the webhook.");
      return;
    }
    setWebhooks((p) => p.filter((x) => x.id !== w.id));
    if (w.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    toast.success(`Deleted ${titleOf(w)}.`);
  };

  const dialogs = (
    <>
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete webhook</DialogTitle>
            <DialogDescription>
              Delete <span className="break-all font-medium text-foreground">{deleteTarget?.url}</span>? We stop sending events to it. This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button className={DANGER_BUTTON} onClick={() => handleDelete(deleteTarget)}>
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RotateDialog target={rotateTarget} onCancel={() => setRotateTarget(null)} onConfirm={handleRotate} />
      <SecretDialog issued={issued} onClose={() => setIssued(null)} />
    </>
  );

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading webhooks" />
      </MainScreenWrapper>
    );
  }

  const open = webhooks.find((w) => w.id === recordId);
  if (open) {
    return (
      <>
        <WebhookEditor
          key={open.id}
          record={open}
          projectId={projectId}
          canEdit={canEdit}
          busy={busyId === open.id}
          reloadKey={reloadKey}
          defaultSection={editorSection}
          onBack={closeRecord}
          onSave={handleSave}
          onToggle={handleToggle}
          onTest={handleTest}
          onRotate={setRotateTarget}
          onDelete={setDeleteTarget}
          onAttempt={refreshRows}
        />
        {dialogs}
      </>
    );
  }

  const filtersActive = query || statusFilter !== "all" || eventFilter !== "all";
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setEventFilter("all");
  };
  const addButton = canEdit ? (
    <Button onClick={() => setCreateOpen(true)}>
      <Plus className="h-4 w-4" /> Add webhook
    </Button>
  ) : null;

  const columns = [
    {
      key: "url",
      header: "Endpoint",
      render: (w) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground">
            <Webhook className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="max-w-[260px] truncate font-medium text-foreground">{titleOf(w)}</span>
            <span className="max-w-[260px] truncate font-mono text-xs text-text-secondary">{w.url}</span>
          </div>
        </div>
      ),
    },
    {
      key: "events",
      header: "Events",
      render: (w) => {
        const names = eventNames(w.events);
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {names.slice(0, 2).map((name) => <Badge key={name} variant="neutral">{name}</Badge>)}
            {names.length > 2 ? <Badge variant="neutral" className="text-text-secondary">+{names.length - 2}</Badge> : null}
          </div>
        );
      },
    },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (w) => <StatusPill status={w.state} map={STATUS_MAP} /> },
    {
      key: "lastDelivery",
      header: "Last delivery",
      render: (w) => {
        const at = lastActivity(w);
        if (!at) return <span className="text-text-tertiary">None yet</span>;
        const bad = lastFailed(w);
        const Icon = bad ? XCircle : CheckCircle2;
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            <Icon className={bad ? "h-3.5 w-3.5 text-red-600 dark:text-red-400" : "h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"} aria-label={bad ? "Failed" : "Delivered"} />
            {relativeTime(at)}
          </span>
        );
      },
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (w) => (
        <ActionMenu
          label={`Actions for ${titleOf(w)}`}
          items={[
            { label: canEdit ? "Edit" : "View", icon: Pencil, onSelect: () => openWebhook(w.id) },
            { label: "View deliveries", icon: Eye, onSelect: () => openWebhook(w.id, "deliveries") },
            canEdit && { label: "Send test", icon: Send, onSelect: () => handleTest(w) },
            canEdit && (w.state === "disabled" ? { label: "Resume", icon: Play, onSelect: () => handleToggle(w, true) } : { label: "Pause", icon: Pause, onSelect: () => handleToggle(w, false) }),
            canEdit && { separator: true },
            canEdit && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(w) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Webhooks" description="Tell your own systems when something happens here." actions={addButton} />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={STATUS_FILTER_OPTIONS} height="h-9" />
          <FilterDropdown value={eventFilter} onValueChange={setEventFilter} options={EVENT_FILTER_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search webhooks…" />
      </Toolbar>

      <div className="space-y-5">
        <DataTable
          columns={columns}
          data={pager.pageItems}
          getRowKey={(w) => w.id}
          onRowClick={(w) => openWebhook(w.id)}
          empty={
            <div className="rounded-xl border border-border bg-surface-subtle">
              <EmptyState
                icon={Webhook}
                title={failed ? "Couldn't load webhooks" : filtersActive ? "No matches" : "No webhooks yet"}
                description={failed ? "Refresh the page to try again." : filtersActive ? "Try a different search or filter." : "Add an address and choose the events it should receive."}
                action={failed ? null : filtersActive ? <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button> : addButton}
              />
            </div>
          }
        />
        <ListPagination {...pager} itemLabel="webhooks" />
      </div>

      <AddWebhookDialog open={createOpen} onOpenChange={setCreateOpen} onCreate={handleCreate} />
      {dialogs}
    </MainScreenWrapper>
  );
}

export default WebhooksScreen;
