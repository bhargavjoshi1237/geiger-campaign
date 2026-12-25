"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  CalendarClock,
  Copy,
  CopyPlus,
  Download,
  FileText,
  KeySquare,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Store,
  TicketPercent,
  Trash2,
} from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useProject } from "@/context/project-context";
import { useCan } from "@/context/rbac-context";
import { apiPost } from "@/lib/api/client";
import { getUser } from "@/lib/supabase/user";
import { countCouponCodes, createCoupon, getCoupon, listCouponCodes, listCoupons, listRedeemedCodes, softDeleteCoupon, updateCoupon } from "@/lib/supabase/coupons";
import { listOrders } from "@/lib/supabase/orders";
import { listStores } from "@/lib/supabase/stores";
import { MAX_CODES_PER_RUN, couponCodesToCsv, couponDisplayStatus } from "@/lib/commerce/coupons";
import { netRevenue, totalInPrimaryCurrency } from "@/lib/commerce/metrics";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ScreenHeader,
  SearchInput,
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
  LoadingArea,
} from "@geiger/ui";
import {
  COUPON_KIND_MAP,
  COUPON_STATUS_MAP,
  DANGER_ICON_BUTTON,
  OUTLINE_BUTTON,
  copyText,
  toFilterOptions,
} from "./constants";
import { ConfirmDialog, ListEmpty, ReadOnly } from "./commerce_ui";
import { pushCouponToStore } from "./coupons/push_runner";
import { CouponStoreSection, couponStores, removeCouponFromStore } from "./coupons/store_section";
import { useCommerceFormat } from "./use_commerce_format";

const STATUS_FILTER_OPTIONS = toFilterOptions(COUPON_STATUS_MAP, "All statuses");
const KIND_FILTER_OPTIONS = toFilterOptions(COUPON_KIND_MAP, "All types");
const ALL_STORES = "all";

const COUPON_NAV = [
  { key: "details", label: "Details", icon: FileText, desc: "The code shoppers enter and the discount it gives." },
  { key: "limits", label: "Limits", icon: CalendarClock, desc: "Usage caps, schedule and whether it's live." },
  { key: "codes", label: "Unique codes", icon: KeySquare, desc: "Single-use codes for one shopper each, exportable as CSV." },
  { key: "store", label: "Store & messages", icon: Store, desc: "Whether checkout accepts it, and how to put it in a message." },
  { key: "performance", label: "Performance", icon: BarChart3, desc: "Redemptions and the revenue orders with this coupon brought in." },
];

const EMPTY_FORM = { code: "", kind: "percent", value: "", usageLimit: "", expiresAt: "", uniqueCodes: false, pushTo: "" };
const GEIGER_ONLY = "geiger";

const intOrNull = (v) => (v === "" || v == null ? null : Math.max(0, Math.trunc(Number(v) || 0)));
const cleanCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");

function downloadCsv(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Orders that used one of these coupons: by its own code, or by a single-use code (recorded with its order).
function ordersUsing(orders, coupons, redeemed) {
  const codes = new Set(coupons.map((c) => c.code.toUpperCase()));
  const ids = new Set(coupons.map((c) => c.id));
  const orderIds = new Set(redeemed.filter((r) => ids.has(r.couponId)).map((r) => r.orderId));
  return orders.filter((o) => orderIds.has(o.id) || codes.has(String(o.couponCode || "").toUpperCase()));
}

function validValue(kind, value) {
  if (kind === "free_shipping") return true;
  const n = Number(value);
  if (!(n > 0)) return false;
  return kind !== "percent" || n <= 100;
}

function CreateCouponDialog({ open, onOpenChange, existingCodes, stores, onCreate }) {
  const { dateInputToIso } = useCommerceFormat();
  const [form, setForm] = useState(EMPTY_FORM);
  const [pending, setPending] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const usable = couponStores(stores);
  // Single-use codes don't exist yet at this point, so they are sent from the coupon's own page.
  const pushTo = form.uniqueCodes || !usable.length ? GEIGER_ONLY : form.pushTo || usable[0].id;

  const submit = async () => {
    const code = cleanCode(form.code);
    if (!code) return toast.error("Add a coupon code first.");
    if (existingCodes.has(code)) return toast.error(`${code} already exists.`);
    if (!validValue(form.kind, form.value)) return toast.error(form.kind === "percent" ? "Use a percentage between 1 and 100." : "Enter the discount amount.");
    setPending(true);
    const ok = await onCreate(
      {
        code,
        kind: form.kind,
        value: form.kind === "free_shipping" ? 0 : Number(form.value),
        usageLimit: intOrNull(form.usageLimit),
        expiresAt: dateInputToIso(form.expiresAt, true),
        uniqueCodes: form.uniqueCodes,
        status: "active",
      },
      pushTo === GEIGER_ONLY ? null : pushTo,
    );
    setPending(false);
    if (!ok) return;
    setForm(EMPTY_FORM);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create coupon</DialogTitle>
          <DialogDescription>A discount code for your messages. Redemptions are counted from the orders your store sends.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label={form.uniqueCodes ? "Code prefix" : "Code"} htmlFor="c-code" hint={form.uniqueCodes ? "Single-use codes are generated as PREFIX-XXXXXXXX." : "What shoppers type at checkout."}>
            <Input id="c-code" value={form.code} onChange={(e) => set("code")(cleanCode(e.target.value))} placeholder="SUMMER20" className="font-mono uppercase" autoFocus />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Type">
              <Select value={form.kind} onValueChange={set("kind")}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(COUPON_KIND_MAP).map(([value, meta]) => <SelectItem key={value} value={value}>{meta.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label={form.kind === "percent" ? "Percent off" : "Amount off"} htmlFor="c-value" hint={form.kind === "free_shipping" ? "Not needed for free shipping." : null}>
              <Input id="c-value" type="number" min="0" step="0.01" value={form.kind === "free_shipping" ? "" : form.value} onChange={(e) => set("value")(e.target.value)} disabled={form.kind === "free_shipping"} placeholder={form.kind === "percent" ? "20" : "15"} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Usage limit" htmlFor="c-limit" hint="Empty = unlimited.">
              <Input id="c-limit" type="number" min="0" value={form.usageLimit} onChange={(e) => set("usageLimit")(e.target.value)} placeholder="Unlimited" />
            </Field>
            <Field label="Expires" htmlFor="c-expiry">
              <Input id="c-expiry" type="date" value={form.expiresAt} onChange={(e) => set("expiresAt")(e.target.value)} />
            </Field>
          </div>
          <SettingsList className="border-t border-border pt-4">
            <SettingRow title="Single-use codes" description="Give every contact their own code instead of one shared code." checked={form.uniqueCodes} onCheckedChange={set("uniqueCodes")} />
          </SettingsList>
          {form.uniqueCodes ? (
            <p className="text-xs text-text-secondary">Next you generate the codes, then create them in your store so checkout accepts them.</p>
          ) : usable.length ? (
            <Field label="Where it works" hint={pushTo === GEIGER_ONLY ? "Checkout won't accept the code until it also exists in your store." : "Geiger creates the code there as soon as you save."}>
              <Select value={pushTo} onValueChange={set("pushTo")}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {usable.map((s) => <SelectItem key={s.id} value={s.id}>Create in {s.name}</SelectItem>)}
                  <SelectItem value={GEIGER_ONLY}>Only in Geiger for now</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <p className="text-xs text-text-secondary">This code will exist only in Geiger. Add the same code in your store so checkout accepts it, or connect a store with its API keys and Geiger can do that.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={!form.code || pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create coupon
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CodesSection({ projectId, coupon, stats, canEdit, onEnable, onGenerated }) {
  const { count, formatDate } = useCommerceFormat();
  const [recent, setRecent] = useState([]);
  const [form, setForm] = useState({ count: "100", prefix: coupon.code, length: "8" });
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastBatch, setLastBatch] = useState(null);
  const [version, setVersion] = useState(0);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    let alive = true;
    listCouponCodes(projectId, coupon.id, { limit: 20 }).then((rows) => {
      if (alive) setRecent(rows ?? []);
    });
    return () => {
      alive = false;
    };
  }, [projectId, coupon.id, version]);

  const generate = async () => {
    const n = Math.trunc(Number(form.count));
    if (!(n >= 1 && n <= MAX_CODES_PER_RUN)) return toast.error(`Generate between 1 and ${count(MAX_CODES_PER_RUN)} codes at a time.`);
    setGenerating(true);
    const res = await apiPost(`/api/projects/${projectId}/commerce/coupons/${coupon.id}/codes`, {
      count: n,
      prefix: form.prefix,
      length: Number(form.length) || 8,
    });
    setGenerating(false);
    if (!res.ok) return toast.error(res.error);
    setLastBatch(res.data);
    setVersion((v) => v + 1);
    onGenerated();
    toast.success(`${count(res.data.created)} codes generated.`);
  };

  const exportAll = async () => {
    setExporting(true);
    const rows = await listCouponCodes(projectId, coupon.id);
    setExporting(false);
    if (!rows) return toast.error("Couldn't load the codes.");
    downloadCsv(`${coupon.code.toLowerCase()}-codes.csv`, couponCodesToCsv(rows));
  };

  const downloadBatch = () => {
    if (!lastBatch) return;
    downloadCsv(
      `${coupon.code.toLowerCase()}-batch.csv`,
      couponCodesToCsv(lastBatch.codes.map((code) => ({ code, batch: lastBatch.batch, redeemedAt: null, createdAt: lastBatch.batch }))),
    );
  };

  if (!coupon.uniqueCodes) {
    return (
      <SectionCard bare title="Code mode" description="Whether shoppers share one code or each get their own.">
        <SettingsList>
          <SettingRow
            title="Single-use codes are off"
            description={`Shoppers share the code ${coupon.code}. Turn on single-use codes to give every shopper their own.`}
            control={
              canEdit ? (
                <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={onEnable}>Turn on</Button>
              ) : null
            }
          />
        </SettingsList>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-6">
      <SectionCard bare title="Code inventory" description="How many codes exist, how many were used, and a CSV of them all.">
        <SettingsList>
          <SettingRow title="Codes generated" description="Across every batch." control={<ReadOnly>{stats ? count(stats.total) : "—"}</ReadOnly>} />
          <SettingRow title="Given out" description="Sent to a contact in a message." control={<ReadOnly>{stats ? count(stats.given) : "—"}</ReadOnly>} />
          <SettingRow title="Redeemed" description="Codes used on an incoming order." control={<ReadOnly>{stats ? count(stats.redeemed) : "—"}</ReadOnly>} />
          <SettingRow
            title="Export"
            description="All codes with their status, for importing into your store's discount settings."
            control={
              <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={exporting || !stats?.total} onClick={exportAll}>
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export CSV
              </Button>
            }
          />
        </SettingsList>
      </SectionCard>

      {canEdit ? (
        <SectionCard bare title="Generate codes" description="Random, unambiguous characters (no 0/O or 1/I), checked for duplicates.">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="How many" htmlFor="cc-count" hint={`Up to ${count(MAX_CODES_PER_RUN)} per run.`}>
              <Input id="cc-count" type="number" min="1" max={MAX_CODES_PER_RUN} value={form.count} onChange={(e) => set("count")(e.target.value)} />
            </Field>
            <Field label="Prefix" htmlFor="cc-prefix">
              <Input id="cc-prefix" value={form.prefix} onChange={(e) => set("prefix")(cleanCode(e.target.value))} className="font-mono uppercase" />
            </Field>
            <Field label="Random characters" htmlFor="cc-length">
              <Select value={form.length} onValueChange={set("length")}>
                <SelectTrigger id="cc-length" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["6", "8", "10", "12"].map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={generate} disabled={generating}>
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Generate
            </Button>
            {lastBatch ? (
              <Button variant="outline" className={OUTLINE_BUTTON} onClick={downloadBatch}>
                <Download className="h-4 w-4" /> Download this batch ({count(lastBatch.created)})
              </Button>
            ) : null}
            <span className="text-xs text-text-tertiary">
              Example: <span className="font-mono">{form.prefix ? `${form.prefix}-` : ""}{"7KQ2M9XA".slice(0, Number(form.length) || 8).padEnd(Number(form.length) || 8, "X")}</span>
            </span>
          </div>
        </SectionCard>
      ) : null}

      <SectionCard title="Latest codes">
        {recent.length ? (
          <ul className="divide-y divide-border">
            {recent.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                <span className="font-mono text-foreground">{c.code}</span>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-text-tertiary">{c.redeemedAt ? `Redeemed ${formatDate(c.redeemedAt)}` : `Created ${formatDate(c.createdAt)}`}</span>
                  {c.redeemedAt ? <Badge variant="success">Redeemed</Badge> : c.contactId ? <Badge variant="info">Given out</Badge> : <Badge variant="neutral">Available</Badge>}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-secondary">No codes yet. Generate a batch above.</p>
        )}
      </SectionCard>
    </div>
  );
}

function PerformanceSection({ coupon, orders, redeemed, onOpenOrder }) {
  const { count, currency, formatDate, formatDateTime, money, otherTotals } = useCommerceFormat();
  const used = useMemo(() => ordersUsing(orders, [coupon], redeemed), [orders, coupon, redeemed]);
  const revenue = totalInPrimaryCurrency(used, netRevenue, { currency });
  const discount = totalInPrimaryCurrency(used, (o) => o.discount, { currency });

  return (
    <div className="space-y-6">
      <SectionCard bare title="Redemption summary" description="Redemptions, revenue and discount from orders that used this coupon.">
        <SettingsList>
          <SettingRow title="Redemptions" description="Counted as orders arrive from your stores." control={<ReadOnly>{count(coupon.usedCount)}</ReadOnly>} />
          <SettingRow title="Orders with this coupon" description="Orders in Geiger that used it." control={<ReadOnly>{count(used.length)}</ReadOnly>} />
          <SettingRow title="Revenue" description={["Net of refunds.", otherTotals(revenue)].filter(Boolean).join(" ")} control={<ReadOnly>{money(revenue.total, revenue.currency)}</ReadOnly>} />
          <SettingRow title="Discount given" description={["Total discount on those orders.", otherTotals(discount)].filter(Boolean).join(" ")} control={<ReadOnly>{money(discount.total, discount.currency)}</ReadOnly>} />
          <SettingRow title="Last used" control={<ReadOnly>{used[0] ? formatDateTime(used[0].placedAt) : "Never"}</ReadOnly>} />
        </SettingsList>
      </SectionCard>
      {used.length ? (
        <SectionCard title="Recent orders">
          <ul className="divide-y divide-border">
            {used.slice(0, 10).map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => onOpenOrder(o.id)} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm hover:text-foreground">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-mono text-foreground">{o.number} <span className="font-sans text-text-tertiary">· {o.couponCode}</span></span>
                    <span className="truncate text-xs text-text-secondary">{o.customer}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block tabular-nums text-foreground">{money(o.total, o.currency)}</span>
                    <span className="block text-xs text-text-tertiary">{formatDate(o.placedAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
    </div>
  );
}

// Editable slice of a coupon; compared against the row to derive dirty state.
const toDraft = (c, isoToDateInput) => ({
  code: c.code,
  kind: c.kind,
  value: c.kind === "free_shipping" ? "" : String(c.value),
  minSubtotal: c.minSubtotal ? String(c.minSubtotal) : "",
  usageLimit: c.usageLimit == null ? "" : String(c.usageLimit),
  perCustomerLimit: c.perCustomerLimit == null ? "" : String(c.perCustomerLimit),
  startsAt: isoToDateInput(c.startsAt),
  expiresAt: isoToDateInput(c.expiresAt),
  storeId: c.storeId || ALL_STORES,
  status: c.status,
});

function CouponEditor({ projectId, record, now, stores, orders, redeemed, codes, existingCodes, canEdit, onBack, onSave, onPush, onRefresh, onDelete, onOpenOrder }) {
  const { count, couponValue, dateInputToIso, isoToDateInput } = useCommerceFormat();
  const [draft, setDraft] = useState(() => toDraft(record, isoToDateInput));
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(record, isoToDateInput));
  const inStore = record.storeSync?.status === "live";
  const freeShipping = draft.kind === "free_shipping";
  const display = couponDisplayStatus(record, now);
  const store = stores.find((s) => s.id === record.storeId);

  const save = async () => {
    const code = cleanCode(draft.code);
    if (!code) return toast.error("A coupon needs a code.");
    if (code !== record.code && existingCodes.has(code)) return toast.error(`${code} already exists.`);
    if (!validValue(draft.kind, draft.value)) return toast.error(draft.kind === "percent" ? "Use a percentage between 1 and 100." : "Enter the discount amount.");
    setSaving(true);
    const saved = await onSave(record.id, {
      code,
      kind: draft.kind,
      value: freeShipping ? 0 : Number(draft.value),
      minSubtotal: Number(draft.minSubtotal) || 0,
      usageLimit: intOrNull(draft.usageLimit),
      perCustomerLimit: intOrNull(draft.perCustomerLimit),
      startsAt: dateInputToIso(draft.startsAt),
      expiresAt: dateInputToIso(draft.expiresAt, true),
      storeId: draft.storeId === ALL_STORES ? null : draft.storeId,
      status: draft.status,
    });
    setSaving(false);
    if (saved) setDraft(toDraft(saved, isoToDateInput));
  };

  const push = async (storeId) => {
    if (dirty) return toast.error("Save your changes first.");
    return onPush(record, storeId);
  };

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Back", onClick: onBack }}
      title={
        <InlineTitleInput
          value={draft.code}
          onChange={(e) => set("code")(cleanCode(e.target.value))}
          aria-label="Coupon code"
          placeholder="NEWCODE"
          readOnly={!canEdit}
          className="font-mono text-2xl font-semibold uppercase tracking-tight text-foreground md:text-3xl"
        />
      }
      status={display}
      statusMap={COUPON_STATUS_MAP}
      badges={
        <>
          <Badge variant={COUPON_KIND_MAP[record.kind]?.variant}>{couponValue(record, store?.currency)}</Badge>
          {record.uniqueCodes ? <Badge variant="neutral">Single-use codes</Badge> : null}
          <Badge variant={inStore ? "neutral" : "warning"}>{inStore ? `In ${record.storeSync.storeName}` : "Only in Geiger"}</Badge>
          <span className="text-xs text-text-tertiary">
            {count(record.usedCount)} {record.usageLimit != null ? `of ${count(record.usageLimit)} ` : ""}redeemed
          </span>
        </>
      }
      actions={
        canEdit ? (
          <>
            <Button variant="ghost" size="icon" aria-label="Delete coupon" className={DANGER_ICON_BUTTON} onClick={() => onDelete(record)}>
              <Trash2 className="h-4 w-4" />
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || saving} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
            </Button>
          </>
        ) : null
      }
      nav={COUPON_NAV}
      defaultSection={record.uniqueCodes ? "codes" : "details"}
    >
      {({ active }) => (
        <>
          {active === "details" ? (
            <SectionCard bare title="Code & discount" description="What shoppers enter, what it takes off and where it applies.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={record.uniqueCodes ? "Code prefix" : "Code"} htmlFor="ce-code" hint={inStore ? "Saving updates it in your store too." : "Checkout accepts it once it also exists in your store. See Store & messages."}>
                  <Input id="ce-code" value={draft.code} disabled={!canEdit} onChange={(e) => set("code")(cleanCode(e.target.value))} className="font-mono uppercase" />
                </Field>
                <Field label="Type">
                  <Select value={draft.kind} onValueChange={set("kind")} disabled={!canEdit}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(COUPON_KIND_MAP).map(([value, meta]) => <SelectItem key={value} value={value}>{meta.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={draft.kind === "percent" ? "Percent off" : "Amount off"} htmlFor="ce-value" hint={freeShipping ? "Not needed for free shipping." : null}>
                  <Input id="ce-value" type="number" min="0" step="0.01" value={freeShipping ? "" : draft.value} disabled={!canEdit || freeShipping} onChange={(e) => set("value")(e.target.value)} />
                </Field>
                <Field label="Minimum subtotal" htmlFor="ce-min" hint="Checked by your store at checkout. Empty = no minimum.">
                  <Input id="ce-min" type="number" min="0" step="0.01" value={draft.minSubtotal} disabled={!canEdit} onChange={(e) => set("minSubtotal")(e.target.value)} placeholder="None" />
                </Field>
                <Field label="Store" hint={record.storeSync ? "Take it out of the store to pick another one." : null}>
                  <Select value={draft.storeId} onValueChange={set("storeId")} disabled={!canEdit || Boolean(record.storeSync)}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_STORES}>All stores</SelectItem>
                      {stores.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            </SectionCard>
          ) : null}

          {active === "limits" ? (
            <SectionCard bare title="Caps & schedule" description="How often it can be used, when it runs and whether it's live.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Usage limit" htmlFor="ce-limit" hint="Total redemptions across all shoppers. Empty = unlimited.">
                  <Input id="ce-limit" type="number" min="0" value={draft.usageLimit} disabled={!canEdit} onChange={(e) => set("usageLimit")(e.target.value)} placeholder="Unlimited" />
                </Field>
                <Field label="Per shopper" htmlFor="ce-per" hint="Checked by your store at checkout. Empty = unlimited.">
                  <Input id="ce-per" type="number" min="0" value={draft.perCustomerLimit} disabled={!canEdit} onChange={(e) => set("perCustomerLimit")(e.target.value)} placeholder="Unlimited" />
                </Field>
                <Field label="Starts" htmlFor="ce-start" hint="Empty = live now.">
                  <Input id="ce-start" type="date" value={draft.startsAt} disabled={!canEdit} onChange={(e) => set("startsAt")(e.target.value)} />
                </Field>
                <Field label="Expires" htmlFor="ce-expiry" hint="Ends at the close of this day.">
                  <Input id="ce-expiry" type="date" value={draft.expiresAt} disabled={!canEdit} onChange={(e) => set("expiresAt")(e.target.value)} />
                </Field>
              </div>
              <SettingsList className="mt-5 border-t border-border pt-4">
                <SettingRow
                  title="Live"
                  description={inStore ? "Pausing stops messages from giving it out and pauses it in your store." : "Pausing stops messages from giving it out. Pause the code in your store too so checkout rejects it."}
                  checked={draft.status === "active"}
                  onCheckedChange={(on) => canEdit && set("status")(on ? "active" : "paused")}
                />
              </SettingsList>
            </SectionCard>
          ) : null}

          {active === "codes" ? (
            <CodesSection
              projectId={projectId}
              coupon={record}
              stats={codes}
              canEdit={canEdit}
              onEnable={() =>
                record.storeSync
                  ? toast.error("Take the coupon out of the store first, then turn on single-use codes.")
                  : onSave(record.id, { uniqueCodes: true }, "Single-use codes turned on.")
              }
              onGenerated={async () => {
                await onRefresh(record.id);
                if (record.storeSync) onPush(record, record.storeSync.storeId);
              }}
            />
          ) : null}

          {active === "store" ? (
            <CouponStoreSection projectId={projectId} coupon={record} stores={stores} codes={codes} canEdit={canEdit} onPush={push} onUnlinked={() => onRefresh(record.id)} />
          ) : null}

          {active === "performance" ? <PerformanceSection coupon={record} orders={orders} redeemed={redeemed} onOpenOrder={onOpenOrder} /> : null}
        </>
      )}
    </EditorShell>
  );
}

export function CouponsScreen() {
  const { projectId } = useProject();
  const canEdit = useCan("campaign.commerce.edit");
  const { count, countStat, couponValue, currency, formatDate, moneyStat, otherTotals, timezone } = useCommerceFormat();
  const [coupons, setCoupons] = useState([]);
  const [orders, setOrders] = useState([]);
  const [redeemed, setRedeemed] = useState([]);
  const [stores, setStores] = useState([]);
  const [codeCounts, setCodeCounts] = useState({});
  const [now, setNow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const { recordId, openRecord, closeRecord, openRecordInTab } = useWorkspaceUrl();

  // The coupon as the server has it, after its codes or its place in the store changed.
  const refreshCoupon = async (couponId) => {
    const [fresh, codes] = await Promise.all([getCoupon(projectId, couponId), countCouponCodes(projectId, couponId)]);
    if (codes) setCodeCounts((prev) => ({ ...prev, [couponId]: codes }));
    if (fresh) setCoupons((prev) => prev.map((c) => (c.id === couponId ? fresh : c)));
  };

  const pushToStore = async (coupon, storeId, { quiet = false } = {}) => {
    const res = await pushCouponToStore(projectId, coupon.id, { storeId });
    if (res.folded) return;
    await refreshCoupon(coupon.id);
    if (!res.ok) toast.error(quiet ? `Saved in Geiger, but the store wasn't updated: ${res.error}` : res.error);
    else if (!quiet) toast.success(coupon.uniqueCodes ? `${count(res.pushed)} codes are in ${res.storeSync.storeName}.` : `${coupon.code} works in ${res.storeSync.storeName}.`);
  };

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    Promise.all([listCoupons(projectId), listOrders(projectId, { withCoupon: true, limit: 50_000 }), listStores(projectId), listRedeemedCodes(projectId)]).then(async ([rows, orderRows, storeRows, usedCodes]) => {
      if (!alive) return;
      const list = rows ?? [];
      setCoupons(list);
      setOrders(orderRows ?? []);
      setRedeemed(usedCodes ?? []);
      setStores(storeRows ?? []);
      setNow(new Date());
      setLoading(false);
      const entries = await Promise.all(list.filter((c) => c.uniqueCodes).map(async (c) => [c.id, await countCouponCodes(projectId, c.id)]));
      if (alive) setCodeCounts(Object.fromEntries(entries.filter(([, v]) => v)));
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const existingCodes = useMemo(() => new Set(coupons.map((c) => c.code.toUpperCase())), [coupons]);
  const displayStatus = (c) => couponDisplayStatus(c, now || undefined);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return coupons.filter((c) => {
      if (statusFilter !== "all" && couponDisplayStatus(c, now || undefined) !== statusFilter) return false;
      if (kindFilter !== "all" && c.kind !== kindFilter) return false;
      if (q && !c.code.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [coupons, query, statusFilter, kindFilter, now]);

  const stats = useMemo(() => {
    const live = coupons.filter((c) => couponDisplayStatus(c, now || undefined) === "active").length;
    const redemptions = coupons.reduce((s, c) => s + c.usedCount, 0);
    const known = ordersUsing(orders, coupons, redeemed);
    const revenue = totalInPrimaryCurrency(known, netRevenue, { currency });
    const discount = totalInPrimaryCurrency(known, (o) => o.discount, { currency });
    return [
      { label: "Coupons", value: countStat(coupons.length), footer: `${count(live)} live now` },
      { label: "Redemptions", value: countStat(redemptions), footer: "From incoming orders" },
      { label: "Revenue with coupons", value: moneyStat(revenue.total, revenue.currency), footer: otherTotals(revenue) || `${count(known.length)} orders · net of refunds` },
      { label: "Discount given", value: moneyStat(discount.total, discount.currency), footer: otherTotals(discount) || undefined },
    ];
  }, [coupons, orders, redeemed, now, currency, count, countStat, moneyStat, otherTotals]);

  const pager = usePagination(filtered, { resetKey: `${query}|${statusFilter}|${kindFilter}` });

  const handleCreate = async (input, pushTo = null) => {
    const id = crypto.randomUUID();
    const user = await getUser();
    setCoupons((p) => [{ id, projectId, usedCount: 0, storeId: null, minSubtotal: 0, ...input }, ...p]);
    const created = await createCoupon(projectId, { ...input, id, createdBy: user?.id ?? null });
    if (!created) {
      setCoupons((p) => p.filter((c) => c.id !== id));
      toast.error(`Couldn't create ${input.code}. The code may already exist.`);
      return null;
    }
    setCoupons((p) => p.map((c) => (c.id === id ? created : c)));
    openRecord(id);
    if (pushTo) pushToStore(created, pushTo);
    else toast.success(`${created.code} created in Geiger.`);
    return created;
  };

  const handleSave = async (id, patch, message = "Coupon saved.") => {
    const before = coupons.find((c) => c.id === id);
    setCoupons((p) => p.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const saved = await updateCoupon(id, patch);
    if (!saved) {
      setCoupons((p) => p.map((c) => (c.id === id ? before : c)));
      toast.error("Couldn't save the coupon.");
      return null;
    }
    setCoupons((p) => p.map((c) => (c.id === id ? saved : c)));
    toast.success(message);
    if (saved.storeSync) pushToStore(saved, saved.storeSync.storeId, { quiet: true });
    return saved;
  };

  const handleDuplicate = async (c) => {
    let code = `${c.code}-COPY`;
    for (let i = 2; existingCodes.has(code); i += 1) code = `${c.code}-COPY${i}`;
    const input = {
      code,
      kind: c.kind,
      value: c.value,
      minSubtotal: c.minSubtotal,
      usageLimit: c.usageLimit,
      perCustomerLimit: c.perCustomerLimit,
      startsAt: c.startsAt,
      expiresAt: c.expiresAt,
      storeId: c.storeId,
      uniqueCodes: c.uniqueCodes,
      status: "paused",
    };
    const id = crypto.randomUUID();
    setCoupons((p) => [{ id, projectId, usedCount: 0, ...input }, ...p]);
    const created = await createCoupon(projectId, { ...input, id });
    if (!created) {
      setCoupons((p) => p.filter((x) => x.id !== id));
      toast.error("Couldn't duplicate the coupon.");
      return;
    }
    setCoupons((p) => p.map((x) => (x.id === id ? created : x)));
    toast.success(`Duplicated as ${code} (paused).`);
  };

  const copyCode = async (code) => {
    if (await copyText(code)) toast.success(`Copied ${code}.`);
    else toast.error("Couldn't copy the code.");
  };

  const handleDelete = async (c) => {
    if (c.storeSync) {
      setDeleting(true);
      const res = await removeCouponFromStore(projectId, c);
      setDeleting(false);
      if (!res.ok) return toast.error(`Nothing was deleted. ${res.error}`);
      if (res.warning) toast.warning(res.warning);
    }
    setDeleteTarget(null);
    setCoupons((p) => p.filter((x) => x.id !== c.id));
    if (String(c.id) === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    if (await softDeleteCoupon(c.id)) {
      toast.success(`Deleted ${c.code}.`);
    } else {
      setCoupons((p) => [c, ...p]);
      toast.error(`Couldn't delete ${c.code}.`);
    }
    return undefined;
  };

  const deleteDialog = (
    <ConfirmDialog
      open={!!deleteTarget}
      onOpenChange={(o) => !o && setDeleteTarget(null)}
      title="Delete coupon"
      description={
        <>
          Delete <span className="font-mono font-medium text-foreground">{deleteTarget?.code}</span>? Geiger stops counting its redemptions and messages can&apos;t give it out any more.{" "}
          {deleteTarget?.storeSync ? `It is also taken out of ${deleteTarget.storeSync.storeName}.` : "If you made the same code in your store, delete it there too."}
        </>
      }
      confirmLabel="Delete"
      icon={Trash2}
      pending={deleting}
      onConfirm={() => handleDelete(deleteTarget)}
    />
  );

  const open = coupons.find((c) => String(c.id) === recordId);
  if (open) {
    return (
      <>
        <CouponEditor
          // Dates are drafted in the workspace's zone, so start over when the settings arrive.
          key={`${open.id}:${timezone}`}
          projectId={projectId}
          record={open}
          now={now || undefined}
          stores={stores}
          orders={orders}
          redeemed={redeemed}
          codes={codeCounts[open.id] || null}
          existingCodes={existingCodes}
          canEdit={canEdit}
          onBack={closeRecord}
          onSave={handleSave}
          onPush={pushToStore}
          onRefresh={refreshCoupon}
          onDelete={setDeleteTarget}
          onOpenOrder={(id) => openRecordInTab(id, "Orders")}
        />
        {deleteDialog}
      </>
    );
  }

  const filtersActive = query || statusFilter !== "all" || kindFilter !== "all";

  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setKindFilter("all");
  };

  const columns = [
    {
      key: "code",
      header: "Code",
      render: (c) => (
        <div className="flex min-w-0 flex-col">
          <span className="font-mono font-medium uppercase text-foreground">{c.uniqueCodes ? `${c.code}-…` : c.code}</span>
          {c.uniqueCodes ? (
            <span className="text-xs text-text-secondary">
              {codeCounts[c.id] ? `${count(codeCounts[c.id].total)} single-use codes` : "Single-use codes"}
            </span>
          ) : null}
        </div>
      ),
    },
    { key: "type", header: "Type", render: (c) => <Badge variant={COUPON_KIND_MAP[c.kind]?.variant}>{COUPON_KIND_MAP[c.kind]?.label}</Badge> },
    { key: "value", header: "Value", className: "whitespace-nowrap tabular-nums text-muted-foreground", render: (c) => couponValue(c, stores.find((s) => s.id === c.storeId)?.currency) },
    {
      key: "store",
      header: "Works in",
      className: "whitespace-nowrap",
      render: (c) => (c.storeSync?.status === "live" ? <span className="text-muted-foreground">{c.storeSync.storeName}</span> : <span className="text-xs text-text-tertiary">Only in Geiger</span>),
    },
    {
      key: "usage",
      header: "Usage",
      render: (c) => {
        if (c.usageLimit == null) return <span className="text-xs tabular-nums text-muted-foreground">{count(c.usedCount)} used · no limit</span>;
        const pct = c.usageLimit > 0 ? Math.min(100, Math.round((c.usedCount / c.usageLimit) * 100)) : 100;
        return (
          <div className="w-[120px] space-y-1.5">
            <p className="text-xs tabular-nums text-muted-foreground">{count(c.usedCount)} / {count(c.usageLimit)}</p>
            <Progress value={pct} className="h-1.5 bg-surface-hover" />
          </div>
        );
      },
    },
    { key: "expires", header: "Expires", className: "whitespace-nowrap text-muted-foreground", render: (c) => (c.expiresAt ? formatDate(c.expiresAt) : "Never") },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (c) => <StatusPill status={displayStatus(c)} map={COUPON_STATUS_MAP} /> },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (c) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ActionMenu
            label={`Actions for ${c.code}`}
            items={[
              { label: canEdit ? "Edit coupon" : "View coupon", icon: Pencil, onSelect: () => openRecord(String(c.id)) },
              !c.uniqueCodes && { label: "Copy code", icon: Copy, onSelect: () => copyCode(c.code) },
              canEdit && { label: "Duplicate", icon: CopyPlus, onSelect: () => handleDuplicate(c) },
              canEdit &&
                (c.status === "active"
                  ? { label: "Pause", icon: Pause, onSelect: () => handleSave(c.id, { status: "paused" }, `${c.code} paused.`) }
                  : { label: "Resume", icon: Play, onSelect: () => handleSave(c.id, { status: "active" }, `${c.code} is live again.`) }),
              canEdit && { separator: true },
              canEdit && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(c) },
            ]}
          />
        </div>
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Coupons"
        description="Discount codes for your campaigns, with redemptions counted from real orders."
        actions={
          canEdit ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Create coupon
            </Button>
          ) : null
        }
      />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={STATUS_FILTER_OPTIONS} height="h-9" />
          <FilterDropdown value={kindFilter} onValueChange={setKindFilter} options={KIND_FILTER_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search codes…" />
      </Toolbar>

      {loading ? (
        <LoadingArea size={48} label="Loading coupons" panel />
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(c) => c.id}
            onRowClick={(c) => openRecord(String(c.id))}
            empty={
              <ListEmpty
                icon={TicketPercent}
                title={filtersActive ? "No matches" : "No coupons yet"}
                description={filtersActive ? "Try a different search or filter." : "Create a shared code, or a batch of single-use codes, to reward shoppers in your campaigns."}
                action={
                  filtersActive ? (
                    <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button>
                  ) : canEdit ? (
                    <Button onClick={() => setCreateOpen(true)}>
                      <Plus className="h-4 w-4" /> Create coupon
                    </Button>
                  ) : null
                }
              />
            }
          />
          <ListPagination {...pager} itemLabel="coupons" />
        </div>
      )}

      <CreateCouponDialog open={createOpen} onOpenChange={setCreateOpen} existingCodes={existingCodes} stores={stores} onCreate={handleCreate} />
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default CouponsScreen;
