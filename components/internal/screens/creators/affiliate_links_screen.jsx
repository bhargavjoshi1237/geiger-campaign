"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, FileText, LayoutList, Link2, Loader2, Pause, Play, Plus, ShoppingBag, Trash2, Undo2, X } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { useUnsavedChanges } from "@/components/internal/shared/unsaved_changes";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { copyText, useAcquisitionStatus } from "@/components/internal/screens/acquisition/shared";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useProject } from "@/context/project-context";
import { apiGet } from "@/lib/api/client";
import { getUser } from "@/lib/supabase/user";
import {
  createAffiliateLink,
  listAffiliateConversions,
  listAffiliateLinks,
  listCommerceCoupons,
  normalizeCode,
  refreshLinkTotals,
  setConversionsStatus,
  softDeleteAffiliateLink,
  updateAffiliateLink,
} from "@/lib/supabase/affiliate_links";
import { couponLabel, linkIssue, normalizeDestination, suggestCode } from "@/lib/creators/links";
import { describeCommission } from "@/lib/creators/ledger";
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
  InlineTitleInput,
  Input,
  ScreenHeader,
  SearchInput,
  SectionCard,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsList,
  StatGrid,
  StatsBar,
  StatusPill,
  Toolbar,
} from "@geiger/ui";
import {
  ATTRIBUTION_LABELS,
  CONVERSION_STATUS_MAP,
  CONVERSION_STATUS_OPTIONS,
  CURRENCIES,
  LINK_STATUS_MAP,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  linkAmounts,
  refundNote,
} from "./constants";
import {
  CreatorCell,
  CreatorPicker,
  DeleteConfirmDialog,
  ListEmptyState,
  LoadFailedState,
  LoadingPanel,
  OUTLINE_BUTTON,
  ValueRow,
  useCanManageCreators,
  useCreatorDirectory,
} from "./creators_kit";
import { statValue } from "@/components/internal/shared/stat_value";

const LINK_NAV = [
  { key: "overview", label: "Overview", icon: LayoutList, desc: "The link to share and what it has brought in." },
  { key: "conversions", label: "Conversions", icon: ShoppingBag, desc: "Orders this link gets credit for. Approve them to pay the creator." },
];

const STATUS_FILTERS = [
  { value: "all", label: "All links" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
];

const blankLink = {
  creatorId: null,
  code: "",
  name: "",
  destinationUrl: "",
  couponId: null,
  discountCode: "",
  commission: { kind: "percent", value: 10, holdDays: 0 },
  currency: "USD",
  attributionWindowDays: 30,
};

const toDraft = (l) => ({
  creatorId: l.creatorId,
  code: l.code,
  name: l.name,
  destinationUrl: l.destinationUrl,
  couponId: l.couponId,
  discountCode: l.discountCode,
  commission: { ...l.commission },
  currency: l.currency,
  attributionWindowDays: l.attributionWindowDays,
});

async function codeProblem(projectId, code, exceptId) {
  const params = new URLSearchParams({ code });
  if (exceptId) params.set("exceptId", exceptId);
  const { ok, data, error } = await apiGet(`/api/projects/${projectId}/creators/links/code-available?${params}`);
  if (!ok) return error || "Couldn't check the code. Try again.";
  return data?.available ? null : `The code "${code}" is already used by another link. Choose a different one.`;
}

// The fields a link has, shared by the create dialog and the editor.
function LinkFields({ draft, setDraft, creators, coupons, idPrefix, disabled, full = false, codeHint }) {
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const setCommission = (patch) => setDraft((d) => ({ ...d, commission: { ...d.commission, ...patch } }));
  const coupon = coupons.find((c) => c.id === draft.couponId);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Creator">
        <CreatorPicker creators={creators} value={draft.creatorId} onChange={set("creatorId")} disabled={disabled} />
      </Field>
      <Field label="Code" htmlFor={`${idPrefix}-code`} hint={codeHint}>
        <Input
          id={`${idPrefix}-code`}
          value={draft.code}
          maxLength={40}
          onChange={(e) => set("code")(normalizeCode(e.target.value))}
          disabled={disabled}
          placeholder={suggestCode(creators.find((c) => c.id === draft.creatorId)?.name, 0) || "e.g. LENA15"}
        />
      </Field>
      <Field label="Opens this page" htmlFor={`${idPrefix}-dest`} className="sm:col-span-2" hint="The page on your site people land on after they click.">
        <Input
          id={`${idPrefix}-dest`}
          inputMode="url"
          value={draft.destinationUrl}
          onChange={(e) => set("destinationUrl")(e.target.value)}
          disabled={disabled}
          placeholder="https://yourstore.com/collections/new"
        />
      </Field>
      <Field label="Commission">
        <div className="flex gap-2">
          <Input
            type="number"
            min="0"
            max={draft.commission.kind === "percent" ? "100" : undefined}
            step="0.5"
            aria-label="Commission amount"
            value={draft.commission.value}
            onChange={(e) => setCommission({ value: e.target.value })}
            disabled={disabled}
          />
          <Select value={draft.commission.kind} onValueChange={(kind) => setCommission({ kind })} disabled={disabled}>
            <SelectTrigger className="w-44 shrink-0" aria-label="Commission type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="percent">% of the order</SelectItem>
              <SelectItem value="flat">Flat, per order</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Field>
      <Field label="Currency" hint={draft.commission.kind === "flat" ? "What the creator is paid in for each order." : "Used when an order doesn't say its own."}>
        <Select value={draft.currency} onValueChange={set("currency")} disabled={disabled}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...new Set([...CURRENCIES, draft.currency])].map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Linked coupon" hint={coupons.length ? "Orders with this coupon count for the creator, even without the link." : "Coupons you add under Commerce show up here."}>
        <Select
          value={draft.couponId || "none"}
          onValueChange={(id) => {
            const next = coupons.find((c) => c.id === id);
            setDraft((d) => ({ ...d, couponId: next?.id || null, discountCode: next?.code || "" }));
          }}
          disabled={disabled}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="none">No coupon</SelectItem>
            {draft.couponId && !coupon ? <SelectItem value={draft.couponId}>{draft.discountCode || "Deleted coupon"}</SelectItem> : null}
            {coupons.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.code} · {couponLabel(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Attribution window (days)" htmlFor={`${idPrefix}-window`} hint="How long after a click an order still counts.">
        <Input
          id={`${idPrefix}-window`}
          type="number"
          min="1"
          max="365"
          value={draft.attributionWindowDays}
          onChange={(e) => set("attributionWindowDays")(e.target.value)}
          disabled={disabled}
        />
      </Field>
      {full ? (
        <>
          <Field label="Discount code" htmlFor={`${idPrefix}-discount`} hint={draft.couponId ? "Comes from the linked coupon." : "A code from your store that isn't in Commerce here."}>
            <Input
              id={`${idPrefix}-discount`}
              value={draft.discountCode}
              onChange={(e) => set("discountCode")(e.target.value.toUpperCase())}
              disabled={disabled || Boolean(draft.couponId)}
              placeholder="LENA15"
            />
          </Field>
          <Field label="Approve automatically after (days)" htmlFor={`${idPrefix}-hold`} hint="0 means you approve every order yourself. Set it past your refund period. Orders we know only through a visitor's browser always wait for you.">
            <Input
              id={`${idPrefix}-hold`}
              type="number"
              min="0"
              max="365"
              value={draft.commission.holdDays}
              onChange={(e) => setCommission({ holdDays: e.target.value })}
              disabled={disabled}
            />
          </Field>
        </>
      ) : null}
    </div>
  );
}

function CreateLinkDialog({ open, onOpenChange, projectId, creators, coupons, onCreate }) {
  const [draft, setDraft] = useState(blankLink);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const issue = linkIssue(draft);
    if (issue) return setProblem(issue);
    setBusy(true);
    const taken = await codeProblem(projectId, draft.code);
    if (taken) {
      setBusy(false);
      return setProblem(taken);
    }
    const saved = await onCreate({ ...draft, destinationUrl: normalizeDestination(draft.destinationUrl) });
    setBusy(false);
    if (!saved) return setProblem("Couldn't create the link. Try again.");
    setDraft(blankLink);
    setProblem(null);
    return onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New affiliate link</DialogTitle>
          <DialogDescription>A short link for one creator. Clicks and orders through it are counted for them.</DialogDescription>
        </DialogHeader>
        <LinkFields
          idPrefix="nl"
          draft={draft}
          setDraft={(next) => {
            setProblem(null);
            setDraft(next);
          }}
          creators={creators}
          coupons={coupons}
          disabled={busy}
        />
        {problem ? (
          <p className="text-sm text-red-600 dark:text-red-400" role="alert">
            {problem}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create link
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Orders credited to links, with approve and reject. `linksById` adds a link column when several are shown.
function ConversionsTable({ rows, linksById, creatorsById, canManage, busyIds, onDecide, empty }) {
  const pager = usePagination(rows, { resetKey: rows.length ? "rows" : "none" });
  const columns = [
    {
      key: "order",
      header: "Order",
      render: (c) => (
        <div className="flex flex-col">
          <span className="font-medium text-foreground">{c.orderLabel}</span>
          <span className="whitespace-nowrap text-xs text-text-secondary">{formatDateTime(c.occurredAt)}</span>
          <span className="text-xs text-text-tertiary">Matched: {ATTRIBUTION_LABELS[c.attributedVia] || c.attributedVia}</span>
        </div>
      ),
    },
    linksById && {
      key: "link",
      header: "Creator",
      render: (c) => <CreatorCell creator={creatorsById.get(c.creatorId)} meta={linksById.get(c.affiliateLinkId)?.code || "Deleted link"} />,
    },
    { key: "revenue", header: "Order value", align: "right", className: "tabular-nums", render: (c) => formatMoney(c.revenue, c.orderCurrency) },
    { key: "commission", header: "Commission", align: "right", className: "tabular-nums font-medium text-foreground", render: (c) => formatMoney(c.commission, c.currency) },
    {
      key: "status",
      header: "Status",
      render: (c) => (
        <div className="flex min-w-28 flex-col items-start gap-0.5">
          <StatusPill status={c.status} map={CONVERSION_STATUS_MAP} />
          {c.payoutId && c.status !== "paid" ? <span className="text-xs text-text-tertiary">On a payout</span> : null}
          {c.status === "pending" && (c.fromBrowser || c.browserMatch) ? (
            <span className="max-w-48 text-xs text-text-tertiary">
              {c.fromBrowser ? "Not confirmed by your store" : "The link to this creator comes from the visitor's browser. Check it before you approve."}
            </span>
          ) : null}
          {refundNote(c) ? <span className="max-w-48 text-xs text-text-tertiary">{refundNote(c)}</span> : null}
        </div>
      ),
    },
    canManage && {
      key: "actions",
      header: "",
      align: "right",
      render: (c) => {
        if (c.payoutId || c.status === "paid") return null;
        const busy = busyIds.has(c.id);
        return (
          <div className="flex justify-end gap-2">
            {c.status === "pending" ? (
              <>
                <Button size="sm" variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => onDecide([c], "approved")}>
                  <Check className="h-3.5 w-3.5" /> Approve
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Reject" title="Reject" disabled={busy} onClick={() => onDecide([c], "rejected")}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => onDecide([c], "pending")}>
                <Undo2 className="h-3.5 w-3.5" /> Undo
              </Button>
            )}
          </div>
        );
      },
    },
  ].filter(Boolean);
  return (
    <div className="space-y-5">
      <DataTable columns={columns} data={pager.pageItems} getRowKey={(c) => c.id} empty={empty} />
      <ListPagination {...pager} itemLabel="conversions" />
    </div>
  );
}

function LinkEditor({ record, projectId, creators, creatorsById, coupons, conversions, publicLink, canManage, busyIds, onBack, onSave, onDelete, onDecide }) {
  const { section } = useWorkspaceUrl();
  const [draft, setDraft] = useState(() => toDraft(record));
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(record));
  const creator = creatorsById.get(record.creatorId);
  const pending = conversions.filter((c) => c.status === "pending" && !c.payoutId);

  const save = async () => {
    const issue = linkIssue(draft);
    if (issue) {
      toast.error(issue);
      return false;
    }
    setSaving(true);
    const taken = draft.code.toLowerCase() === record.code.toLowerCase() ? null : await codeProblem(projectId, draft.code, record.id);
    if (taken) toast.error(taken);
    const saved = taken ? null : await onSave(record.id, { ...draft, destinationUrl: normalizeDestination(draft.destinationUrl) });
    if (saved) setDraft(toDraft(saved));
    setSaving(false);
    return Boolean(saved);
  };

  const unsaved = useUnsavedChanges(canManage && dirty, { onSave: save });

  return (
    <EditorShell
      back={{ label: "Back", onClick: () => unsaved.guard(onBack) }}
      after={unsaved.dialog}
      title={
        <InlineTitleInput
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          aria-label="Link name"
          placeholder={record.code}
          disabled={!canManage}
          className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
        />
      }
      status={record.status}
      statusMap={LINK_STATUS_MAP}
      badges={
        <span className="text-xs text-text-tertiary">
          {creator?.name || "Unknown creator"} · {describeCommission(record.commission, record.currency)}
        </span>
      }
      actions={
        <>
          {canManage ? (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Delete link"
                className="text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
                onClick={() => onDelete(record)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
              <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => onSave(record.id, { status: record.status === "active" ? "paused" : "active" })}>
                {record.status === "active" ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {record.status === "active" ? "Pause" : "Turn on"}
              </Button>
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || saving} onClick={save}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
              </Button>
            </>
          ) : null}
          <Button onClick={() => copyText(publicLink, "Link copied.")}>
            <Copy className="h-4 w-4" /> Copy link
          </Button>
        </>
      }
      nav={LINK_NAV}
      defaultSection="overview"
      sectionAction={
        section === "conversions" && canManage && pending.length ? (
          <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => onDecide(pending, "approved")}>
            <Check className="h-4 w-4" /> Approve all {pending.length}
          </Button>
        ) : null
      }
    >
      {({ active }) =>
        active === "conversions" ? (
          <ConversionsTable
            rows={conversions}
            canManage={canManage}
            busyIds={busyIds}
            onDecide={onDecide}
            empty={
              <ListEmptyState
                icon={ShoppingBag}
                title="No orders yet"
                description="Orders from your connected store show up here within about an hour or two, once they carry this link, its discount code or a recent click."
              />
            }
          />
        ) : (
          <div className="space-y-6">
            <StatGrid
              columns={4}
              stats={[
                { label: "Clicks", value: formatNumber(record.clicks), footer: record.lastClickAt ? `Last one ${formatDate(record.lastClickAt)}` : "None yet" },
                { label: "Conversions", value: formatNumber(record.conversions), footer: pending.length ? `${pending.length} to review` : "Rejected ones aren't counted" },
                { label: "Order value", value: statValue(linkAmounts([record], "revenue")), footer: "After refunds" },
                { label: "Earned", value: statValue(linkAmounts([record], "commission")), footer: "By the creator" },
              ]}
            />
            <SectionCard bare title="Link to share" description="Send this to the creator. Bots and previews aren't counted as clicks.">
              <SettingsList>
                <ValueRow title="Short link" value={<span className="break-all">{publicLink}</span>} />
                {record.discountCode ? <ValueRow title="Discount code" value={record.discountCode} /> : null}
              </SettingsList>
              {record.status === "paused" ? <p className="mt-3 text-sm text-text-secondary">This link is paused. People who click it see a page saying it&apos;s no longer active.</p> : null}
            </SectionCard>
            <SectionCard bare title="Settings" description="A new commission applies to orders from now on. Past orders keep theirs.">
              <LinkFields
                idPrefix="el"
                full
                draft={draft}
                setDraft={setDraft}
                creators={creators}
                coupons={coupons}
                disabled={!canManage || saving}
                codeHint={draft.code !== record.code ? "The old link stops working once you save a new code." : undefined}
              />
            </SectionCard>
          </div>
        )
      }
    </EditorShell>
  );
}

export function AffiliateLinksScreen() {
  const { projectId } = useProject();
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const canManage = useCanManageCreators();
  const { creators, byId: creatorsById } = useCreatorDirectory(projectId);
  const { baseUrl } = useAcquisitionStatus(projectId);
  const [links, setLinks] = useState([]);
  const [conversions, setConversions] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [userId, setUserId] = useState(null);
  const [view, setView] = useState("links");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [conversionStatus, setConversionStatus] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());

  useEffect(() => {
    let alive = true;
    Promise.all([listAffiliateLinks(projectId), listAffiliateConversions(projectId), listCommerceCoupons(projectId), getUser()]).then(
      ([linkRows, conversionRows, couponRows, user]) => {
        if (!alive) return;
        setLinks(linkRows ?? []);
        setConversions(conversionRows ?? []);
        setCoupons(couponRows ?? []);
        setUserId(user?.id || null);
        setFailed(!linkRows || !conversionRows);
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [projectId]);

  const reload = async () => {
    const [linkRows, conversionRows] = await Promise.all([listAffiliateLinks(projectId), listAffiliateConversions(projectId)]);
    if (linkRows) setLinks(linkRows);
    if (conversionRows) setConversions(conversionRows);
    setFailed(!linkRows || !conversionRows);
  };

  const linksById = useMemo(() => new Map(links.map((l) => [l.id, l])), [links]);
  const linkUrl = (link) => (baseUrl ? `${baseUrl}/a/${link.code}` : "");

  const filteredLinks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return links.filter((l) => {
      if (status !== "all" && l.status !== status) return false;
      return !q || `${l.code} ${l.name} ${l.discountCode} ${creatorsById.get(l.creatorId)?.name || ""}`.toLowerCase().includes(q);
    });
  }, [links, query, status, creatorsById]);

  const filteredConversions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversions.filter((c) => {
      if (conversionStatus !== "all" && c.status !== conversionStatus) return false;
      return !q || `${c.orderLabel} ${c.orderExternalId} ${linksById.get(c.affiliateLinkId)?.code || ""} ${creatorsById.get(c.creatorId)?.name || ""}`.toLowerCase().includes(q);
    });
  }, [conversions, query, conversionStatus, linksById, creatorsById]);

  const toReview = useMemo(() => conversions.filter((c) => c.status === "pending" && !c.payoutId), [conversions]);

  const stats = useMemo(() => {
    return [
      { label: "Clicks", value: formatNumber(links.reduce((s, l) => s + l.clicks, 0)), footer: `${links.filter((l) => l.status === "active").length} active links` },
      { label: "Conversions", value: formatNumber(links.reduce((s, l) => s + l.conversions, 0)), footer: toReview.length ? `${toReview.length} to review` : "Nothing to review" },
      { label: "Order value", value: statValue(linkAmounts(links, "revenue")), footer: "From creator links" },
      { label: "Creators earned", value: statValue(linkAmounts(links, "commission")), footer: "Approved and pending" },
    ];
  }, [links, toReview]);

  const pager = usePagination(filteredLinks, { resetKey: `${query}|${status}` });

  const handleCreate = async (input) => {
    const saved = await createAffiliateLink(projectId, { ...input, status: "active", createdBy: userId });
    if (!saved) return null;
    setLinks((prev) => [saved, ...prev]);
    openRecord(saved.id);
    toast.success(`Created the link "${saved.code}".`);
    return saved;
  };

  const handleSave = async (id, patch) => {
    const saved = await updateAffiliateLink(id, patch);
    if (saved) {
      setLinks((prev) => prev.map((l) => (l.id === id ? saved : l)));
      toast.success("status" in patch ? (saved.status === "active" ? "The link is on." : "The link is paused.") : "Link saved.");
    } else {
      toast.error("Couldn't save the link.");
    }
    return saved;
  };

  const handleDelete = async (link) => {
    setDeleteTarget(null);
    const ok = await softDeleteAffiliateLink(link.id);
    if (!ok) {
      toast.error("Couldn't delete the link.");
      return;
    }
    setLinks((prev) => prev.filter((l) => l.id !== link.id));
    if (link.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    toast.success(`Deleted the link "${link.code}".`);
  };

  const updateTotals = async (linkIds) => {
    const totals = await refreshLinkTotals(projectId, linkIds);
    if (!totals) {
      toast.error("The totals on this link are out of date.", { action: { label: "Update them", onClick: () => updateTotals(linkIds) } });
      return;
    }
    const byId = new Map(totals.map((t) => [t.id, t]));
    setLinks((prev) => prev.map((l) => (byId.has(l.id) ? { ...l, ...byId.get(l.id) } : l)));
  };

  const handleDecide = async (rows, nextStatus) => {
    const ids = rows.map((c) => c.id);
    setBusyIds((prev) => new Set([...prev, ...ids]));
    const changed = await setConversionsStatus(ids, nextStatus);
    setBusyIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    if (!changed) {
      toast.error("Couldn't update the conversion.");
      return;
    }
    const byId = new Map(changed.map((c) => [c.id, c]));
    setConversions((prev) => prev.map((c) => byId.get(c.id) || c));
    if (changed.length < ids.length) {
      toast.error(changed.length ? `${changed.length} of ${ids.length} updated. The rest are already on a payout.` : "This one is already on a payout.");
      reload();
    } else {
      const noun = changed.length === 1 ? "Conversion" : `${changed.length} conversions`;
      toast.success(nextStatus === "pending" ? `${noun} moved back to pending.` : `${noun} ${nextStatus}.`);
    }
    if (changed.length) await updateTotals([...new Set(changed.map((c) => c.affiliateLinkId))]);
  };

  const deleteDialog = (
    <DeleteConfirmDialog
      target={deleteTarget}
      title="Delete link"
      name={deleteTarget?.code}
      description="The link stops working. Conversions it already earned stay on the creator's payouts."
      onCancel={() => setDeleteTarget(null)}
      onConfirm={handleDelete}
    />
  );

  const open = links.find((l) => l.id === recordId);
  if (open) {
    return (
      <>
        <LinkEditor
          key={open.id}
          record={open}
          projectId={projectId}
          creators={creators}
          creatorsById={creatorsById}
          coupons={coupons}
          conversions={conversions.filter((c) => c.affiliateLinkId === open.id)}
          publicLink={linkUrl(open)}
          canManage={canManage}
          busyIds={busyIds}
          onBack={closeRecord}
          onSave={handleSave}
          onDelete={setDeleteTarget}
          onDecide={handleDecide}
        />
        {deleteDialog}
      </>
    );
  }

  const columns = [
    {
      key: "link",
      header: "Link",
      render: (l) => <CreatorCell creator={creatorsById.get(l.creatorId)} meta={l.name ? `${l.code} · ${l.name}` : l.code} />,
    },
    { key: "status", header: "Status", render: (l) => <StatusPill status={l.status} map={LINK_STATUS_MAP} /> },
    { key: "commission", header: "Commission", render: (l) => <span className="text-text-secondary">{describeCommission(l.commission, l.currency)}</span> },
    { key: "clicks", header: "Clicks", align: "right", className: "tabular-nums", render: (l) => formatNumber(l.clicks) },
    { key: "conversions", header: "Conversions", align: "right", className: "tabular-nums", render: (l) => formatNumber(l.conversions) },
    { key: "earned", header: "Earned", align: "right", className: "tabular-nums font-medium text-foreground", render: (l) => linkAmounts([l], "commission") },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (l) => (
        <ActionMenu
          label={`Actions for ${l.code}`}
          items={[
            { label: "Open", icon: FileText, onSelect: () => openRecord(l.id) },
            { label: "Copy link", icon: Copy, onSelect: () => copyText(linkUrl(l), "Link copied.") },
            canManage && {
              label: l.status === "active" ? "Pause" : "Turn on",
              icon: l.status === "active" ? Pause : Play,
              onSelect: () => handleSave(l.id, { status: l.status === "active" ? "paused" : "active" }),
            },
            canManage && { separator: true },
            canManage && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(l) },
          ]}
        />
      ),
    },
  ];

  const filtersActive = Boolean(query) || (view === "links" ? status !== "all" : conversionStatus !== "all");
  const clearFilters = () => {
    setQuery("");
    setStatus("all");
    setConversionStatus("all");
  };
  const createButton =
    canManage && creators.length ? (
      <Button onClick={() => setCreateOpen(true)}>
        <Plus className="h-4 w-4" /> New link
      </Button>
    ) : null;

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Affiliate Links" description="Give each creator a link and a code, then see the clicks, orders and commission they bring in." actions={createButton} />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            value={view}
            onChange={setView}
            className="w-fit"
            tabs={[
              { value: "links", label: "Links" },
              { value: "conversions", label: toReview.length ? `Conversions (${toReview.length} to review)` : "Conversions" },
            ]}
          />
          {view === "links" ? (
            <FilterDropdown value={status} onValueChange={setStatus} options={STATUS_FILTERS} />
          ) : (
            <FilterDropdown value={conversionStatus} onValueChange={setConversionStatus} options={CONVERSION_STATUS_OPTIONS} />
          )}
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder={view === "links" ? "Search links or creators…" : "Search orders or creators…"} />
      </Toolbar>

      {loading ? (
        <LoadingPanel label="Loading affiliate links" />
      ) : failed ? (
        <LoadFailedState icon={Link2} noun="affiliate links" onRetry={reload} />
      ) : view === "conversions" ? (
        <ConversionsTable
          rows={filteredConversions}
          linksById={linksById}
          creatorsById={creatorsById}
          canManage={canManage}
          busyIds={busyIds}
          onDecide={handleDecide}
          empty={
            <ListEmptyState
              icon={ShoppingBag}
              filtersActive={filtersActive}
              title="No conversions yet"
              description="Orders from your connected store that came through a creator's link or code show up here."
              onClear={clearFilters}
            />
          }
        />
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(l) => l.id}
            onRowClick={(l) => openRecord(l.id)}
            empty={
              <ListEmptyState
                icon={Link2}
                filtersActive={filtersActive}
                title="No affiliate links yet"
                description={creators.length ? "Create a link for a creator to start counting the clicks and orders they bring." : "Add a creator in Creator Discovery first, then create their link here."}
                onClear={clearFilters}
                action={createButton}
              />
            }
          />
          <ListPagination {...pager} itemLabel="links" />
        </div>
      )}

      <CreateLinkDialog open={createOpen} onOpenChange={setCreateOpen} projectId={projectId} creators={creators} coupons={coupons} onCreate={handleCreate} />
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default AffiliateLinksScreen;
