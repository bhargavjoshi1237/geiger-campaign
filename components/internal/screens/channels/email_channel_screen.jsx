"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Mail, Star, Pencil, Send, Trash2, FileText, Loader2, RefreshCw, ArrowUpRight } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useCan } from "@/context/rbac-context";
import { apiPost } from "@/lib/api/client";
import { getUser } from "@/lib/supabase/user";
import { getBrandKit } from "@/lib/supabase/brand_kits";
import { getWorkspaceSettings } from "@/lib/supabase/workspace_settings";
import { listDeliveries } from "@/lib/supabase/deliveries";
import { mergeConnectionMeta, normalizeConnection } from "@/lib/supabase/channel_connections";
import { channelSettings } from "@/lib/channels/policy";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ScreenHeader,
  SearchInput,
  Badge,
  ActionMenu,
  Field,
  Toolbar,
  DataTable,
  StatsBar,
  StatusPill,
  SectionCard,
  SettingsList,
  SettingRow,
  InlineTitleInput,
} from "@geiger/ui";
import {
  CHANNEL_MANAGE,
  CONNECTION_STATUS_MAP,
  DANGER_ICON_BUTTON,
  DeleteConfirmDialog,
  DeliveryRulesFields,
  ListEmptyState,
  OUTLINE_BUTTON,
  RecentDeliveries,
  SaveChangesButton,
  SectionLoading,
  formatDate,
  formatRelative,
  loadDeliveryCounts,
  useChannelConnection,
  useChannelStatus,
  useNow,
  useSettingsDraft,
} from "./channels_kit";
import { useChannelFormat } from "./use_channel_format";

// Email channel: every email leaves from one shared Geiger address, so a sender here is the name people see and
// the address their replies go to (stored as `email`). This screen owns those, the default one and the
// delivery rules.

const SENDER_STATUS_MAP = {
  tested: { label: "Test sent", variant: "success" },
  failed: { label: "Test failed", variant: "danger" },
  untested: { label: "Not tested", variant: "neutral" },
};

const SENDER_FILTER_OPTIONS = [
  { value: "all", label: "All statuses" },
  ...Object.entries(SENDER_STATUS_MAP).map(([value, s]) => ({ value, label: s.label })),
];

const SENDER_NAV = [
  { key: "identity", label: "Name and replies", icon: FileText, desc: "What people see, and where their answers go." },
  { key: "test", label: "Test and default", icon: Send, desc: "See how it looks in an inbox, and choose the default sender." },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMPTY_FORM = { fromName: "", email: "" };

function AddSenderDialog({ open, onOpenChange, onCreate, existing, brandName }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = () => {
    const email = form.email.trim().toLowerCase();
    if (!EMAIL.test(email)) {
      toast.error("Enter a valid reply-to address.");
      return;
    }
    const fromName = form.fromName.trim();
    if (existing.some((s) => s.email === email && s.fromName === fromName)) {
      toast.error("You already have this sender.");
      return;
    }
    onCreate({ fromName, email });
    setForm(EMPTY_FORM);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add sender</DialogTitle>
          <DialogDescription>Email leaves from a shared Geiger address with this name on it. Replies go straight to your own address.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Sender name" htmlFor="s-name" hint={brandName ? "Empty uses the name from Branding." : undefined}>
            <Input id="s-name" maxLength={64} value={form.fromName} onChange={(e) => set("fromName")(e.target.value)} placeholder={brandName || "e.g. Halcyon Studio"} autoFocus />
          </Field>
          <Field label="Replies go to" htmlFor="s-email">
            <Input
              id="s-email"
              type="email"
              value={form.email}
              onChange={(e) => set("email")(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="hello@yourcompany.com"
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={!form.email.trim() || !(form.fromName.trim() || brandName)}>Add sender</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TestSendDialog({ sender, brandName, onOpenChange, onSend, defaultTo }) {
  const [to, setTo] = useState(defaultTo || "");
  const [pending, setPending] = useState(false);
  const send = async () => {
    if (!EMAIL.test(to.trim())) {
      toast.error("Enter an email address to send the test to.");
      return;
    }
    setPending(true);
    const ok = await onSend(sender, to.trim());
    setPending(false);
    if (ok) onOpenChange(false);
  };
  return (
    <Dialog open={!!sender} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send a test email</DialogTitle>
          <DialogDescription>
            Sends a short email as <span className="font-medium text-foreground">{sender?.fromName || brandName || sender?.email}</span>, so you can check the name and reply to it.
          </DialogDescription>
        </DialogHeader>
        <Field label="Send to" htmlFor="t-to">
          <Input id="t-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@company.com" autoFocus />
        </Field>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={send} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const toDraft = (s) => ({ fromName: s.fromName || "", email: s.email || "" });

function SenderEditor({ record, brandName, isDefault, canManage, now, onBack, onSave, onDelete, onTest, onSetDefault }) {
  const [draft, setDraft] = useState(() => toDraft(record));
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(record));

  const save = async () => {
    const email = draft.email.trim().toLowerCase();
    if (!EMAIL.test(email)) {
      toast.error("Enter a valid reply-to address.");
      return;
    }
    setSaving(true);
    const next = { fromName: draft.fromName.trim(), email };
    if (await onSave(record.id, next)) setDraft(next);
    setSaving(false);
  };

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Back", onClick: onBack }}
      title={
        <InlineTitleInput
          value={draft.fromName}
          onChange={(e) => set("fromName")(e.target.value)}
          aria-label="Sender name"
          placeholder={brandName || record.email}
          disabled={!canManage}
          className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
        />
      }
      status={record.verification}
      statusMap={SENDER_STATUS_MAP}
      badges={
        <>
          {isDefault ? <Badge variant="info">Default</Badge> : null}
          <span className="text-xs text-text-tertiary">Replies go to {record.email}</span>
          <span className="text-xs text-text-tertiary">· Added {formatDate(record.createdAt)}</span>
        </>
      }
      actions={
        canManage ? (
          <>
            <Button variant="ghost" size="icon" aria-label="Remove sender" className={DANGER_ICON_BUTTON} onClick={() => onDelete(record)}>
              <Trash2 className="h-4 w-4" />
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || saving} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
            </Button>
          </>
        ) : null
      }
      nav={SENDER_NAV}
      defaultSection="identity"
    >
      {({ active }) => (
        <>
          {active === "identity" ? (
            <SectionCard bare title="Name and replies" description="Email leaves from a shared Geiger address, because sending from your own domain isn't available yet.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Sender name" htmlFor="se-name" hint={brandName ? "What people see next to the subject. Empty uses the name from Branding." : "What people see next to the subject."}>
                  <Input id="se-name" maxLength={64} value={draft.fromName} disabled={!canManage} onChange={(e) => set("fromName")(e.target.value)} placeholder={brandName || "e.g. Halcyon Studio"} />
                </Field>
                <Field label="Replies go to" htmlFor="se-email" hint="Your own address. Answers to your emails arrive there.">
                  <Input id="se-email" type="email" value={draft.email} disabled={!canManage} onChange={(e) => set("email")(e.target.value)} placeholder="hello@yourcompany.com" />
                </Field>
              </div>
            </SectionCard>
          ) : null}

          {active === "test" ? (
            <SectionCard bare title="Test and default" description="Send yourself one, and choose who email is from when a campaign doesn't say.">
              <SettingsList>
                <SettingRow
                  title="Last test"
                  description={
                    record.lastTest
                      ? record.verification === "failed"
                        ? `Failed ${formatRelative(record.lastTest.createdAt, now)}: ${record.lastTest.error || "the email wasn't accepted."}`
                        : `Sent ${formatRelative(record.lastTest.createdAt, now)}${record.lastTest.to ? ` to ${record.lastTest.to}` : ""}.`
                      : "No test sent yet."
                  }
                  control={<StatusPill status={record.verification} map={SENDER_STATUS_MAP} />}
                />
                <SettingRow
                  title="Send test"
                  description={dirty ? "Save your changes first." : "A real email, listed under Message Logs."}
                  control={
                    <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={!canManage || dirty} onClick={() => onTest(record)}>
                      <Send className="h-4 w-4" /> Send test
                    </Button>
                  }
                />
                <SettingRow
                  title="Default sender"
                  description="Campaigns, automations and transactional email use it unless they set their own."
                  control={
                    isDefault ? (
                      <Badge variant="info">Default</Badge>
                    ) : (
                      <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={!canManage} onClick={() => onSetDefault(record)}>
                        <Star className="h-4 w-4" /> Make default
                      </Button>
                    )
                  }
                />
              </SettingsList>
            </SectionCard>
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export function EmailChannelScreen() {
  const { projectId, connection, setConnection, loading } = useChannelConnection("email");
  const { status } = useChannelStatus();
  const canManage = useCan(CHANNEL_MANAGE);
  const now = useNow();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [testTarget, setTestTarget] = useState(null);
  const [tests, setTests] = useState([]);
  const { deliveryStats } = useChannelFormat();
  const [counts, setCounts] = useState(null);
  const [setupPending, setSetupPending] = useState(false);
  const [myEmail, setMyEmail] = useState("");
  const [address, setAddress] = useState(null);
  const [brandName, setBrandName] = useState("");
  const { recordId, openRecord, closeRecord, setTab } = useWorkspaceUrl();

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    const since = new Date(now - 30 * 86_400_000).toISOString();
    Promise.all([
      listDeliveries(projectId, { channel: "email", sourceType: "test", limit: 300 }),
      loadDeliveryCounts(projectId, { channel: "email", since }),
    ]).then(([testRows, totals]) => {
      if (!alive) return;
      setTests(testRows ?? []);
      setCounts(totals);
    });
    getUser().then((u) => alive && setMyEmail(u?.email || ""));
    getBrandKit(projectId).then((kit) => alive && setAddress(kit ? kit.companyAddress : null));
    getWorkspaceSettings(projectId).then((saved) => alive && setBrandName(saved?.sending?.fromName || saved?.general?.name || ""));
    return () => {
      alive = false;
    };
  }, [projectId, now]);

  const settings = useMemo(() => channelSettings(connection, "email"), [connection]);
  const rawSenders = useMemo(() => (Array.isArray(connection?.senders) ? connection.senders : []), [connection]);

  // Each sender's state is its latest test delivery (newest first from the data layer).
  const senders = useMemo(
    () =>
      rawSenders.map((s) => {
        const lastTest = tests.find((d) => d.senderId === s.id) || null;
        const verification = !lastTest ? "untested" : ["failed", "bounced", "not_sent"].includes(lastTest.status) ? "failed" : "tested";
        return { ...s, lastTest, verification };
      }),
    [rawSenders, tests],
  );

  // A sender without its own name shows the one from Branding.
  const nameOf = (s) => s?.fromName || brandName || s?.email;
  const defaultSenderId = settings.defaultSender || senders.find((s) => s.isDefault)?.id || "";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return senders.filter((s) => {
      if (statusFilter !== "all" && s.verification !== statusFilter) return false;
      if (q && !`${s.fromName} ${s.email}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [senders, query, statusFilter]);

  const pager = usePagination(filtered, { resetKey: `${query}|${statusFilter}` });
  const stats = useMemo(() => deliveryStats(counts), [deliveryStats, counts]);

  // The email connection row holds senders + settings; create it on first use.
  const ensureConnection = async () => {
    if (connection) return connection;
    const res = await apiPost(`/api/projects/${projectId}/channels/connect`, { channel: "email" });
    if (!res.ok) {
      toast.error(res.error);
      return null;
    }
    const next = normalizeConnection(res.data.connection);
    setConnection(next);
    return next;
  };

  const setupEmail = async () => {
    setSetupPending(true);
    const res = connection
      ? await apiPost(`/api/projects/${projectId}/channels/${connection.id}/verify`, {})
      : await apiPost(`/api/projects/${projectId}/channels/connect`, { channel: "email" });
    setSetupPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setConnection(normalizeConnection(res.data.connection));
    toast.success(res.data.connection.status === "connected" ? "Email delivery is ready." : "Saved. Email still isn't switched on for this workspace.");
  };

  // Optimistic sender list write through merge_meta; rolls back on failure.
  const persistSenders = async (next, patch = {}, message) => {
    const conn = await ensureConnection();
    if (!conn) return false;
    const previous = conn;
    setConnection({ ...conn, senders: next, ...(patch.settings ? { settings: patch.settings } : {}) });
    const merged = await mergeConnectionMeta(conn.id, { senders: next, ...patch });
    if (!merged) {
      setConnection(previous);
      toast.error("Couldn't save the sender.");
      return false;
    }
    if (message) toast.success(message);
    return true;
  };

  const strip = (list) => list.map(({ id, fromName, email, isDefault, createdAt }) => ({ id, fromName, email, isDefault: Boolean(isDefault), createdAt }));

  const handleCreate = async (s) => {
    const id = crypto.randomUUID();
    const first = rawSenders.length === 0;
    const next = [...strip(rawSenders), { id, ...s, isDefault: first, createdAt: new Date().toISOString() }];
    const patch = first ? { settings: { ...(connection?.settings || {}), defaultSender: id } } : {};
    if (await persistSenders(next, patch, `Added ${nameOf(s)}. Send yourself a test to see how it looks.`)) openRecord(id);
  };

  const handleSave = (id, patch) => persistSenders(strip(rawSenders).map((s) => (s.id === id ? { ...s, ...patch } : s)), {}, "Sender saved.");

  const makeDefault = async (s) => {
    const next = strip(rawSenders).map((x) => ({ ...x, isDefault: x.id === s.id }));
    await persistSenders(next, { settings: { ...(connection?.settings || {}), defaultSender: s.id } }, `${nameOf(s)} is now the default sender.`);
  };

  const handleDelete = async (s) => {
    setDeleteTarget(null);
    const remaining = strip(rawSenders).filter((x) => x.id !== s.id);
    const nextDefault = defaultSenderId === s.id ? remaining[0]?.id || "" : defaultSenderId;
    const next = remaining.map((x) => ({ ...x, isDefault: x.id === nextDefault }));
    if (await persistSenders(next, { settings: { ...(connection?.settings || {}), defaultSender: nextDefault } }, `Removed ${nameOf(s)}.`)) {
      if (s.id === recordId) {
        forgetUnsaved();
        closeRecord();
      }
    }
  };

  const sendTest = async (sender, to) => {
    const conn = await ensureConnection();
    if (!conn) return false;
    const res = await apiPost(`/api/projects/${projectId}/channels/${conn.id}/test`, { to, senderId: sender.id });
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    const delivery = {
      id: res.data.deliveryId,
      status: res.data.status,
      error: res.data.error,
      senderId: sender.id,
      to,
      createdAt: new Date().toISOString(),
    };
    setTests((prev) => [delivery, ...prev]);
    if (res.data.status === "sent") toast.success(`Test sent to ${to}.`);
    else toast.error(res.data.error || "The test wasn't sent.");
    return true;
  };

  const draft = useSettingsDraft(
    { defaultSender: defaultSenderId, quietHours: settings.quietHours, frequencyCap: settings.frequencyCap },
    async (values) => {
      const conn = await ensureConnection();
      if (!conn) return false;
      const nextSettings = { ...(conn.settings || {}), ...values };
      const next = strip(rawSenders).map((s) => ({ ...s, isDefault: s.id === values.defaultSender }));
      const merged = await mergeConnectionMeta(conn.id, { settings: nextSettings, senders: next });
      if (!merged) {
        toast.error("Couldn't save the email settings.");
        return false;
      }
      setConnection({ ...conn, settings: nextSettings, senders: next });
      toast.success("Email settings saved.");
      return true;
    },
  );

  const deleteDialog = (
    <DeleteConfirmDialog
      target={deleteTarget}
      title="Remove sender"
      name={nameOf(deleteTarget)}
      confirmLabel="Remove"
      description="Campaigns that already use this name and address keep them."
      onCancel={() => setDeleteTarget(null)}
      onConfirm={handleDelete}
    />
  );
  const testDialog = (
    <TestSendDialog key={testTarget?.id || "none"} sender={testTarget} brandName={brandName} defaultTo={myEmail} onOpenChange={(o) => !o && setTestTarget(null)} onSend={sendTest} />
  );

  const open = senders.find((s) => s.id === recordId);
  if (open) {
    return (
      <>
        <SenderEditor
          key={`${open.id}:${open.email}:${open.fromName}`}
          record={open}
          brandName={brandName}
          isDefault={open.id === defaultSenderId}
          canManage={canManage}
          now={now}
          onBack={closeRecord}
          onSave={handleSave}
          onDelete={setDeleteTarget}
          onTest={setTestTarget}
          onSetDefault={makeDefault}
        />
        {deleteDialog}
        {testDialog}
      </>
    );
  }

  const filtersActive = query || statusFilter !== "all";
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
  };
  const emailConfigured = status?.email?.configured;

  const columns = [
    {
      key: "identity",
      header: "Sender",
      render: (s) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground">
            <Mail className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="font-medium text-foreground">{nameOf(s)}</span>
            <span className="truncate text-xs text-text-secondary">Replies go to {s.email}</span>
          </div>
          {s.id === defaultSenderId ? <Badge variant="info">Default</Badge> : null}
        </div>
      ),
    },
    { key: "status", header: "Test", className: "whitespace-nowrap", render: (s) => <StatusPill status={s.verification} map={SENDER_STATUS_MAP} /> },
    { key: "tested", header: "Last test", className: "whitespace-nowrap text-muted-foreground", render: (s) => (s.lastTest ? formatRelative(s.lastTest.createdAt, now) : "—") },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (s) => (
        <ActionMenu
          label={`Actions for ${nameOf(s)}`}
          items={[
            { label: "Edit sender", icon: Pencil, onSelect: () => openRecord(s.id) },
            canManage && { label: "Send test", icon: Send, onSelect: () => setTestTarget(s) },
            canManage && s.id !== defaultSenderId && { label: "Set as default", icon: Star, onSelect: () => makeDefault(s) },
            canManage && { separator: true },
            canManage && { label: "Remove", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(s) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Email"
        description="Who your email is from, where replies go, and when it may be sent."
        actions={
          canManage ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Add sender
            </Button>
          ) : null
        }
      />

      <StatsBar stats={stats} />

      <SectionCard>
        <SettingsList>
          <SettingRow
            title="Email sending"
            description={
              status
                ? emailConfigured
                  ? "Email leaves from a shared Geiger address with your sender name on it."
                  : "Email isn't switched on for this workspace yet, so nothing can be sent."
                : "Checking the deployment…"
            }
            control={
              status ? (
                <Badge variant={emailConfigured ? "success" : "warning"}>{emailConfigured ? "Ready" : "Not set up"}</Badge>
              ) : (
                <Loader2 className="h-4 w-4 animate-spin text-text-secondary" />
              )
            }
          />
          {address != null ? (
            <SettingRow
              title="Postal address"
              description={address ? address.replace(/\s*\n\s*/g, ", ") : "The law requires one in every marketing email, so campaigns can't be sent without it."}
              control={
                <div className="flex items-center gap-2">
                  {address ? null : <Badge variant="warning">Missing</Badge>}
                  <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={() => setTab("Branding")}>
                    {address ? "Change" : "Add address"} <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              }
            />
          ) : null}
          <SettingRow
            title="Email channel"
            description={
              connection
                ? connection.health?.lastError || `Last checked ${formatRelative(connection.lastCheckedAt, now)}.`
                : "Not set up for this project yet. Adding a sender sets it up."
            }
            control={
              <div className="flex items-center gap-2">
                {connection ? <StatusPill status={connection.status} map={CONNECTION_STATUS_MAP} /> : null}
                {canManage ? (
                  <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={setupPending} onClick={setupEmail}>
                    {setupPending ? <Loader2 className="h-4 w-4 animate-spin" /> : connection ? <RefreshCw className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    {connection ? "Re-check" : "Set up email"}
                  </Button>
                ) : null}
              </div>
            }
          />
        </SettingsList>
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[360px_1fr]">
        <SectionCard title="Sending defaults" contentClassName="space-y-4">
          <Field label="Default sender" hint="Used when a campaign or template doesn't set its own.">
            <Select value={draft.values.defaultSender || ""} onValueChange={(v) => draft.set({ defaultSender: v })} disabled={!canManage || !senders.length}>
              <SelectTrigger className="w-full"><SelectValue placeholder={senders.length ? "Choose a sender" : "Add a sender first"} /></SelectTrigger>
              <SelectContent>
                {senders.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{`${nameOf(s)} (${s.email})`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <DeliveryRulesFields values={draft.values} set={draft.set} disabled={!canManage} idPrefix="email" />
          {canManage ? (
            <div className="flex justify-end">
              <SaveChangesButton dirty={draft.dirty} saving={draft.saving} onClick={draft.save} />
            </div>
          ) : null}
        </SectionCard>

        <div className="min-w-0 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Senders</h2>
            <p className="text-xs text-text-secondary">The names your email can be from, each with the address its replies go to.</p>
          </div>
          <Toolbar>
            <div className="flex items-center gap-2">
              <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={SENDER_FILTER_OPTIONS} height="h-9" />
            </div>
            <SearchInput value={query} onChange={setQuery} placeholder="Search senders…" />
          </Toolbar>
          {loading ? (
            <SectionLoading label="Loading senders" />
          ) : (
            <div className="space-y-5">
              <DataTable
                columns={columns}
                data={pager.pageItems}
                getRowKey={(s) => s.id}
                onRowClick={(s) => openRecord(s.id)}
                empty={
                  <ListEmptyState
                    icon={Mail}
                    filtersActive={filtersActive}
                    onClear={clearFilters}
                    title="No senders yet"
                    description="Add the name people should see and the address their replies should go to."
                    action={
                      canManage ? (
                        <Button onClick={() => setCreateOpen(true)}>
                          <Plus className="h-4 w-4" /> Add sender
                        </Button>
                      ) : null
                    }
                  />
                }
              />
              <ListPagination {...pager} itemLabel="senders" />
            </div>
          )}
        </div>
      </div>

      <RecentDeliveries channel="email" description="The latest email deliveries from every source." />

      <AddSenderDialog open={createOpen} onOpenChange={setCreateOpen} onCreate={handleCreate} existing={rawSenders} brandName={brandName} />
      {deleteDialog}
      {testDialog}
    </MainScreenWrapper>
  );
}

export default EmailChannelScreen;
