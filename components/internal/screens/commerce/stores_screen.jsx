"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  FileText,
  History,
  Loader2,
  Pencil,
  Plus,
  ShoppingCart,
  Store,
  Unplug,
  Webhook,
} from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useProject } from "@/context/project-context";
import { useCan } from "@/context/rbac-context";
import { apiDelete, apiGet } from "@/lib/api/client";
import { getUser } from "@/lib/supabase/user";
import { DEFAULT_STORE_SETTINGS, createStore, getStore, listStores, softDeleteStore, updateStore } from "@/lib/supabase/stores";
import { countProducts } from "@/lib/supabase/products";
import { countOrders } from "@/lib/supabase/orders";
import { countCarts } from "@/lib/supabase/carts";
import { countTrackedEvents } from "@/lib/supabase/tracked_events";
import { PLATFORM_KEYS, platformInfo } from "@/lib/commerce/platforms";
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
  ABANDON_AFTER_OPTIONS,
  CURRENCIES,
  DANGER_ICON_BUTTON,
  OUTLINE_BUTTON,
  PLATFORM_MAP,
  STORE_STATUS_MAP,
  daysAgoIso,
  toFilterOptions,
} from "./constants";
import { ConfirmDialog, CopyField, ListEmpty, ReadOnly } from "./commerce_ui";
import { ApiConnectForm } from "./stores/connect_form";
import { ApiStatus, ConnectionSection, SecretSetup, TopicList } from "./stores/connection_section";
import { StoreImport } from "./stores/store_import";
import { useCommerceFormat } from "./use_commerce_format";

const PLATFORM_FILTER_OPTIONS = toFilterOptions(PLATFORM_MAP, "All platforms");
const STATUS_FILTER_OPTIONS = toFilterOptions(STORE_STATUS_MAP, "All statuses");

const STORE_NAV = [
  { key: "details", label: "Details", icon: FileText, desc: "Store name, storefront domain and currency." },
  { key: "connection", label: "Connection", icon: Webhook, desc: "The store's API keys, its webhooks, and setup by hand." },
  { key: "history", label: "Import history", icon: History, desc: "Bring in the products, customers and orders the store already has." },
  { key: "sync", label: "Sync status", icon: Activity, desc: "What has arrived from this store, and when." },
  { key: "recovery", label: "Cart recovery", icon: ShoppingCart, desc: "When an idle cart counts as abandoned." },
];

const EVENT_LABELS = {
  product_viewed: "Product views",
  checkout_started: "Checkouts started",
  cart_abandoned: "Carts abandoned",
  cart_recovered: "Carts recovered",
  order_completed: "Orders completed",
  order_refunded: "Refunds",
  order_cancelled: "Cancellations",
};

const EMPTY_FORM = { name: "", platform: "shopify", domain: "", currency: "" };

// Name the store, then connect it: API keys first, with setup by hand as the way out.
function ConnectStoreDialog({ open, onOpenChange, projectId, onCreate, onDone, onStoreChanged }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [store, setStore] = useState(null);
  const [connection, setConnection] = useState(null);
  const [byHand, setByHand] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  // The workspace's own currency until another one is picked.
  const { currency: home } = useCommerceFormat();
  const currency = form.currency || home;

  const reset = () => {
    setForm(EMPTY_FORM);
    setStore(null);
    setConnection(null);
    setByHand(false);
  };

  const close = (next) => {
    if (next) return;
    const created = store;
    onOpenChange(false);
    reset();
    if (created) onDone(created);
  };

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error("Name the store first.");
      return;
    }
    setCreating(true);
    const created = await onCreate({ ...form, currency, name: form.name.trim(), domain: form.domain.trim() });
    if (!created) {
      setCreating(false);
      return;
    }
    const res = await apiGet(`/api/projects/${projectId}/commerce/stores/${created.id}/connection`);
    setCreating(false);
    setStore(created);
    if (res.ok) setConnection(res.data);
    else toast.error(res.error);
  };

  const info = platformInfo(store?.platform || form.platform);
  const withApi = connection?.apiSupported && !byHand;
  const intro = !store
    ? "Products, carts and orders arrive in Geiger as they happen."
    : connection?.api
      ? `${connection.api.webhooks.failed.length ? "The keys work, but not every webhook could be created, so new activity doesn't all arrive yet." : "New activity now arrives on its own."} You can also bring in what the store already has.`
      : withApi
        ? "Geiger creates the webhooks for you. It needs API keys you make in your store."
        : info.setup;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{store ? `Connect ${store.name}` : "Connect store"}</DialogTitle>
          <DialogDescription>{intro}</DialogDescription>
        </DialogHeader>

        {store && !connection ? (
          <p className="text-sm text-text-secondary">Couldn&apos;t load the connection. Open the store&apos;s Connection section to try again.</p>
        ) : store && connection.api ? (
          <div className="grid gap-6">
            <ApiStatus connection={connection} />
            <StoreImport projectId={projectId} store={store} connected allOrders={connection.api.allOrders} canEdit bare={false} />
          </div>
        ) : store && withApi ? (
          <div className="grid gap-4">
            <ApiConnectForm
              projectId={projectId}
              store={store}
              onConnected={(next) => {
                setConnection(next);
                onStoreChanged(store.id);
              }}
            />
            <div className="border-t border-border pt-3">
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setByHand(true)}>Can&apos;t make API keys? Set up by hand</Button>
            </div>
          </div>
        ) : store ? (
          <div className="grid gap-4">
            <Field label="Ingest URL">
              <CopyField value={connection.ingestUrl} label="Ingest URL" />
            </Field>
            <Field label={store.platform === "custom" ? "Event types" : "Webhook topics"}>
              <TopicList topics={info.topics} />
            </Field>
            <SecretSetup projectId={projectId} store={store} connection={connection} onConnection={setConnection} canEdit compact />
            {connection.apiSupported ? (
              <div className="border-t border-border pt-3">
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setByHand(false)}>Use API keys instead</Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-4">
            <Field label="Store name" htmlFor="store-name">
              <Input id="store-name" value={form.name} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. Atlas Coffee shop" autoFocus />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Platform">
                <Select value={form.platform} onValueChange={set("platform")}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PLATFORM_KEYS.map((p) => <SelectItem key={p} value={p}>{PLATFORM_MAP[p].label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Currency">
                <Select value={currency} onValueChange={set("currency")}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[...new Set([home, ...CURRENCIES])].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="Storefront domain" htmlFor="store-domain" hint="Used to build product links, e.g. shop.example.com.">
              <Input id="store-domain" value={form.domain} onChange={(e) => set("domain")(e.target.value)} placeholder="shop.example.com" />
            </Field>
          </div>
        )}

        <DialogFooter>
          {store ? (
            <Button onClick={() => close(false)}>Done</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
              <Button onClick={submit} disabled={!form.name.trim() || creating}>
                {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Continue
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Importing needs API keys; custom stores send their past as events instead.
function HistorySection({ projectId, store, canEdit }) {
  if (store.platform === "custom") {
    return (
      <SectionCard bare title="Past orders" description="A custom store has no API to read, so your backend sends its past.">
        <p className="text-sm text-text-secondary">
          Post your products and orders to the ingest URL with their real dates. Orders placed more than three days ago are stored without starting automations, and sending the same order twice adds no copy. See Connection for the format.
        </p>
      </SectionCard>
    );
  }
  const api = store.connection?.connectedAt ? store.connection : null;
  return <StoreImport projectId={projectId} store={store} connected={Boolean(api)} allOrders={api?.allOrders !== false} canEdit={canEdit} />;
}

function SyncSection({ projectId, store, draft, set, canEdit }) {
  const { count, formatDateTime, relativeTime } = useCommerceFormat();
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let alive = true;
    const names = Object.keys(EVENT_LABELS);
    const since7 = daysAgoIso(7);
    Promise.all([
      countProducts(projectId, { storeId: store.id }),
      countOrders(projectId, { storeId: store.id, since: daysAgoIso(30) }),
      countCarts(projectId, { storeId: store.id, status: "active" }),
      countCarts(projectId, { storeId: store.id, status: "abandoned" }),
      ...names.map((name) => countTrackedEvents(projectId, { name, source: "commerce", since: since7, storeId: store.id })),
    ]).then(([products, orders, active, abandoned, ...events]) => {
      if (!alive) return;
      setStats({
        products: products ?? 0,
        orders: orders ?? 0,
        active: active ?? 0,
        abandoned: abandoned ?? 0,
        byName: Object.fromEntries(names.map((name, i) => [name, events[i] ?? 0])),
      });
    });
    return () => {
      alive = false;
    };
  }, [projectId, store.id]);

  return (
    <div className="space-y-6">
      <SectionCard bare title="Sync health" description="Whether events are arriving, and the last problem if there was one.">
        <SettingsList>
          <SettingRow
            title="Status"
            description={store.lastEventType ? `Last event: ${store.lastEventType.replace(/_/g, " ")}` : "No events have arrived yet."}
            control={<StatusPill status={store.status} map={STORE_STATUS_MAP} />}
          />
          <SettingRow title="Last event received" description={formatDateTime(store.lastEventAt)} control={<ReadOnly>{relativeTime(store.lastEventAt)}</ReadOnly>} />
          {store.lastError ? (
            <SettingRow
              title="Last error"
              description={`${store.lastError} (${formatDateTime(store.lastErrorAt)})`}
              control={<Badge variant="danger">Error</Badge>}
            />
          ) : null}
        </SettingsList>
      </SectionCard>

      <SectionCard bare title="Received" description="Live counts from what this store has sent.">
        {stats ? (
          <SettingsList>
            <SettingRow title="Products" description="In the catalogue for product blocks and recommendations." control={<ReadOnly>{count(stats.products)}</ReadOnly>} />
            <SettingRow title="Orders (30 days)" description="Orders placed in the last 30 days." control={<ReadOnly>{count(stats.orders)}</ReadOnly>} />
            <SettingRow title="Open carts" description={`${count(stats.abandoned)} abandoned, ${count(stats.active)} in progress.`} control={<ReadOnly>{count(stats.active + stats.abandoned)}</ReadOnly>} />
            {Object.entries(EVENT_LABELS).map(([key, label]) => (
              <SettingRow key={key} title={label} description="Last 7 days" control={<ReadOnly>{count(stats.byName[key] || 0)}</ReadOnly>} />
            ))}
          </SettingsList>
        ) : (
          <LoadingArea size={36} label="Loading sync counts" className="py-8" />
        )}
      </SectionCard>

      <SectionCard bare title="What to sync" description="Turned-off data is acknowledged and dropped when it arrives.">
        <SettingsList>
          <SettingRow
            title="Products"
            description="Create and update catalogue products from product webhooks."
            checked={draft.settings.syncProducts}
            onCheckedChange={(v) => canEdit && set("settings")({ ...draft.settings, syncProducts: v })}
          />
          <SettingRow
            title="Orders"
            description="Record orders, attribute revenue and close carts."
            checked={draft.settings.syncOrders}
            onCheckedChange={(v) => canEdit && set("settings")({ ...draft.settings, syncOrders: v })}
          />
          <SettingRow
            title="Customers"
            description="Add new shoppers to your audience. Off: only shoppers already in Contacts are linked."
            checked={draft.settings.syncCustomers}
            onCheckedChange={(v) => canEdit && set("settings")({ ...draft.settings, syncCustomers: v })}
          />
        </SettingsList>
      </SectionCard>
    </div>
  );
}

// Editable slice of a store; compared against the row to derive dirty state.
const toDraft = (s) => ({
  name: s.name,
  domain: s.domain ?? "",
  currency: s.currency,
  abandonAfterMinutes: String(s.abandonAfterMinutes ?? 60),
  settings: { ...DEFAULT_STORE_SETTINGS, ...(s.settings || {}) },
});

function StoreEditor({ projectId, record, canEdit, onBack, onSave, onDelete, onOpenRecipes, onStoreChanged }) {
  const { relativeTime } = useCommerceFormat();
  const [draft, setDraft] = useState(() => toDraft(record));
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(record));
  const abandonOptions = ABANDON_AFTER_OPTIONS.some((o) => o.value === draft.abandonAfterMinutes)
    ? ABANDON_AFTER_OPTIONS
    : [...ABANDON_AFTER_OPTIONS, { value: draft.abandonAfterMinutes, label: `${draft.abandonAfterMinutes} minutes` }];

  const save = async () => {
    setSaving(true);
    const ok = await onSave(record.id, {
      ...draft,
      name: draft.name.trim() || "Untitled store",
      domain: draft.domain.trim(),
      abandonAfterMinutes: Number(draft.abandonAfterMinutes),
    });
    setSaving(false);
    if (ok) setDraft(toDraft(ok));
  };

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Back", onClick: onBack }}
      title={
        <InlineTitleInput
          value={draft.name}
          onChange={(e) => set("name")(e.target.value)}
          aria-label="Store name"
          placeholder="Untitled store"
          readOnly={!canEdit}
          className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
        />
      }
      status={record.status}
      statusMap={STORE_STATUS_MAP}
      badges={
        <>
          <Badge variant={PLATFORM_MAP[record.platform]?.variant}>{PLATFORM_MAP[record.platform]?.label}</Badge>
          <span className="text-xs text-text-tertiary">Last event {relativeTime(record.lastEventAt)}</span>
        </>
      }
      actions={
        canEdit ? (
          <>
            <Button variant="ghost" size="icon" aria-label="Disconnect store" className={DANGER_ICON_BUTTON} onClick={() => onDelete(record)}>
              <Unplug className="h-4 w-4" />
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || saving} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
            </Button>
          </>
        ) : null
      }
      nav={STORE_NAV}
      defaultSection="details"
    >
      {({ active }) => (
        <>
          {active === "details" ? (
            <SectionCard bare title="Store details" description="The store's name, domain and the currency used when a payload names none.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Store name" htmlFor="se-name">
                  <Input id="se-name" value={draft.name} disabled={!canEdit} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. Atlas Coffee shop" />
                </Field>
                <Field label="Storefront domain" htmlFor="se-domain" hint="Used to build product links.">
                  <Input id="se-domain" value={draft.domain} disabled={!canEdit} onChange={(e) => set("domain")(e.target.value)} placeholder="shop.example.com" />
                </Field>
                <Field label="Currency" hint="Applied when a payload doesn't name one.">
                  <Select value={draft.currency} onValueChange={set("currency")} disabled={!canEdit}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[...new Set([draft.currency, ...CURRENCIES])].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <SettingsList className="mt-5 border-t border-border pt-4">
                <SettingRow
                  title="Platform"
                  description="Decides how webhooks are verified and read. To switch platforms, connect the store again."
                  control={<Badge variant={PLATFORM_MAP[record.platform]?.variant}>{PLATFORM_MAP[record.platform]?.label}</Badge>}
                />
              </SettingsList>
            </SectionCard>
          ) : null}

          {active === "connection" ? <ConnectionSection projectId={projectId} store={record} canEdit={canEdit} onStoreChanged={onStoreChanged} /> : null}

          {active === "history" ? <HistorySection projectId={projectId} store={record} canEdit={canEdit} /> : null}

          {active === "sync" ? <SyncSection projectId={projectId} store={record} draft={draft} set={set} canEdit={canEdit} /> : null}

          {active === "recovery" ? (
            <SectionCard bare title="Idle threshold" description="How long a cart waits before it's abandoned, and the recipe that follows up.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Mark carts abandoned after" hint="Carts with items and no activity for this long.">
                  <Select value={draft.abandonAfterMinutes} onValueChange={set("abandonAfterMinutes")} disabled={!canEdit}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {abandonOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <SettingsList className="mt-5 border-t border-border pt-4">
                <SettingRow
                  title="Abandoned cart automation"
                  description="Each abandoned cart records a cart_abandoned event, which triggers the Abandoned cart recovery recipe."
                  control={
                    <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={onOpenRecipes}>
                      Open recipes
                    </Button>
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

export function StoresScreen() {
  const { projectId } = useProject();
  const { count, countStat, relativeTime } = useCommerceFormat();
  const canEdit = useCan("campaign.commerce.edit");
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState({});
  const [query, setQuery] = useState("");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [connectOpen, setConnectOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const { recordId, openRecord, closeRecord, setTab } = useWorkspaceUrl();

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    listStores(projectId).then(async (rows) => {
      if (!alive) return;
      const list = rows ?? [];
      setStores(list);
      setLoading(false);
      const since = daysAgoIso(30);
      const entries = await Promise.all(
        list.map(async (s) => {
          const [products, orders] = await Promise.all([
            countProducts(projectId, { storeId: s.id }),
            countOrders(projectId, { storeId: s.id, since }),
          ]);
          return [s.id, { products: products ?? 0, orders: orders ?? 0 }];
        }),
      );
      if (alive) setCounts(Object.fromEntries(entries));
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stores.filter((s) => {
      if (platformFilter !== "all" && s.platform !== platformFilter) return false;
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (q && !`${s.name} ${s.domain}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [stores, query, platformFilter, statusFilter]);

  const stats = useMemo(() => {
    const values = Object.values(counts);
    const products = values.reduce((sum, c) => sum + c.products, 0);
    const orders = values.reduce((sum, c) => sum + c.orders, 0);
    const attention = stores.filter((s) => s.status !== "connected").length;
    return [
      { label: "Stores", value: countStat(stores.length), footer: `${count(stores.filter((s) => s.status === "connected").length)} connected` },
      { label: "Products synced", value: countStat(products) },
      { label: "Orders (30d)", value: countStat(orders) },
      { label: "Needs attention", value: countStat(attention), footer: "Not connected yet, or with a problem" },
    ];
  }, [stores, counts, count, countStat]);

  const pager = usePagination(filtered, { resetKey: `${query}|${platformFilter}|${statusFilter}` });

  const handleCreate = async (form) => {
    const id = crypto.randomUUID();
    const user = await getUser();
    const optimistic = {
      id,
      projectId,
      ...form,
      status: "pending",
      abandonAfterMinutes: 60,
      settings: DEFAULT_STORE_SETTINGS,
      secretHint: "",
      lastEventAt: null,
      lastEventType: "",
      lastError: "",
    };
    setStores((p) => [optimistic, ...p]);
    const created = await createStore(projectId, { ...form, id, createdBy: user?.id ?? null });
    if (!created) {
      setStores((p) => p.filter((s) => s.id !== id));
      toast.error("Couldn't add the store.");
      return null;
    }
    setStores((p) => p.map((s) => (s.id === id ? created : s)));
    setCounts((c) => ({ ...c, [id]: { products: 0, orders: 0 } }));
    return created;
  };

  const handleSave = async (id, patch) => {
    const before = stores.find((s) => s.id === id);
    setStores((p) => p.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    const saved = await updateStore(id, patch);
    if (!saved) {
      setStores((p) => p.map((s) => (s.id === id ? before : s)));
      toast.error("Couldn't save the store.");
      return null;
    }
    setStores((p) => p.map((s) => (s.id === id ? saved : s)));
    toast.success("Store saved.");
    return saved;
  };

  // The server changed the row (keys, currency, status): read it again.
  const refreshStore = async (id) => {
    const fresh = await getStore(projectId, id);
    if (fresh) setStores((p) => p.map((s) => (s.id === id ? fresh : s)));
  };

  const handleDelete = async (s) => {
    setDeleteTarget(null);
    setStores((p) => p.filter((x) => x.id !== s.id));
    if (String(s.id) === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    // Takes Geiger's webhooks out of the store while the keys still exist.
    if (s.connection?.connectedAt) await apiDelete(`/api/projects/${projectId}/commerce/stores/${s.id}/connection`);
    if (await softDeleteStore(s.id)) {
      toast.success(`Disconnected ${s.name}.`);
    } else {
      setStores((p) => [s, ...p]);
      toast.error(`Couldn't disconnect ${s.name}.`);
    }
  };

  const deleteDialog = (
    <ConfirmDialog
      open={!!deleteTarget}
      onOpenChange={(o) => !o && setDeleteTarget(null)}
      title="Disconnect store"
      description={
        <>
          Disconnect <span className="font-medium text-foreground">{deleteTarget?.name}</span>? Its events are refused from now on and its API keys are forgotten. Products, orders and carts already received stay in Geiger.
        </>
      }
      confirmLabel="Disconnect"
      icon={Unplug}
      onConfirm={() => handleDelete(deleteTarget)}
    />
  );

  const open = stores.find((s) => String(s.id) === recordId);
  if (open) {
    return (
      <>
        <StoreEditor
          key={open.id}
          projectId={projectId}
          record={open}
          canEdit={canEdit}
          onBack={closeRecord}
          onSave={handleSave}
          onDelete={setDeleteTarget}
          onOpenRecipes={() => setTab("Recipes")}
          onStoreChanged={refreshStore}
        />
        {deleteDialog}
      </>
    );
  }

  const filtersActive = query || platformFilter !== "all" || statusFilter !== "all";

  const clearFilters = () => {
    setQuery("");
    setPlatformFilter("all");
    setStatusFilter("all");
  };

  const columns = [
    {
      key: "store",
      header: "Store",
      render: (s) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground"><Store className="h-4 w-4" /></span>
          <div className="flex min-w-0 flex-col">
            <span className="font-medium text-foreground">{s.name}</span>
            <span className="truncate text-xs text-text-secondary">{s.domain || "No domain set"}</span>
          </div>
        </div>
      ),
    },
    { key: "platform", header: "Platform", render: (s) => <Badge variant={PLATFORM_MAP[s.platform]?.variant}>{PLATFORM_MAP[s.platform]?.label}</Badge> },
    { key: "products", header: "Products", className: "tabular-nums text-muted-foreground", render: (s) => (counts[s.id] ? count(counts[s.id].products) : "—") },
    { key: "orders", header: "Orders (30d)", className: "tabular-nums text-muted-foreground", render: (s) => (counts[s.id] ? count(counts[s.id].orders) : "—") },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (s) => <StatusPill status={s.status} map={STORE_STATUS_MAP} /> },
    { key: "lastEvent", header: "Last event", className: "whitespace-nowrap text-muted-foreground", render: (s) => (s.lastEventAt ? relativeTime(s.lastEventAt) : "None yet") },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (s) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ActionMenu
            label={`Actions for ${s.name}`}
            items={[
              { label: canEdit ? "Edit store" : "View store", icon: Pencil, onSelect: () => openRecord(String(s.id)) },
              canEdit && { separator: true },
              canEdit && { label: "Disconnect", icon: Unplug, destructive: true, onSelect: () => setDeleteTarget(s) },
            ]}
          />
        </div>
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Stores"
        description="Connect storefronts so products, carts and orders stream into Geiger."
        actions={
          canEdit ? (
            <Button onClick={() => setConnectOpen(true)}>
              <Plus className="h-4 w-4" /> Connect store
            </Button>
          ) : null
        }
      />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={platformFilter} onValueChange={setPlatformFilter} options={PLATFORM_FILTER_OPTIONS} height="h-9" />
          <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={STATUS_FILTER_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search stores…" />
      </Toolbar>

      {loading ? (
        <LoadingArea size={48} label="Loading stores" panel />
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(s) => s.id}
            onRowClick={(s) => openRecord(String(s.id))}
            empty={
              <ListEmpty
                icon={Store}
                title={filtersActive ? "No matches" : "No stores yet"}
                description={filtersActive ? "Try a different search or filter." : "Connect a Shopify, WooCommerce or custom store to receive its products, carts and orders."}
                action={
                  filtersActive ? (
                    <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button>
                  ) : canEdit ? (
                    <Button onClick={() => setConnectOpen(true)}>
                      <Plus className="h-4 w-4" /> Connect store
                    </Button>
                  ) : null
                }
              />
            }
          />
          <ListPagination {...pager} itemLabel="stores" />
        </div>
      )}

      <ConnectStoreDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        projectId={projectId}
        onCreate={handleCreate}
        onDone={(s) => openRecord(String(s.id))}
        onStoreChanged={refreshStore}
      />
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default StoresScreen;
