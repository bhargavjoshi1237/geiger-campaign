"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, RotateCcw, Square } from "lucide-react";
import { Badge, Button, LoadingArea, Progress, SectionCard, cn } from "@geiger/ui";
import { importProgress } from "@/lib/commerce/import_plan";
import { OUTLINE_BUTTON } from "../constants";
import { useCommerceFormat } from "../use_commerce_format";
import { useStoreImport } from "./import_runner";

const STATUS = {
  running: { label: "Importing", variant: "info" },
  completed: { label: "Done", variant: "success" },
  failed: { label: "Stopped with a problem", variant: "danger" },
  cancelled: { label: "Stopped", variant: "neutral" },
};

function StageRow({ stage, count }) {
  const total = stage.total != null ? ` of ${count(Math.max(stage.total, stage.seen))}` : "";
  const detail =
    stage.state === "waiting"
      ? "Waiting"
      : [`${count(stage.added)} new`, `${count(Math.max(0, stage.seen - stage.added - stage.skipped))} already here`, stage.skipped ? `${count(stage.skipped)} skipped` : null].filter(Boolean).join(" · ");
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
      <span className="flex items-center gap-2 text-foreground">
        {stage.state === "done" ? <Check className="h-4 w-4 text-text-secondary" /> : stage.state === "active" ? <Loader2 className="h-4 w-4 animate-spin text-text-secondary" /> : <span className="h-4 w-4" />}
        {stage.label}
      </span>
      <span className="text-right">
        <span className="block tabular-nums text-foreground">{stage.state === "waiting" ? "" : `${count(stage.seen)}${total}`}</span>
        <span className="block text-xs text-text-tertiary">{detail}</span>
      </span>
    </li>
  );
}

// Import now, with what has been read so far. `connected` is whether the store has working API keys.
export function StoreImport({ projectId, store, connected, allOrders = true, canEdit, bare = true }) {
  const { count, formatDateTime } = useCommerceFormat();
  const { loaded, import: current, working, error, start, stop } = useStoreImport(projectId, store.id, { canRun: canEdit });
  const [starting, setStarting] = useState(false);
  const progress = importProgress(current, store.settings);
  const running = current?.status === "running";

  const begin = async () => {
    setStarting(true);
    const res = await start();
    setStarting(false);
    if (!res.ok) toast.error(res.error);
  };

  const halt = async () => {
    const res = await stop();
    if (res.ok) toast.success("Import stopped. What was imported stays.");
    else toast.error(res.error);
  };

  if (!loaded) return <LoadingArea size={36} label="Loading import" className="py-6" />;

  return (
    <SectionCard
      bare={bare}
      title="Import history"
      description="Brings in the products, customers and orders your store already has. Nothing is emailed and no automation starts. Importing again adds no copies."
      action={current ? <Badge variant={STATUS[current.status]?.variant}>{STATUS[current.status]?.label}</Badge> : null}
    >
      <div className="space-y-4">
        {current ? (
          <>
            <Progress value={progress.percent} className="h-1.5 bg-surface-hover" aria-label="Import progress" />
            <ul className="divide-y divide-border">
              {progress.stages.map((stage) => <StageRow key={stage.key} stage={running ? stage : { ...stage, state: stage.state === "active" ? "waiting" : stage.state }} count={count} />)}
            </ul>
          </>
        ) : null}
        {current?.status === "failed" || (running && (current.error || error)) ? (
          <p className={cn("text-xs", current.status === "failed" ? "text-red-600 dark:text-red-400" : "text-text-secondary")}>
            {current.status === "failed" ? current.error : `${current.error || error} Trying again.`}
          </p>
        ) : null}
        {current?.limited ? <p className="text-xs text-text-secondary">Shopify held back some customer details. Allow the app to read protected customer data, then import again.</p> : null}
        {!allOrders ? <p className="text-xs text-text-secondary">Shopify only shares orders from the last 60 days with this app.</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {running ? (
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!canEdit} onClick={halt}>
              <Square className="h-4 w-4" /> Stop
            </Button>
          ) : (
            <Button disabled={!canEdit || !connected || starting} onClick={begin}>
              {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : current ? <RotateCcw className="h-4 w-4" /> : null}
              {current?.status === "failed" ? "Carry on" : current ? "Import again" : "Import now"}
            </Button>
          )}
          <span className="text-xs text-text-tertiary">
            {running
              ? working
                ? "Keep Geiger open to go faster. If you leave, it carries on every hour."
                : "Carries on every hour."
              : !connected
                ? "Connect with API keys first."
                : current?.finishedAt
                  ? `Last run ${formatDateTime(current.finishedAt)}`
                  : ""}
          </span>
        </div>
      </div>
    </SectionCard>
  );
}
