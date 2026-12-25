"use client";

import React, { useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, FlipHorizontal2, FlipVertical2, Plus, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import {
  Button,
  Field,
  Input,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
  Textarea,
  cn,
} from "@geiger/ui";
import { FONT_OPTIONS, normalizeHex } from "@/lib/content/brand";
import {
  ADJUSTMENTS,
  CROP_RATIOS,
  MAX_SIDE,
  boundsOf,
  flipEdit,
  fullScale,
  isAdjusted,
  outputSize,
  removeText,
  resizeTo,
  rotateEdit,
  setCrop,
  updateText,
} from "@/lib/content/image_edit";
import { ColorInput } from "../brand_editor";

// One panel per tool. `onApply` is one finished step, `onLive` a step in progress and `onDone` its end.

const OPTION = "bg-surface-card text-muted-foreground";
const CHOSEN = "border-primary text-foreground";
const SYSTEM_FONT = "system";
const WIDTHS = [
  { px: 600, label: "Email, 600" },
  { px: 1200, label: "Sharp email, 1200" },
  { px: 1080, label: "Social post, 1080" },
];
const LOOKS = [
  { label: "None", brightness: 100, contrast: 100, saturation: 100 },
  { label: "Black and white", brightness: 100, contrast: 110, saturation: 0 },
  { label: "Soft", brightness: 108, contrast: 85, saturation: 85 },
  { label: "Vivid", brightness: 104, contrast: 115, saturation: 145 },
];
const ALIGNMENTS = [
  { value: "left", label: "Left", icon: AlignLeft },
  { value: "center", label: "Center", icon: AlignCenter },
  { value: "right", label: "Right", icon: AlignRight },
];

const pixels = ({ w, h }) => `${Math.round(w)} × ${Math.round(h)} px`;

export function CropPanel({ picture, edit, ratio, onRatio, onApply }) {
  const bounds = boundsOf(edit, picture);
  const cropped = Math.round(edit.crop.w) !== bounds.w || Math.round(edit.crop.h) !== bounds.h;
  return (
    <div className="space-y-4">
      <Field label="Shape" hint="Drag the corners on the picture, or drag inside to move it.">
        <div className="grid grid-cols-3 gap-2">
          {CROP_RATIOS.map((r) => (
            <Button key={r.value} variant="outline" size="sm" aria-pressed={ratio === r.value} className={cn(OPTION, ratio === r.value && CHOSEN)} onClick={() => onRatio(r.value)}>
              {r.label}
            </Button>
          ))}
        </div>
      </Field>
      <p className="text-sm tabular-nums text-text-secondary">Kept area: {pixels(edit.crop)}</p>
      <Button
        variant="outline"
        size="sm"
        className="bg-surface-card"
        disabled={!cropped}
        onClick={() => {
          onRatio("free");
          onApply((now) => setCrop(now, { x: 0, y: 0, ...boundsOf(now, picture) }));
        }}
      >
        Use the whole image
      </Button>
    </div>
  );
}

// Applied when you leave the field or press Enter, so a half-typed number doesn't resize anything.
function PixelInput({ id, value, onCommit }) {
  const [draft, setDraft] = useState(String(value));
  return (
    <Input
      id={id}
      type="number"
      min={1}
      max={MAX_SIDE}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (Number(draft) >= 1 && Number(draft) !== value) onCommit(draft);
        setDraft(String(value));
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

export function ResizePanel({ edit, onApply }) {
  const size = outputSize(edit);
  const full = fullScale(edit.crop);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Width, px" htmlFor="image-width">
          <PixelInput key={`w${size.w}`} id="image-width" value={size.w} onCommit={(v) => onApply((now) => resizeTo(now, "w", v))} />
        </Field>
        <Field label="Height, px" htmlFor="image-height">
          <PixelInput key={`h${size.h}`} id="image-height" value={size.h} onCommit={(v) => onApply((now) => resizeTo(now, "h", v))} />
        </Field>
      </div>
      <p className="text-xs text-text-secondary">
        {edit.scale > 1
          ? "This is larger than the original, so it will look softer."
          : `The other side follows, so nothing is stretched. Up to ${MAX_SIDE} px.`}
      </p>
      <Field label="Common widths">
        <div className="flex flex-wrap gap-2">
          {WIDTHS.map(({ px, label }) => (
            <Button key={px} variant="outline" size="sm" className={cn(OPTION, size.w === px && CHOSEN)} aria-pressed={size.w === px} onClick={() => onApply((now) => resizeTo(now, "w", px))}>
              {label}
            </Button>
          ))}
        </div>
      </Field>
      <Button variant="outline" size="sm" className="bg-surface-card" disabled={edit.scale === full} onClick={() => onApply((now) => ({ ...now, scale: fullScale(now.crop) }))}>
        Back to full size
      </Button>
    </div>
  );
}

export function RotatePanel({ picture, onApply }) {
  const actions = [
    { label: "Turn left", icon: RotateCcw, run: (now) => rotateEdit(now, picture, -1) },
    { label: "Turn right", icon: RotateCw, run: (now) => rotateEdit(now, picture, 1) },
    { label: "Flip sideways", icon: FlipHorizontal2, run: (now) => flipEdit(now, picture, "x") },
    { label: "Flip upside down", icon: FlipVertical2, run: (now) => flipEdit(now, picture, "y") },
  ];
  return (
    <div className="grid grid-cols-1 gap-2">
      {actions.map(({ label, icon: Icon, run }) => (
        <Button key={label} variant="outline" className="justify-start bg-surface-card" onClick={() => onApply(run)}>
          <Icon className="h-4 w-4" /> {label}
        </Button>
      ))}
    </div>
  );
}

export function ColorPanel({ edit, onLive, onDone, onApply }) {
  return (
    <div className="space-y-5">
      {ADJUSTMENTS.map(({ key, label }) => (
        <Field key={key} label={`${label}: ${edit[key]}%`}>
          <Slider
            min={0}
            max={200}
            value={[edit[key]]}
            onValueChange={([value]) => onLive((now) => ({ ...now, [key]: value }))}
            onValueCommit={onDone}
            aria-label={label}
            className="py-1.5"
          />
        </Field>
      ))}
      <Field label="Quick looks">
        <div className="flex flex-wrap gap-2">
          {LOOKS.map(({ label, ...look }) => {
            const chosen = label === "None" ? !isAdjusted(edit) : ADJUSTMENTS.every(({ key }) => edit[key] === look[key]);
            return (
              <Button key={label} variant="outline" size="sm" aria-pressed={chosen} className={cn(OPTION, chosen && CHOSEN)} onClick={() => onApply((now) => ({ ...now, ...look }))}>
                {label}
              </Button>
            );
          })}
        </div>
      </Field>
    </div>
  );
}

// The brand's own colors first, then black and white.
function swatchesOf(brand) {
  const colors = [
    { name: "Main", hex: brand?.primaryColor },
    { name: "Accent", hex: brand?.accentColor },
    { name: "Text", hex: brand?.textColor },
    { name: "Background", hex: brand?.backgroundColor },
    ...(brand?.palette || []),
    { name: "White", hex: "#FFFFFF" },
    { name: "Black", hex: "#000000" },
  ];
  const seen = new Set();
  return colors
    .map((c) => ({ name: c.name, hex: normalizeHex(c.hex) }))
    .filter((c) => c.hex && !seen.has(c.hex) && seen.add(c.hex));
}

export function TextPanel({ edit, brand, selected, onSelect, onAdd, onLive, onDone, onApply }) {
  const live = (patch) => onLive((now) => updateText(now, selected.id, patch));
  const apply = (patch) => onApply((now) => updateText(now, selected.id, patch));
  return (
    <div className="space-y-4">
      <Button variant="outline" className="w-full bg-surface-card" onClick={onAdd}>
        <Plus className="h-4 w-4" /> Add text
      </Button>
      {edit.texts.length > 1 ? (
        <Field label="Texts">
          <div className="space-y-1">
            {edit.texts.map((t) => (
              <Button
                key={t.id}
                variant="ghost"
                size="sm"
                aria-pressed={t.id === selected?.id}
                className={cn("w-full justify-start text-muted-foreground", t.id === selected?.id && "bg-surface-card text-foreground")}
                onClick={() => onSelect(t.id)}
              >
                <span className="truncate">{t.text || "Empty text"}</span>
              </Button>
            ))}
          </div>
        </Field>
      ) : null}
      {selected ? (
        <div className="space-y-4" onBlur={onDone}>
          <Field label="Text" htmlFor="image-text" hint="Drag it on the picture to place it. People who can't see the image won't get this text, so repeat it in the alt text.">
            <Textarea id="image-text" rows={2} maxLength={300} value={selected.text} onChange={(e) => live({ text: e.target.value })} />
          </Field>
          <Field label={`Size: ${selected.size}%`}>
            <Slider min={2} max={50} value={[selected.size]} onValueChange={([size]) => live({ size })} onValueCommit={onDone} aria-label="Text size" className="py-1.5" />
          </Field>
          <Field label="Color" htmlFor="image-text-color">
            <div className="space-y-2">
              <ColorInput id="image-text-color" label="text" value={selected.color} onChange={(color) => live({ color })} />
              <div className="flex flex-wrap gap-1.5">
                {swatchesOf(brand).map(({ name, hex }) => (
                  <button
                    key={hex}
                    type="button"
                    title={name || hex}
                    aria-label={`Use ${name || hex}`}
                    aria-pressed={normalizeHex(selected.color) === hex}
                    onClick={() => apply({ color: hex })}
                    style={{ backgroundColor: hex }}
                    className={cn(
                      "h-7 w-7 rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      normalizeHex(selected.color) === hex && "ring-2 ring-ring ring-offset-2 ring-offset-background",
                    )}
                  />
                ))}
              </div>
            </div>
          </Field>
          <Field label="Font">
            <Select value={selected.font || SYSTEM_FONT} onValueChange={(v) => apply({ font: v === SYSTEM_FONT ? "" : v })}>
              <SelectTrigger className="w-full" aria-label="Font">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FONT_OPTIONS.map((f) => (
                  <SelectItem key={f.value || SYSTEM_FONT} value={f.value || SYSTEM_FONT}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Alignment">
            <SegmentedTabs fullWidth tabs={ALIGNMENTS} value={selected.align} onChange={(align) => apply({ align })} />
          </Field>
          <div className="space-y-3">
            {[
              { key: "bold", label: "Bold" },
              { key: "shadow", label: "Shadow behind the text" },
            ].map(({ key, label }) => (
              <label key={key} className="flex items-center justify-between gap-3 text-sm text-foreground">
                {label}
                <Switch checked={selected[key]} onCheckedChange={(on) => apply({ [key]: on })} aria-label={label} />
              </label>
            ))}
          </div>
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onApply((now) => removeText(now, selected.id))}>
            <Trash2 className="h-4 w-4" /> Remove this text
          </Button>
        </div>
      ) : (
        <p className="text-sm text-text-secondary">{edit.texts.length ? "Pick a text on the picture to change it." : "Add a headline or a price on top of the picture."}</p>
      )}
    </div>
  );
}
