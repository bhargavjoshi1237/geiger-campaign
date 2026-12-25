"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Blocks } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { OUTLINE_BUTTON } from "@/components/internal/screens/data/shared/format";
import { useDataFormat } from "@/components/internal/screens/data/shared/use_data_format";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { apiPost } from "@/lib/api/client";
import { APP_CATALOG, APP_CATEGORIES, endpointsForApp } from "@/lib/integrations/catalog";
import { listIntegrations, normalizeIntegration, updateIntegrationConfig } from "@/lib/supabase/integrations";
import { listStores } from "@/lib/supabase/stores";
import { listWebhookEndpoints } from "@/lib/supabase/webhook_endpoints";
import { AppTile } from "./shared/app_tile";
import { SlackEditor } from "./shared/slack_editor";
import { WebhookAppGuide } from "./shared/webhook_app_guide";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  LoadingArea,
  ScreenHeader,
  SearchInput,
  StatsBar,
  StatusPill,
  Toolbar,
} from "@geiger/ui";

const MANAGE = "campaign.integration.manage";

const STATUS_MAP = {
  connected: { label: "Connected", variant: "success" },
  in_use: { label: "In use", variant: "success" },
  error: { label: "Not working", variant: "danger" },
  disconnected: { label: "Not connected", variant: "neutral" },
  not_used: { label: "Not used yet", variant: "neutral" },
};

const AVAILABLE = APP_CATALOG.filter((a) => a.kind !== "unavailable");
const UNAVAILABLE = APP_CATALOG.filter((a) => a.kind === "unavailable");
const CATEGORY_OPTIONS = [{ value: "all", label: "All categories" }, ...APP_CATEGORIES.map((c) => ({ value: c, label: c }))];

export function AppsScreen() {
  const { projectId } = useProject();
  const { count: formatNumber } = useDataFormat();
  const { can } = useRbac();
  const canEdit = can(MANAGE);
  const { recordId, openRecord, openRecordInTab, closeRecord, setTab } = useWorkspaceUrl();
  const [integrations, setIntegrations] = useState([]);
  const [endpoints, setEndpoints] = useState([]);
  const [stores, setStores] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [disconnectTarget, setDisconnectTarget] = useState(null);

  useEffect(() => {
    let alive = true;
    Promise.all([listIntegrations(projectId), listWebhookEndpoints(projectId), listStores(projectId)]).then(([apps, hooks, shops]) => {
      if (!alive) return;
      if (apps === null) toast.error("Couldn't load your connected apps.");
      setIntegrations(apps ?? []);
      setEndpoints(hooks ?? []);
      setStores(shops ?? []);
      setLoadedFor(projectId);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  // Each available app with its real state: a saved connection, webhooks pointing at it, or connected stores.
  const apps = useMemo(() => {
    const plural = (n, one) => `${formatNumber(n)} ${one}${n === 1 ? "" : "s"}`;
    return AVAILABLE.map((app) => {
      if (app.kind === "native") {
        const integration = integrations.find((i) => i.provider === app.key) || null;
        return { ...app, integration, status: integration?.status || "disconnected", detail: integration?.status === "connected" ? integration.config.channel || "One channel" : "" };
      }
      if (app.kind === "webhook") {
        const used = endpointsForApp(app, endpoints);
        return { ...app, endpoints: used, status: used.length ? "in_use" : "not_used", detail: used.length ? plural(used.length, "webhook") : "" };
      }
      const shops = stores.filter((s) => s.platform === app.key);
      return { ...app, status: shops.length ? "in_use" : "not_used", detail: shops.length ? plural(shops.length, "store") : "" };
    });
  }, [integrations, endpoints, stores, formatNumber]);

  const matches = (app) => {
    const q = query.trim().toLowerCase();
    return (category === "all" || app.category === category) && (!q || `${app.name} ${app.description}`.toLowerCase().includes(q));
  };
  const shown = apps.filter(matches);
  const shownUnavailable = UNAVAILABLE.filter(matches);

  const stats = [
    { label: "Available", value: formatNumber(apps.length) },
    { label: "In use", value: formatNumber(apps.filter((a) => a.status === "connected" || a.status === "in_use").length) },
    { label: "Not working", value: formatNumber(apps.filter((a) => a.status === "error").length) },
  ];

  const keepIntegration = (row) => {
    const next = normalizeIntegration(row);
    setIntegrations((p) => [next, ...p.filter((i) => i.id !== next.id)]);
    setReloadKey((n) => n + 1);
    return next;
  };

  const callApp = async (app, action, body = {}) => {
    setBusy(true);
    const res = await apiPost(`/api/projects/${projectId}/integrations/apps/${app.key}/${action}`, body);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error || "That didn't work. Try again.");
      return null;
    }
    return res.data.integration ? keepIntegration(res.data.integration) : {};
  };

  const reportTest = (integration, message) => {
    if (integration.status === "connected") toast.success(message);
    else toast.error(`Slack didn't accept the test message: ${integration.lastError || "unknown reason"}.`);
  };

  const handleConnect = async (app, input) => {
    const integration = await callApp(app, "connect", input);
    if (!integration) return false;
    reportTest(integration, "Connected. A test message is in your channel.");
    return integration.status === "connected";
  };

  const handleTest = async (app) => {
    const integration = await callApp(app, "test");
    if (integration) reportTest(integration, "A test message is in your channel.");
  };

  const handleDisconnect = async (app) => {
    setDisconnectTarget(null);
    if (await callApp(app, "disconnect")) toast.success(`Disconnected ${app.name}.`);
  };

  const handleSaveConfig = async (integration, patch) => {
    setBusy(true);
    const saved = await updateIntegrationConfig(integration.id, patch);
    setBusy(false);
    if (!saved) {
      toast.error("Couldn't save.");
      return null;
    }
    setIntegrations((p) => p.map((i) => (i.id === saved.id ? saved : i)));
    toast.success("Saved.");
    return saved;
  };

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading apps" />
      </MainScreenWrapper>
    );
  }

  const open = apps.find((a) => a.key === recordId);
  if (open?.kind === "native") {
    return (
      <>
        <SlackEditor
          key={`${open.key}-${open.status}`}
          app={open}
          integration={open.integration}
          statusMap={STATUS_MAP}
          projectId={projectId}
          canEdit={canEdit}
          busy={busy}
          reloadKey={reloadKey}
          onBack={closeRecord}
          onConnect={(input) => handleConnect(open, input)}
          onDisconnect={setDisconnectTarget}
          onTest={handleTest}
          onSaveConfig={handleSaveConfig}
        />
        <Dialog open={!!disconnectTarget} onOpenChange={(o) => !o && setDisconnectTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Disconnect {disconnectTarget?.name}</DialogTitle>
              <DialogDescription>Messages stop right away and the webhook URL is deleted. You need to paste it again to reconnect.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDisconnectTarget(null)}>Cancel</Button>
              <Button className="bg-red-500/90 text-white hover:bg-red-500" onClick={() => handleDisconnect(disconnectTarget)}>Disconnect</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  if (open?.kind === "webhook") {
    return (
      <WebhookAppGuide
        app={open}
        status={open.status}
        statusMap={STATUS_MAP}
        endpoints={open.endpoints}
        onBack={closeRecord}
        onOpenTab={setTab}
        onOpenEndpoint={(id) => openRecordInTab(id, "Webhooks")}
      />
    );
  }

  const openApp = (app) => (app.kind === "commerce" ? setTab(app.tab) : openRecord(app.key));
  const actionLabel = (app) => (app.kind === "commerce" ? "Open Stores" : app.kind === "webhook" ? "How to set up" : app.status === "disconnected" ? "Connect" : "Manage");

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Apps" description="Use Geiger together with the tools you already have." />

      <StatsBar stats={stats} columns={3} />

      <Toolbar>
        <FilterDropdown value={category} onValueChange={setCategory} options={CATEGORY_OPTIONS} height="h-9" />
        <SearchInput value={query} onChange={setQuery} placeholder="Search apps…" />
      </Toolbar>

      {shown.length ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((app) => (
            <div key={app.key} className="flex flex-col rounded-xl border border-border bg-surface-subtle p-5">
              <div className="flex items-start gap-3">
                <AppTile app={app} className="h-11 w-11 text-base" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <h3 className="truncate font-medium text-foreground">{app.name}</h3>
                  <Badge variant="neutral" className="mt-1 w-fit">{app.category}</Badge>
                </div>
              </div>
              <p className="mt-3 flex-1 text-sm text-muted-foreground">{app.description}</p>
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-surface-active pt-4">
                <div className="flex min-w-0 items-center gap-2">
                  <StatusPill status={app.status} map={STATUS_MAP} />
                  {app.detail ? <span className="truncate text-xs text-text-secondary">{app.detail}</span> : null}
                </div>
                <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={() => openApp(app)} aria-label={`${actionLabel(app)}: ${app.name}`}>
                  {actionLabel(app)}
                  {app.kind === "commerce" ? <ArrowRight className="h-3.5 w-3.5" /> : null}
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {shownUnavailable.length ? (
        <div className="space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Not available yet</h2>
            <p className="text-xs text-text-secondary">These can&apos;t be connected. What you can do until then is next to each.</p>
          </div>
          <div className="divide-y divide-border rounded-xl border border-border bg-surface-subtle">
            {shownUnavailable.map((app) => (
              <div key={app.key} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div className="min-w-0 sm:w-56 sm:shrink-0">
                  <p className="text-sm font-medium text-muted-foreground">{app.name}</p>
                  <p className="text-xs text-text-tertiary">{app.description}</p>
                </div>
                <p className="min-w-0 flex-1 text-sm text-text-secondary">{app.workaround}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {!shown.length && !shownUnavailable.length ? (
        <EmptyState
          icon={Blocks}
          title="No matches"
          description="Try a different search or filter."
          className="rounded-xl border border-border bg-surface-subtle"
          action={
            <Button
              variant="outline"
              className={OUTLINE_BUTTON}
              onClick={() => {
                setQuery("");
                setCategory("all");
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : null}
    </MainScreenWrapper>
  );
}

export default AppsScreen;
