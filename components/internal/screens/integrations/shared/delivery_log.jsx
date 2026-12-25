"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Eye, RefreshCw, RotateCcw, Send } from "lucide-react";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { CodeBlock } from "@/components/internal/screens/data/shared/code_block";
import { OUTLINE_BUTTON } from "@/components/internal/screens/data/shared/format";
import { useDataFormat } from "@/components/internal/screens/data/shared/use_data_format";
import { apiPost } from "@/lib/api/client";
import { listWebhookDeliveries, normalizeWebhookDelivery } from "@/lib/supabase/webhook_deliveries";
import {
  ActionMenu,
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  LoadingArea,
  StatusPill,
} from "@geiger/ui";

const DELIVERY_STATUS_MAP = {
  queued: { label: "Waiting", variant: "neutral" },
  retrying: { label: "Retrying", variant: "warning" },
  delivered: { label: "Delivered", variant: "success" },
  failed: { label: "Failed", variant: "danger" },
};

const STATUS_OPTIONS = [{ value: "all", label: "All statuses" }, ...Object.entries(DELIVERY_STATUS_MAP).map(([value, m]) => ({ value, label: m.label }))];

const LIMIT = 200;

const deliveryState = (d) => (d.status === "queued" && d.attempts > 0 ? "retrying" : d.status);

const responseText = (d) => (d.responseStatus ? `${d.responseStatus}${d.responseMs != null ? ` · ${d.responseMs} ms` : ""}` : d.lastError || "—");

// Toast for the outcome of an attempt made right now (test, retry, replay).
export function toastDelivery(delivery, { sent = "Delivered." } = {}) {
  if (delivery?.status === "delivered") toast.success(sent);
  else toast.error(`Not delivered: ${delivery?.lastError || "the attempt didn't finish"}`);
}

function DetailRow({ label, children }) {
  return (
    <div className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <span className="text-xs text-text-secondary">{label}</span>
      <span className="min-w-0 break-all text-sm text-foreground sm:text-right">{children}</span>
    </div>
  );
}

function DeliveryDialog({ delivery, onClose }) {
  const { formatDateTime } = useDataFormat();
  return (
    <Dialog open={!!delivery} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-base">{delivery?.event}</DialogTitle>
          <DialogDescription>
            {delivery?.isTest ? "A test event with sample data." : "What was sent, and what came back."}
          </DialogDescription>
        </DialogHeader>
        {delivery ? (
          <div className="min-w-0 space-y-4">
            <div className="divide-y divide-border rounded-lg border border-border">
              <DetailRow label="Status">
                <StatusPill status={deliveryState(delivery)} map={DELIVERY_STATUS_MAP} />
              </DetailRow>
              <DetailRow label="Created">{formatDateTime(delivery.createdAt)}</DetailRow>
              <DetailRow label="Attempts">{delivery.attempts}</DetailRow>
              {delivery.status === "queued" && delivery.nextAttemptAt ? <DetailRow label="Next attempt">{`After ${formatDateTime(delivery.nextAttemptAt)}`}</DetailRow> : null}
              {delivery.requestUrl ? <DetailRow label="Sent to">{delivery.requestUrl}</DetailRow> : null}
              <DetailRow label="Response">{responseText(delivery)}</DetailRow>
              {delivery.lastError && delivery.responseStatus ? <DetailRow label="Error">{delivery.lastError}</DetailRow> : null}
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-text-secondary">Event data</p>
              <CodeBlock code={JSON.stringify(delivery.payload, null, 2)} label="Copy event data" maxHeight="max-h-72" />
            </div>
            {delivery.responseBody ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-text-secondary">Response body</p>
                <CodeBlock code={delivery.responseBody} label="Copy response" maxHeight="max-h-48" />
              </div>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The latest deliveries of one endpoint or app, with retry and send-again. `reloadKey` refetches after a test.
export function DeliveryLog({ projectId, endpointId, integrationId, canEdit, reloadKey = 0, onAttempt }) {
  const { relativeTime } = useDataFormat();
  const target = endpointId || integrationId;
  const [rows, setRows] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState("all");
  const [viewing, setViewing] = useState(null);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let alive = true;
    listWebhookDeliveries(projectId, { endpointId, integrationId, limit: LIMIT }).then((data) => {
      if (!alive) return;
      setFailed(data === null);
      if (data) setRows(data);
      setLoadedFor(target);
      setRefreshing(false);
    });
    return () => {
      alive = false;
    };
  }, [projectId, endpointId, integrationId, target, reloadKey, refresh]);

  const filtered = useMemo(() => (status === "all" ? rows : rows.filter((d) => deliveryState(d) === status)), [rows, status]);
  const pager = usePagination(filtered, { resetKey: `${target}|${status}` });

  const reload = () => {
    setRefreshing(true);
    setRefresh((n) => n + 1);
  };

  const attempt = async (delivery, action) => {
    setBusyId(delivery.id);
    const res = await apiPost(`/api/projects/${projectId}/integrations/webhooks/deliveries/${delivery.id}/${action}`, {});
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "Couldn't send it.");
      return;
    }
    const next = normalizeWebhookDelivery(res.data.delivery);
    setRows((p) => (action === "retry" ? p.map((d) => (d.id === next.id ? next : d)) : [next, ...p]));
    toastDelivery(next);
    onAttempt?.();
  };

  if (loadedFor !== target) return <LoadingArea size={40} panel label="Loading deliveries" />;

  const columns = [
    {
      key: "event",
      header: "Event",
      render: (d) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm text-foreground">{d.event}</span>
          {d.isTest ? <Badge variant="neutral">Test</Badge> : null}
          {d.replayOf ? <Badge variant="neutral">Sent again</Badge> : null}
        </div>
      ),
    },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (d) => <StatusPill status={deliveryState(d)} map={DELIVERY_STATUS_MAP} /> },
    { key: "response", header: "Response", className: "max-w-[220px] truncate text-muted-foreground", render: responseText },
    { key: "attempts", header: "Attempts", className: "text-muted-foreground", render: (d) => d.attempts },
    { key: "when", header: "When", className: "whitespace-nowrap text-muted-foreground", render: (d) => relativeTime(d.createdAt) },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (d) => (
        <ActionMenu
          label={`Actions for ${d.event}`}
          items={[
            { label: "View details", icon: Eye, onSelect: () => setViewing(d) },
            canEdit && d.status !== "delivered" && { label: "Retry now", icon: RefreshCw, spin: busyId === d.id, onSelect: () => attempt(d, "retry") },
            canEdit && { label: "Send again", icon: RotateCcw, onSelect: () => attempt(d, "replay") },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <FilterDropdown value={status} onValueChange={setStatus} options={STATUS_OPTIONS} height="h-9" />
        <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={reload} disabled={refreshing}>
          <RefreshCw className={refreshing ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} /> Refresh
        </Button>
      </div>
      <DataTable
        columns={columns}
        data={pager.pageItems}
        getRowKey={(d) => d.id}
        onRowClick={setViewing}
        empty={
          <div className="rounded-xl border border-border bg-surface-subtle">
            <EmptyState
              icon={Send}
              title={failed ? "Couldn't load the log" : status !== "all" ? "No matches" : "Nothing sent yet"}
              description={failed ? "Try again in a moment." : status !== "all" ? "No recent delivery has that status." : "Send a test, or wait for the first event."}
            />
          </div>
        }
      />
      <ListPagination {...pager} itemLabel="deliveries" />
      {rows.length >= LIMIT ? <p className="text-xs text-text-tertiary">Showing the latest {LIMIT}.</p> : null}
      <DeliveryDialog delivery={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

export default DeliveryLog;
