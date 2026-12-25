"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, Check, Download, FileText, HandCoins, Info, LayoutList, Loader2, Receipt, Wallet } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { useUnsavedChanges } from "@/components/internal/shared/unsaved_changes";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useProject } from "@/context/project-context";
import { apiPost } from "@/lib/api/client";
import { approvePayout, cancelPayout, listPayouts, markPayoutPaid, updatePayoutNotes } from "@/lib/supabase/payouts";
import { listAffiliateConversions } from "@/lib/supabase/affiliate_links";
import { listCollaborations } from "@/lib/supabase/collaborations";
import { buildPayoutDrafts, periodLabel, periodOf, recentPeriods } from "@/lib/creators/ledger";
import { shown } from "@/lib/settings/current_locale";
import { fromLocalInput } from "@/lib/workspace/zoned_days";
import {
  ActionMenu,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  ScreenHeader,
  SearchInput,
  SectionCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsList,
  StatsBar,
  StatusPill,
  Textarea,
  Toolbar,
} from "@geiger/ui";
import { PAYOUT_METHODS, PAYOUT_STATUS_MAP, PAYOUT_STATUS_OPTIONS, formatDate, formatDateTime, formatMoney, formatNumber, refundNote, sumByCurrency } from "./constants";
import {
  CreatorCell,
  ListEmptyState,
  LoadFailedState,
  LoadingPanel,
  Notice,
  OUTLINE_BUTTON,
  ValueRow,
  downloadFrom,
  useCanManageCreators,
  useCreatorDirectory,
} from "./creators_kit";

const PAYOUT_NAV = [
  { key: "overview", label: "Overview", icon: LayoutList, desc: "What this payout covers and where it stands." },
  { key: "lines", label: "Orders and fees", icon: Receipt, desc: "Everything that adds up to this payout." },
];

const METHOD_LABELS = Object.fromEntries(PAYOUT_METHODS.map((m) => [m.value, m.label]));

const linesSummary = (lines) =>
  [
    lines.conversions.count ? `${formatNumber(lines.conversions.count)} ${lines.conversions.count === 1 ? "order" : "orders"}` : null,
    lines.collaborations.length ? `${lines.collaborations.length} ${lines.collaborations.length === 1 ? "fee" : "fees"}` : null,
  ]
    .filter(Boolean)
    .join(" · ") || "Nothing on it";

const CHANGE_REASONS = { refunded: "The order was refunded", cancelled: "The order was cancelled", order_value: "Your store reported a different order value" };

// What a month's run would add, from data already saved, before anything is created.
function GenerateDialog({ open, onOpenChange, projectId, creatorsById, onGenerated }) {
  const [period, setPeriod] = useState(() => recentPeriods(2)[1]);
  const [owed, setOwed] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    Promise.all([listAffiliateConversions(projectId, { status: "approved", unpaid: true, limit: 50_000 }), listCollaborations(projectId)]).then(([conversions, collaborations]) => {
      if (!alive) return;
      setFailed(!conversions || !collaborations);
      setOwed({ conversions: conversions ?? [], collaborations: collaborations ?? [] });
    });
    return () => {
      alive = false;
      setOwed(null);
    };
  }, [open, projectId]);

  const drafts = useMemo(() => (owed ? buildPayoutDrafts({ ...owed, period }) : []), [owed, period]);

  const generate = async () => {
    setBusy(true);
    const { ok, data, error } = await apiPost(`/api/projects/${projectId}/creators/payouts/generate`, { period });
    setBusy(false);
    onGenerated(ok ? data : null, error, period);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Generate payouts</DialogTitle>
          <DialogDescription>
            Adds up approved orders and completed collaboration fees up to the end of the month, one payout per creator. No money is sent.
          </DialogDescription>
        </DialogHeader>
        <Field label="Month">
          <Select value={period} onValueChange={setPeriod} disabled={busy}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {recentPeriods(12).map((p) => (
                <SelectItem key={p} value={p}>
                  {periodLabel(p)}
                  {p === periodOf() ? " (so far)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="rounded-xl border border-border bg-surface-subtle">
          {!owed ? (
            <LoadingPanel size={36} label="Adding up what's owed" />
          ) : failed ? (
            <p className="px-4 py-6 text-sm text-text-secondary">Couldn&apos;t load what&apos;s owed. Close this and try again.</p>
          ) : drafts.length ? (
            <>
              <div className="max-h-72 divide-y divide-border overflow-y-auto">
                {drafts.map((d) => (
                  <div key={`${d.creatorId}|${d.currency}`} className="flex items-center justify-between gap-4 px-4 py-3">
                    <CreatorCell creator={creatorsById.get(d.creatorId)} meta={linesSummary(d.lines)} />
                    <span className="shrink-0 text-sm font-medium tabular-nums text-foreground">{formatMoney(d.amount, d.currency)}</span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-border px-4 py-3 text-sm">
                <span className="text-text-secondary">
                  {drafts.length} {drafts.length === 1 ? "payout" : "payouts"}
                </span>
                <span className="font-medium tabular-nums text-foreground">{sumByCurrency(drafts)}</span>
              </div>
            </>
          ) : (
            <p className="px-4 py-6 text-sm text-text-secondary">
              Nothing new to pay out up to the end of {periodLabel(period)}. Orders need to be approved in Affiliate Links, and collaborations completed with a fee.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={generate} disabled={busy || failed || !drafts.length}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Generate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MarkPaidDialog({ payout, creator, onCancel, onConfirm }) {
  const [form, setForm] = useState({ method: "bank_transfer", reference: "", paidOn: shown().dayKey(new Date()) });
  const [busy, setBusy] = useState(false);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const submit = async () => {
    setBusy(true);
    await onConfirm(payout, form);
    setBusy(false);
  };
  return (
    <Dialog open={!!payout} onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark as paid</DialogTitle>
          <DialogDescription>
            Record that you&apos;ve already paid {creator?.name || "this creator"} {payout ? formatMoney(payout.amount, payout.currency) : ""}. This doesn&apos;t send any money, and it can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Paid by">
            <Select value={form.method} onValueChange={set("method")} disabled={busy}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYOUT_METHODS.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Paid on" htmlFor="mp-date">
            <Input id="mp-date" type="date" max={shown().dayKey(new Date())} value={form.paidOn} onChange={(e) => set("paidOn")(e.target.value)} disabled={busy} />
          </Field>
          <Field label="Reference" htmlFor="mp-ref" className="sm:col-span-2" hint="Optional: a transfer or invoice number.">
            <Input id="mp-ref" maxLength={200} value={form.reference} onChange={(e) => set("reference")(e.target.value)} disabled={busy} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Mark as paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ payout, creator, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    await onConfirm(payout);
    setBusy(false);
  };
  return (
    <Dialog open={!!payout} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel payout</DialogTitle>
          <DialogDescription>
            Cancel {creator?.name || "this creator"}&apos;s payout for {payout ? periodLabel(payout.period) : ""}? Its orders and fees go back to ready to pay out, so you can include them next time.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep it
          </Button>
          <Button className="bg-red-500/90 text-white hover:bg-red-500" onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />} Cancel payout
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OrderCell({ conversion }) {
  const note = refundNote(conversion);
  return (
    <div className="flex flex-col">
      <span className="font-medium text-foreground">{conversion.orderLabel}</span>
      {note ? <span className="text-xs text-text-tertiary">{note}</span> : null}
    </div>
  );
}

function PayoutLines({ payout, projectId }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let alive = true;
    listAffiliateConversions(projectId, { payoutId: payout.id }).then((data) => alive && setRows(data ?? false));
    return () => {
      alive = false;
    };
  }, [projectId, payout.id]);
  const pager = usePagination(rows || [], { resetKey: payout.id });
  const columns = [
    { key: "order", header: "Order", render: (c) => <OrderCell conversion={c} /> },
    { key: "date", header: "Date", render: (c) => <span className="text-text-secondary">{formatDate(c.occurredAt)}</span> },
    { key: "revenue", header: "Order value", align: "right", className: "tabular-nums", render: (c) => formatMoney(c.revenue, c.orderCurrency) },
    { key: "commission", header: "Commission", align: "right", className: "tabular-nums font-medium text-foreground", render: (c) => formatMoney(c.commission, c.currency) },
  ];
  return (
    <div className="space-y-6">
      <SectionCard bare title="Orders" description="Commission from approved affiliate orders.">
        {rows === null ? (
          <LoadingPanel size={40} label="Loading orders" />
        ) : rows === false ? (
          <p className="text-sm text-text-secondary">Couldn&apos;t load the orders. Open this payout again to retry.</p>
        ) : rows.length ? (
          <div className="space-y-5">
            <DataTable columns={columns} data={pager.pageItems} getRowKey={(c) => c.id} />
            <ListPagination {...pager} itemLabel="orders" />
          </div>
        ) : (
          <p className="text-sm text-text-tertiary">No orders on this payout.</p>
        )}
      </SectionCard>
      <SectionCard bare title="Collaboration fees" description="Fees from completed collaborations.">
        {payout.lines.collaborations.length ? (
          <SettingsList>
            {payout.lines.collaborations.map((c) => (
              <ValueRow key={c.id} title={c.campaignName || "Untitled collaboration"} value={formatMoney(c.fee, payout.currency)} />
            ))}
          </SettingsList>
        ) : (
          <p className="text-sm text-text-tertiary">No fees on this payout.</p>
        )}
      </SectionCard>
    </div>
  );
}

function PayoutDetail({ payout, creator, projectId, canManage, busy, onBack, onApprove, onPay, onCancel, onSaveNotes }) {
  const [notes, setNotes] = useState(payout.notes);
  const [saving, setSaving] = useState(false);
  const open = payout.status !== "paid";
  const saveNotes = async () => {
    setSaving(true);
    const saved = await onSaveNotes(payout, notes);
    setSaving(false);
    return saved;
  };
  const unsaved = useUnsavedChanges(canManage && notes !== payout.notes, { description: "Your notes haven't been saved.", onSave: saveNotes });
  return (
    <EditorShell
      back={{ label: "Back", onClick: () => unsaved.guard(onBack) }}
      after={unsaved.dialog}
      title={creator?.name || "Unknown creator"}
      status={payout.status}
      statusMap={PAYOUT_STATUS_MAP}
      badges={
        <span className="text-xs text-text-tertiary">
          {periodLabel(payout.period)} · {formatMoney(payout.amount, payout.currency)}
        </span>
      }
      actions={
        canManage && open ? (
          <>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => onCancel(payout)}>
              <Ban className="h-4 w-4" /> Cancel payout
            </Button>
            {payout.status === "pending" ? (
              <Button disabled={busy} onClick={() => onApprove(payout)}>
                <Check className="h-4 w-4" /> Approve
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => onPay(payout)}>
                <HandCoins className="h-4 w-4" /> Mark as paid
              </Button>
            )}
          </>
        ) : null
      }
      nav={PAYOUT_NAV}
      defaultSection="overview"
    >
      {({ active }) =>
        active === "lines" ? (
          <PayoutLines payout={payout} projectId={projectId} />
        ) : (
          <div className="space-y-6">
            <SectionCard bare title="Summary" description="Pay the creator from your bank or PayPal, then mark it paid here.">
              <SettingsList>
                <ValueRow title="Amount" value={formatMoney(payout.amount, payout.currency)} />
                <ValueRow title="Commission" description={`${formatNumber(payout.lines.conversions.count)} approved orders`} value={formatMoney(payout.lines.conversions.commission, payout.currency)} />
                <ValueRow title="Collaboration fees" description={`${payout.lines.collaborations.length} completed`} value={formatMoney(payout.lines.collaborations.reduce((s, c) => s + (Number(c.fee) || 0), 0), payout.currency)} />
                <ValueRow title="Creator's email" value={creator?.email || "Not added"} />
                <ValueRow title="Approved" value={formatDateTime(payout.approvedAt)} />
                <ValueRow title="Paid" value={payout.paidAt ? formatDate(payout.paidAt) : "—"} />
                {payout.status === "paid" ? (
                  <>
                    <ValueRow title="Paid by" value={METHOD_LABELS[payout.method] || "—"} />
                    <ValueRow title="Reference" value={payout.reference || "—"} />
                  </>
                ) : null}
              </SettingsList>
            </SectionCard>
            {payout.changes.length ? (
              <SectionCard bare title="Changes" description="Orders that changed after this payout was made. The amount above already counts them.">
                <SettingsList>
                  {payout.changes.map((c) => (
                    <ValueRow
                      key={`${c.conversionId}-${c.at}`}
                      title={c.order ? `Order #${String(c.order).replace(/^#/, "")}` : "An order"}
                      description={`${CHANGE_REASONS[c.reason] || "The order changed"} · ${formatDateTime(c.at)}`}
                      value={`${formatMoney(c.before, payout.currency)} → ${formatMoney(c.after, payout.currency)}`}
                    />
                  ))}
                </SettingsList>
              </SectionCard>
            ) : null}
            <SectionCard bare title="Notes" description="Only your team sees these.">
              <Textarea aria-label="Notes" rows={4} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!canManage || saving} placeholder="Invoice received, bank details confirmed…" />
              {canManage ? (
                <div className="mt-3 flex justify-end">
                  <Button variant="outline" className={OUTLINE_BUTTON} disabled={saving || notes === payout.notes} onClick={saveNotes}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save notes
                  </Button>
                </div>
              ) : null}
            </SectionCard>
          </div>
        )
      }
    </EditorShell>
  );
}

export function PayoutsScreen() {
  const { projectId } = useProject();
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const canManage = useCanManageCreators();
  const { byId: creatorsById } = useCreatorDirectory(projectId);
  const [payouts, setPayouts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [period, setPeriod] = useState("all");
  const [generateOpen, setGenerateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let alive = true;
    listPayouts(projectId).then((rows) => {
      if (!alive) return;
      setPayouts(rows ?? []);
      setFailed(!rows);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const reload = async () => {
    const rows = await listPayouts(projectId);
    if (rows) setPayouts(rows);
    setFailed(!rows);
  };

  const periodOptions = useMemo(
    () => [{ value: "all", label: "All months" }, ...[...new Set(payouts.map((p) => p.period))].sort().reverse().map((p) => ({ value: p, label: periodLabel(p) }))],
    [payouts],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return payouts.filter((p) => {
      if (status !== "all" && p.status !== status) return false;
      if (period !== "all" && p.period !== period) return false;
      const creator = creatorsById.get(p.creatorId);
      return !q || `${creator?.name || ""} ${creator?.email || ""} ${p.reference}`.toLowerCase().includes(q);
    });
  }, [payouts, query, status, period, creatorsById]);

  const stats = useMemo(() => {
    const of = (s) => payouts.filter((p) => p.status === s);
    const paidThisYear = of("paid").filter((p) => p.paidAt && new Date(p.paidAt).getFullYear() === new Date().getFullYear());
    return [
      { label: "To approve", value: formatNumber(of("pending").length), footer: sumByCurrency(of("pending")) },
      { label: "Approved, not paid", value: formatNumber(of("approved").length), footer: sumByCurrency(of("approved")) },
      { label: "Paid this year", value: formatNumber(paidThisYear.length), footer: sumByCurrency(paidThisYear) },
      { label: "Creators paid", value: formatNumber(new Set(of("paid").map((p) => p.creatorId)).size), footer: "All time" },
    ];
  }, [payouts]);

  const pager = usePagination(filtered, { resetKey: `${query}|${status}|${period}` });

  const replace = (saved) => setPayouts((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));

  const handleGenerated = async (result, error, month) => {
    await reload();
    if (!result) {
      toast.error(error || "Couldn't generate payouts.");
      return;
    }
    setGenerateOpen(false);
    const total = result.created + result.updated;
    if (!total) toast.message(`Nothing new to pay out for ${periodLabel(month)}.`);
    else toast.success(`${total} ${total === 1 ? "payout" : "payouts"} ready to review for ${periodLabel(month)}.`);
  };

  const handleApprove = async (payout) => {
    setBusyId(payout.id);
    const saved = await approvePayout(payout.id);
    setBusyId(null);
    if (saved) {
      replace(saved);
      toast.success("Payout approved.");
    } else {
      toast.error("Couldn't approve it. It may have changed since you opened it.");
      reload();
    }
  };

  const handlePaid = async (payout, form) => {
    const saved = await markPayoutPaid(payout.id, { method: form.method, reference: form.reference.trim(), paidAt: fromLocalInput(form.paidOn ? `${form.paidOn}T12:00` : "", shown().timezone) || undefined });
    setPayTarget(null);
    if (saved) {
      replace(saved);
      toast.success("Marked as paid.");
    } else {
      toast.error("Couldn't mark it as paid. It may have changed since you opened it.");
      reload();
    }
  };

  const handleCancel = async (payout) => {
    const ok = await cancelPayout(payout.id);
    setCancelTarget(null);
    if (ok) {
      setPayouts((prev) => prev.filter((p) => p.id !== payout.id));
      if (payout.id === recordId) {
        forgetUnsaved();
        closeRecord();
      }
      toast.success("Payout cancelled. Its orders and fees are ready to pay out again.");
    } else {
      toast.error("Couldn't cancel it. A paid payout can't be cancelled.");
      reload();
    }
  };

  const handleNotes = async (payout, notes) => {
    const saved = await updatePayoutNotes(payout.id, notes);
    if (saved) {
      replace(saved);
      toast.success("Notes saved.");
    } else {
      toast.error("Couldn't save the notes.");
    }
    return Boolean(saved);
  };

  const handleExport = async () => {
    setExporting(true);
    const params = new URLSearchParams();
    if (period !== "all") params.set("period", period);
    if (status !== "all") params.set("status", status);
    const ok = await downloadFrom(`/api/projects/${projectId}/creators/payouts/export?${params}`, `creator-payouts${period !== "all" ? `-${period}` : ""}.csv`);
    setExporting(false);
    if (!ok) toast.error("Couldn't export the payouts.");
  };

  const dialogs = (
    <>
      {payTarget ? <MarkPaidDialog key={payTarget.id} payout={payTarget} creator={creatorsById.get(payTarget.creatorId)} onCancel={() => setPayTarget(null)} onConfirm={handlePaid} /> : null}
      <CancelDialog payout={cancelTarget} creator={creatorsById.get(cancelTarget?.creatorId)} onClose={() => setCancelTarget(null)} onConfirm={handleCancel} />
    </>
  );

  const open = payouts.find((p) => p.id === recordId);
  if (open) {
    return (
      <>
        <PayoutDetail
          key={open.id}
          payout={open}
          creator={creatorsById.get(open.creatorId)}
          projectId={projectId}
          canManage={canManage}
          busy={busyId === open.id}
          onBack={closeRecord}
          onApprove={handleApprove}
          onPay={setPayTarget}
          onCancel={setCancelTarget}
          onSaveNotes={handleNotes}
        />
        {dialogs}
      </>
    );
  }

  const filtersActive = Boolean(query) || status !== "all" || period !== "all";

  const columns = [
    { key: "creator", header: "Creator", render: (p) => <CreatorCell creator={creatorsById.get(p.creatorId)} /> },
    { key: "period", header: "Month", render: (p) => <span className="text-text-secondary">{periodLabel(p.period)}</span> },
    { key: "covers", header: "Covers", render: (p) => <span className="text-text-secondary">{linesSummary(p.lines)}</span> },
    { key: "status", header: "Status", render: (p) => <StatusPill status={p.status} map={PAYOUT_STATUS_MAP} /> },
    { key: "amount", header: "Amount", align: "right", className: "tabular-nums font-medium text-foreground", render: (p) => (
        <div className="flex flex-col items-end">
          {formatMoney(p.amount, p.currency)}
          {p.changes.length ? <span className="text-xs font-normal text-text-tertiary">Changed since it was made</span> : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (p) => (
        <ActionMenu
          label={`Actions for ${creatorsById.get(p.creatorId)?.name || "this payout"}`}
          items={[
            { label: "Open", icon: FileText, onSelect: () => openRecord(p.id) },
            canManage && p.status === "pending" && { label: "Approve", icon: Check, onSelect: () => handleApprove(p) },
            canManage && p.status === "approved" && { label: "Mark as paid", icon: HandCoins, onSelect: () => setPayTarget(p) },
            canManage && p.status !== "paid" && { separator: true },
            canManage && p.status !== "paid" && { label: "Cancel payout", icon: Ban, destructive: true, onSelect: () => setCancelTarget(p) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Payouts"
        description="What you owe each creator for approved orders and finished collaborations."
        actions={
          canManage ? (
            <>
              <Button variant="outline" className={OUTLINE_BUTTON} onClick={handleExport} disabled={exporting || !payouts.length}>
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export CSV
              </Button>
              <Button onClick={() => setGenerateOpen(true)}>
                <Wallet className="h-4 w-4" /> Generate payouts
              </Button>
            </>
          ) : null
        }
      />

      <Notice icon={Info} title="This is a record, not a payment">
        Geiger doesn&apos;t send money. Pay creators from your bank or PayPal, then mark each payout as paid here.
      </Notice>

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={status} onValueChange={setStatus} options={PAYOUT_STATUS_OPTIONS} />
          <FilterDropdown value={period} onValueChange={setPeriod} options={periodOptions} />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search creators or references…" />
      </Toolbar>

      {loading ? (
        <LoadingPanel label="Loading payouts" />
      ) : failed ? (
        <LoadFailedState icon={Wallet} noun="payouts" onRetry={reload} />
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(p) => p.id}
            onRowClick={(p) => openRecord(p.id)}
            empty={
              <ListEmptyState
                icon={Wallet}
                filtersActive={filtersActive}
                title="No payouts yet"
                description="Approve orders in Affiliate Links or complete a collaboration with a fee, then generate the month's payouts here."
                onClear={() => {
                  setQuery("");
                  setStatus("all");
                  setPeriod("all");
                }}
                action={
                  canManage ? (
                    <Button onClick={() => setGenerateOpen(true)}>
                      <Wallet className="h-4 w-4" /> Generate payouts
                    </Button>
                  ) : null
                }
              />
            }
          />
          <ListPagination {...pager} itemLabel="payouts" />
        </div>
      )}

      <GenerateDialog open={generateOpen} onOpenChange={setGenerateOpen} projectId={projectId} creatorsById={creatorsById} onGenerated={handleGenerated} />
      {dialogs}
    </MainScreenWrapper>
  );
}

export default PayoutsScreen;
