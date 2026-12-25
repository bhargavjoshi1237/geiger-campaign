"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Crop, Redo2, RotateCw, Scaling, SlidersHorizontal, Type, Undo2 } from "lucide-react";
import { Button, SectionCard, SegmentedTabs } from "@geiger/ui";
import { EditorHeader } from "@/components/internal/shared/editor_shell";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { useUnsavedChanges } from "@/components/internal/shared/unsaved_changes";
import { useRbac } from "@/context/rbac-context";
import { CROP_RATIOS, apply, boundsOf, commit, cropToRatio, historyOf, live, newEdit, newText, outputSize, redo, setCrop, undo } from "@/lib/content/image_edit";
import { loadFont } from "@/lib/content/image_render";
import { getBrandKit } from "@/lib/supabase/brand_kits";
import { uploadAsset } from "@/lib/supabase/assets";
import { getUser } from "@/lib/supabase/user";
import { saveBlob } from "../asset_editor";
import { ExportDialog } from "./export_dialog";
import { ColorPanel, CropPanel, ResizePanel, RotatePanel, TextPanel } from "./panels";
import { Stage } from "./stage";

const TOOLS = [
  { value: "crop", label: "Crop", icon: Crop },
  { value: "resize", label: "Resize", icon: Scaling },
  { value: "rotate", label: "Rotate", icon: RotateCw },
  { value: "color", label: "Color", icon: SlidersHorizontal },
  { value: "text", label: "Text", icon: Type },
];

const isTyping = (el) => el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

// Edits one loaded picture. `source` is { name, mime, folder, tags, altText }; the original file is never changed.
export function ImageEditor({ projectId, picture, source, onClose, onOpenSaved }) {
  const { can } = useRbac();
  const [history, setHistory] = useState(() => historyOf(newEdit(picture)));
  const [saved, setSaved] = useState(history.present);
  const [tool, setTool] = useState("crop");
  const [ratio, setRatio] = useState("free");
  const [selectedId, setSelectedId] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [brand, setBrand] = useState(null);
  const [fontsReady, setFontsReady] = useState(0);

  const edit = history.present;
  const dirty = edit !== saved;
  const size = outputSize(edit);
  const unsaved = useUnsavedChanges(dirty, { description: "Your changes to this image haven't been saved or downloaded." });
  const canUndo = history.past.length > 0 || (history.base !== null && history.base !== edit);

  const onApply = (change) => setHistory((h) => apply(h, change(h.present)));
  const onLive = (change) => setHistory((h) => live(h, change(h.present)));
  const onDone = () => setHistory(commit);

  useEffect(() => {
    let alive = true;
    getBrandKit(projectId).then((kit) => alive && setBrand(kit));
    return () => {
      alive = false;
    };
  }, [projectId]);

  const fonts = [...new Set(edit.texts.map((t) => t.font).filter(Boolean))].join("|");
  useEffect(() => {
    if (!fonts) return undefined;
    let alive = true;
    Promise.all(fonts.split("|").map(loadFont)).then(() => alive && setFontsReady((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [fonts]);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      const step = key === "y" || (key === "z" && e.shiftKey) ? redo : key === "z" ? undo : null;
      if (!step) return;
      e.preventDefault();
      setRatio("free");
      setHistory(step);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (step) => () => {
    setRatio("free");
    setHistory(step);
  };

  const pickRatio = (value) => {
    setRatio(value);
    const wanted = CROP_RATIOS.find((r) => r.value === value).ratio;
    if (wanted) onApply((now) => setCrop(now, cropToRatio(now.crop, wanted, boundsOf(now, picture))));
  };

  const addText = () => {
    const text = newText(crypto.randomUUID(), { font: brand?.fontHeading || "" });
    setSelectedId(text.id);
    onApply((now) => ({ ...now, texts: [...now.texts, text] }));
  };

  const save = async (file) => {
    const user = await getUser().catch(() => null);
    const asset = await uploadAsset(projectId, file, {
      name: file.name,
      folder: source.folder,
      tags: source.tags,
      altText: source.altText,
      compress: false,
      createdBy: user?.id ?? null,
    });
    if (!asset) {
      toast.error("Couldn't save the image. Check your connection and try again, or download it.");
      return false;
    }
    setSaved(edit);
    setExporting(false);
    toast.success(`Saved "${asset.name}" to your Asset Library.`, { action: { label: "Open", onClick: () => onOpenSaved(asset.id) } });
    return true;
  };

  const bounds = boundsOf(edit, picture);
  const chosen = CROP_RATIOS.find((r) => r.value === ratio).ratio;
  const lockedRatio = chosen === "original" ? bounds.w / bounds.h : chosen;
  const step = { onApply, onLive, onDone };

  return (
    <MainScreenWrapper>
      <EditorHeader
        back={{ label: "Choose another image", onClick: () => unsaved.guard(onClose) }}
        title={source.name}
        meta={`${size.w} × ${size.h} px`}
        actions={
          <>
            <Button variant="outline" size="icon" className="bg-surface-card" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={go(undo)}>
              <Undo2 className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="bg-surface-card" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!history.future.length} onClick={go(redo)}>
              <Redo2 className="h-4 w-4" />
            </Button>
            <Button variant="outline" className="bg-surface-card" disabled={!canUndo} onClick={() => go((h) => apply(h, newEdit(picture)))()}>
              Start over
            </Button>
            <Button
              onClick={() => {
                onDone();
                setExporting(true);
              }}
            >
              Save or download
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-h-72 items-center justify-center overflow-hidden rounded-xl border border-border bg-surface-subtle p-6">
          <div className="w-full">
            <Stage
              picture={picture}
              name={source.name}
              edit={edit}
              cropping={tool === "crop"}
              ratio={lockedRatio}
              typing={tool === "text"}
              selectedId={selectedId}
              onSelect={setSelectedId}
              fontsReady={fontsReady}
              {...step}
            />
          </div>
        </div>
        <div className="space-y-4">
          <SegmentedTabs fullWidth tabs={TOOLS.map(({ value, label }) => ({ value, label }))} value={tool} onChange={setTool} buttonClassName="px-2" />
          <SectionCard title={TOOLS.find((t) => t.value === tool).label} contentClassName="p-4">
            {tool === "crop" ? <CropPanel picture={picture} edit={edit} ratio={ratio} onRatio={pickRatio} onApply={onApply} /> : null}
            {tool === "resize" ? <ResizePanel edit={edit} onApply={onApply} /> : null}
            {tool === "rotate" ? (
              <RotatePanel
                picture={picture}
                onApply={(change) => {
                  // A turned crop has the opposite shape, so the chosen one no longer holds.
                  setRatio("free");
                  onApply(change);
                }}
              />
            ) : null}
            {tool === "color" ? <ColorPanel edit={edit} {...step} /> : null}
            {tool === "text" ? (
              <TextPanel edit={edit} brand={brand} selected={edit.texts.find((t) => t.id === selectedId) || null} onSelect={setSelectedId} onAdd={addText} {...step} />
            ) : null}
          </SectionCard>
        </div>
      </div>

      {exporting ? (
        <ExportDialog
          picture={picture}
          edit={edit}
          name={source.name}
          mime={source.mime}
          canSave={can("campaign.content.edit")}
          onSave={save}
          onDownload={(file) => {
            saveBlob(file, file.name);
            setSaved(edit);
            setExporting(false);
          }}
          onClose={() => setExporting(false)}
        />
      ) : null}

      {unsaved.dialog}
    </MainScreenWrapper>
  );
}
