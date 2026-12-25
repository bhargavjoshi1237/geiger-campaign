"use client";

import React, { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  SegmentedTabs,
  Slider,
} from "@geiger/ui";
import { FORMATS, editedName, outputSize } from "@/lib/content/image_edit";
import { exportEdit } from "@/lib/content/image_render";
import { MAX_UPLOAD_BYTES, formatBytes } from "@/lib/content/files";

const LARGE_FOR_EMAIL = 1024 * 1024;

// Makes the finished file as the choices change, so the size on screen is the real one.
export function ExportDialog({ picture, edit, name, mime: sourceMime, canSave, onSave, onDownload, onClose }) {
  const [mime, setMime] = useState(() => (FORMATS.some((f) => f.value === sourceMime) ? sourceMime : "image/png"));
  const [quality, setQuality] = useState(90);
  const [stem, setStem] = useState(() => editedName(name, "image/png").replace(/\.png$/, ""));
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);

  const format = FORMATS.find((f) => f.value === mime);
  const lossy = mime !== "image/png";
  const key = lossy ? `${mime}:${quality}` : mime;
  const made = result?.key === key ? result : null;
  const size = outputSize(edit);
  const tooBig = canSave && made?.blob && made.blob.size > MAX_UPLOAD_BYTES;

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      exportEdit(picture, edit, { mime, quality })
        .catch((e) => {
          console.error("[image_editor.export]", e);
          return null;
        })
        .then((blob) => alive && setResult({ key, blob }));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [picture, edit, mime, quality, key]);

  const file = () => new File([made.blob], `${stem.trim() || "image"}.${format.ext}`, { type: mime });

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Save image</DialogTitle>
          <DialogDescription>
            {canSave ? "Saving adds a new file to your Asset Library. The original stays as it is." : "You can download the image. Saving it to the Asset Library needs permission to edit content."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <Field label="File name" htmlFor="image-name">
            <div className="flex items-center gap-2">
              <Input id="image-name" value={stem} onChange={(e) => setStem(e.target.value)} maxLength={100} disabled={saving} />
              <span className="text-sm text-text-secondary">.{format.ext}</span>
            </div>
          </Field>
          <Field label="Format" hint={format.hint}>
            <SegmentedTabs fullWidth tabs={FORMATS.map(({ value, label }) => ({ value, label }))} value={mime} onChange={(v) => !saving && setMime(v)} />
          </Field>
          {lossy ? (
            <Field label={`Quality: ${quality}%`}>
              <Slider min={40} max={100} step={5} value={[quality]} onValueChange={([v]) => setQuality(v)} disabled={saving} aria-label="Quality" className="py-1.5" />
            </Field>
          ) : null}
          <p className="text-sm text-text-secondary" aria-live="polite">
            <span className="tabular-nums">
              {size.w} × {size.h} px
            </span>
            {" · "}
            {!made
              ? "Working out the size…"
              : !made.blob
                ? `This browser couldn't make a ${format.label} file. Choose another format.`
                : `${formatBytes(made.blob.size)}${
                    tooBig ? ". That is over the 25 MB limit for the library." : made.blob.size > LARGE_FOR_EMAIL ? ". Large for an email: a smaller width or lower quality loads faster." : ""
                  }`}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" className="bg-surface-card" disabled={!made?.blob || saving} onClick={() => onDownload(file())}>
            <Download className="h-4 w-4" /> Download
          </Button>
          {canSave ? (
            <Button
              disabled={!made?.blob || tooBig || saving}
              onClick={async () => {
                setSaving(true);
                const saved = await onSave(file());
                if (!saved) setSaving(false);
              }}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save as new file
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
