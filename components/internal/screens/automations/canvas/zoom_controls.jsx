"use client";

import React from "react";
import { Panel, useReactFlow } from "@xyflow/react";
import { Lock, LockOpen, Magnet, Maximize, Minus, Plus } from "lucide-react";
import { cn } from "@geiger/ui";

export const CANVAS_FIT_VIEW = { padding: 0.3, maxZoom: 0.85 };
// Keeps the steps clear of the step list on the right and these controls on the left.
export const CANVAS_FIT_BESIDE_PALETTE = { padding: { top: "24px", bottom: "24px", left: "64px", right: "240px" }, maxZoom: 0.85 };
export const SNAP_SIZES = [8, 16, 24];

const BTN = "p-2 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground";
const ON = "bg-surface-active text-foreground";

// Floating canvas controls (mirrors Geiger Events): zoom in / out / fit, snap on-off + grid size, and a lock.
export function ZoomControls({ snap, onSnapChange, snapSize, onSnapSizeChange, locked, onLockedChange, showLock = true, fitOptions = CANVAS_FIT_VIEW }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();

  const cycleSnapSize = () => {
    onSnapSizeChange(SNAP_SIZES[(SNAP_SIZES.indexOf(snapSize) + 1) % SNAP_SIZES.length]);
    if (!snap) onSnapChange(true);
  };

  return (
    <Panel position="bottom-left">
      <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface-card shadow-md">
        <button type="button" aria-label="Zoom in" onClick={() => zoomIn({ duration: 300 })} className={BTN}>
          <Plus className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomOut({ duration: 300 })} className={cn(BTN, "border-t border-border")}>
          <Minus className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Fit view" onClick={() => fitView({ duration: 300, ...fitOptions })} className={cn(BTN, "border-t border-border")}>
          <Maximize className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={snap ? "Turn snapping off" : "Turn snapping on"}
          aria-pressed={snap}
          onClick={() => onSnapChange(!snap)}
          className={cn(BTN, "border-t border-border-strong", snap && ON)}
        >
          <Magnet className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={`Snap grid: ${snapSize}px — change`}
          onClick={cycleSnapSize}
          className={cn(BTN, "border-t border-border text-center text-[11px] font-medium leading-4 tabular-nums", snap && ON)}
        >
          {snapSize}
        </button>
        {showLock ? (
          <button
            type="button"
            aria-label={locked ? "Unlock canvas" : "Lock canvas"}
            aria-pressed={locked}
            onClick={() => onLockedChange(!locked)}
            className={cn(BTN, "border-t border-border-strong", locked && ON)}
          >
            {locked ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}
          </button>
        ) : null}
      </div>
    </Panel>
  );
}

export default ZoomControls;
