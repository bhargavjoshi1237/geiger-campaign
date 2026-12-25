"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@geiger/ui";
import { boundsOf, moveCrop, moveText, outputSize, removeText, resizeCrop, setCrop } from "@/lib/content/image_edit";
import { drawEdit, textBoxes } from "@/lib/content/image_render";

// The picture being edited: a canvas with the finished look, plus the crop frame or the text boxes to drag on top of it.

const PREVIEW_SIDE = 1200;
const SMALLEST_WIDTH = 320;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const HANDLES = [
  { key: "nw", x: 0, y: 0, cursor: "cursor-nwse-resize", label: "top left corner" },
  { key: "n", x: 50, y: 0, cursor: "cursor-ns-resize", label: "top edge" },
  { key: "ne", x: 100, y: 0, cursor: "cursor-nesw-resize", label: "top right corner" },
  { key: "e", x: 100, y: 50, cursor: "cursor-ew-resize", label: "right edge" },
  { key: "se", x: 100, y: 100, cursor: "cursor-nwse-resize", label: "bottom right corner" },
  { key: "s", x: 50, y: 100, cursor: "cursor-ns-resize", label: "bottom edge" },
  { key: "sw", x: 0, y: 100, cursor: "cursor-nesw-resize", label: "bottom left corner" },
  { key: "w", x: 0, y: 50, cursor: "cursor-ew-resize", label: "left edge" },
];

const percent = (box, size) => ({
  left: `${(box.x / size.w) * 100}%`,
  top: `${(box.y / size.h) * 100}%`,
  width: `${(box.w / size.w) * 100}%`,
  height: `${(box.h / size.h) * 100}%`,
});

// Follows the pointer from a press until it lifts. Positions are shares of `frame`, from 0 to 1.
function followPointer(event, frame, onMove, onEnd) {
  if (event.button !== 0) return;
  const target = event.currentTarget;
  const rect = frame.getBoundingClientRect();
  const at = (e) => ({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
  const from = at(event);
  const move = (e) => onMove(at(e), from);
  const end = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", end);
    target.removeEventListener("pointercancel", end);
    onEnd();
  };
  target.setPointerCapture(event.pointerId);
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", end);
}

// How far an arrow key moves things, as a share of the image; Shift takes bigger steps.
function arrowStep(event) {
  const arrow = ARROWS[event.key];
  if (!arrow) return null;
  event.preventDefault();
  const step = event.shiftKey ? 0.1 : 0.01;
  return { x: arrow[0] * step, y: arrow[1] * step };
}

export function Stage({ picture, name, edit, cropping, ratio, typing, selectedId, onSelect, onLive, onDone, onApply, fontsReady }) {
  const canvas = useRef(null);
  const frame = useRef(null);
  const bounds = boundsOf(edit, picture);
  const result = cropping ? bounds : outputSize(edit);
  const shrink = Math.min(1, PREVIEW_SIDE / Math.max(result.w, result.h));
  const width = Math.max(1, Math.round(result.w * shrink));
  const height = Math.max(1, Math.round(result.h * shrink));
  // Resizing changes the file, not how large the picture is shown here.
  const shown = cropping ? bounds : edit.crop;

  useEffect(() => {
    if (canvas.current) drawEdit(canvas.current, picture, edit, { w: width, h: height }, { whole: cropping });
  }, [picture, edit, width, height, cropping, fontsReady]);

  return (
    <div
      ref={frame}
      className="relative mx-auto"
      style={{
        width: `min(100%, ${Math.max(Math.round(shown.w), SMALLEST_WIDTH)}px, calc(60vh * ${shown.w / shown.h}))`,
        aspectRatio: `${shown.w} / ${shown.h}`,
      }}
    >
      <canvas ref={canvas} role="img" aria-label={`Preview of ${name}`} className="absolute inset-0 h-full w-full" />
      {cropping ? (
        <CropFrame edit={edit} bounds={bounds} ratio={ratio} frame={frame} onLive={onLive} onDone={onDone} onApply={onApply} />
      ) : null}
      {typing
        ? textBoxes(edit.texts, { w: width, h: height }).map((box) => (
            <button
              key={box.id}
              type="button"
              aria-label={`Move text: ${edit.texts.find((t) => t.id === box.id).text || "empty"}`}
              aria-pressed={box.id === selectedId}
              style={percent(box, { w: width, h: height })}
              className={cn(
                "absolute cursor-move touch-none rounded-sm outline-dashed outline-1 outline-offset-4 focus-visible:outline-2",
                box.id === selectedId ? "outline-primary" : "outline-transparent hover:outline-border-strong",
              )}
              onFocus={() => onSelect(box.id)}
              onPointerDown={(e) => {
                onSelect(box.id);
                followPointer(e, frame.current, (to, from) => onLive(() => moveText(edit, box.id, to.x - from.x, to.y - from.y)), onDone);
              }}
              onKeyDown={(e) => {
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  onApply((now) => removeText(now, box.id));
                  return;
                }
                const step = arrowStep(e);
                if (step) onApply((now) => moveText(now, box.id, step.x, step.y));
              }}
            />
          ))
        : null}
    </div>
  );
}

function CropFrame({ edit, bounds, ratio, frame, onLive, onDone, onApply }) {
  const { crop } = edit;
  const move = (now, by) => setCrop(now, moveCrop(now.crop, by.x * bounds.w, by.y * bounds.h, bounds));
  const stretch = (now, handle, point) => setCrop(now, resizeCrop(now.crop, handle, point, bounds, ratio));
  // With a fixed ratio an edge can't move alone, so only the corners are offered.
  const handles = ratio ? HANDLES.filter((h) => h.key.length === 2) : HANDLES;

  return (
    <>
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div style={percent(crop, bounds)} className="absolute shadow-[0_0_0_9999px] shadow-black/60" />
      </div>
      <div style={percent(crop, bounds)} className="absolute">
        <button
          type="button"
          aria-label="Move the crop area. Use the arrow keys, with Shift for bigger steps."
          className="absolute inset-0 grid cursor-move touch-none grid-cols-3 grid-rows-3 border border-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => followPointer(e, frame.current, (to, from) => onLive(() => move(edit, { x: to.x - from.x, y: to.y - from.y })), onDone)}
          onKeyDown={(e) => {
            const step = arrowStep(e);
            if (step) onApply((now) => move(now, step));
          }}
        >
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className={cn("border-white/40", i % 3 < 2 && "border-r", i < 6 && "border-b")} />
          ))}
        </button>
        {handles.map(({ key, x, y, cursor, label }) => (
          <button
            key={key}
            type="button"
            aria-label={`Move the ${label} of the crop area`}
            style={{ left: `${x}%`, top: `${y}%` }}
            className={cn(
              "absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              cursor,
            )}
            onPointerDown={(e) => followPointer(e, frame.current, (to) => onLive(() => stretch(edit, key, { x: to.x * bounds.w, y: to.y * bounds.h })), onDone)}
            onKeyDown={(e) => {
              const step = arrowStep(e);
              if (!step) return;
              onApply((now) => {
                const c = now.crop;
                const corner = { x: key.includes("w") ? c.x : c.x + c.w, y: key.includes("n") ? c.y : c.y + c.h };
                return stretch(now, key, { x: corner.x + step.x * bounds.w, y: corner.y + step.y * bounds.h });
              });
            }}
          >
            <span className="h-3 w-3 rounded-full border border-border-strong bg-background shadow-sm" />
          </button>
        ))}
      </div>
    </>
  );
}
