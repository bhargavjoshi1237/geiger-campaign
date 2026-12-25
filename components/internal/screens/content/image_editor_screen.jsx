"use client";

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Crop, FolderOpen, TriangleAlert, Upload } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { Button, EmptyState, LoadingArea, ScreenHeader } from "@geiger/ui";
import { useProject } from "@/context/project-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { loadPicture } from "@/lib/content/image_render";
import { getAsset } from "@/lib/supabase/assets";
import { EDITABLE_IMAGE } from "./asset_editor";
import { AssetPicker } from "./asset_picker";
import { ImageEditor } from "./image_editor/editor";

const NOT_EDITABLE = "Animated GIFs and SVG drawings can't be edited here. Choose a PNG, JPEG or WebP image.";
const TITLE = "Image Editor";
const DESCRIPTION = "Crop, resize and adjust an image, or put text on it.";

// Opens an image from the library (kept in the URL as ?record=) or straight from this device.
export function ImageEditorScreen() {
  const { projectId } = useProject();
  const { recordId, openRecord, openRecordInTab, closeRecord } = useWorkspaceUrl();
  const [local, setLocal] = useState(null);
  const [picking, setPicking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fileInput = useRef(null);

  const openLocal = (file) => {
    if (!file) return;
    if (!EDITABLE_IMAGE({ kind: file.type.startsWith("image/") ? "image" : "other", mime: file.type })) {
      toast.error(NOT_EDITABLE);
      return;
    }
    setLocal(file);
  };

  const close = () => {
    setLocal(null);
    if (recordId) closeRecord();
  };

  if (recordId || local) {
    return (
      <OpenImage
        key={`${recordId || `${local.name}:${local.lastModified}`}:${attempt}`}
        projectId={projectId}
        recordId={recordId}
        file={recordId ? null : local}
        onClose={close}
        onRetry={() => setAttempt((n) => n + 1)}
        onOpenSaved={(id) => openRecordInTab(id, "Asset Library")}
      />
    );
  }

  return (
    <MainScreenWrapper>
      <ScreenHeader title={TITLE} description={DESCRIPTION} />
      <EmptyState
        icon={Crop}
        title="Choose an image to edit"
        description="The original is never changed: your edit is saved as a new file."
        className="rounded-xl border border-dashed border-border bg-surface-subtle py-16"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => setPicking(true)}>
              <FolderOpen className="h-4 w-4" /> From your library
            </Button>
            <Button variant="outline" className="bg-surface-card" onClick={() => fileInput.current?.click()}>
              <Upload className="h-4 w-4" /> From this device
            </Button>
          </div>
        }
      />
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          openLocal(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <AssetPicker
        open={picking}
        onOpenChange={setPicking}
        projectId={projectId}
        compress={false}
        title="Choose an image to edit"
        onPick={(asset) => (EDITABLE_IMAGE(asset) ? openRecord(asset.id) : toast.error(NOT_EDITABLE))}
      />
    </MainScreenWrapper>
  );
}

function OpenImage({ projectId, recordId, file, onClose, onRetry, onOpenSaved }) {
  const [state, setState] = useState({ status: "loading" });

  useEffect(() => {
    let alive = true;
    const open = async () => {
      if (file) return { status: "ready", picture: await loadPicture(file), source: { name: file.name, mime: file.type, folder: "", tags: [], altText: "" } };
      const asset = await getAsset(projectId, recordId);
      if (!asset) return { status: "failed" };
      if (!EDITABLE_IMAGE(asset)) return { status: "unsupported" };
      return { status: "ready", picture: await loadPicture(asset.url), source: asset };
    };
    open()
      .catch((e) => {
        console.error("[image_editor.open]", e);
        return { status: "failed" };
      })
      .then((next) => alive && setState(next));
    return () => {
      alive = false;
    };
  }, [projectId, recordId, file]);

  if (state.status === "ready") {
    return <ImageEditor projectId={projectId} picture={state.picture} source={state.source} onClose={onClose} onOpenSaved={onOpenSaved} />;
  }

  return (
    <MainScreenWrapper>
      <ScreenHeader title={TITLE} description={DESCRIPTION} />
      {state.status === "loading" ? (
        <LoadingArea size={48} label="Opening the image" />
      ) : (
        <EmptyState
          icon={TriangleAlert}
          title={state.status === "unsupported" ? "This file can't be edited" : "Couldn't open this image"}
          description={
            state.status === "unsupported"
              ? NOT_EDITABLE
              : file
                ? "This browser can't read the file. Try a PNG, JPEG or WebP image."
                : "It may have been deleted, or the connection dropped."
          }
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {state.status === "failed" && !file ? (
                <Button variant="outline" className="bg-surface-card" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
              <Button onClick={onClose}>Choose another image</Button>
            </div>
          }
        />
      )}
    </MainScreenWrapper>
  );
}

export default ImageEditorScreen;
