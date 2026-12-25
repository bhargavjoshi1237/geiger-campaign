"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Crop, Download, FolderInput, Link2, Loader2, Pencil, RefreshCw, Trash2 } from "lucide-react";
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
} from "@geiger/ui";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { readableImage, unreadableMessage } from "@/lib/content/compress";
import { MAX_UPLOAD_BYTES, folderNames } from "@/lib/content/files";
import { deleteAsset, listAssets, renameAssetFolder, replaceAssetFile, updateAsset } from "@/lib/supabase/assets";
import { DeleteDialog } from "../acquisition/shared";
import { AssetEditor, EDITABLE_IMAGE, copyAssetUrl, downloadAsset } from "./asset_editor";
import { UploadDialog } from "./upload_dialog";

// Everything the Asset Library and Files screens share: loading the project's files, uploading, and every action on one
// file or folder. Both show the same campaign.assets rows; only the layout and the kinds they list differ.

const ACCEPT = { image: "image/*", video: "video/*" };

export function useAssetManager({ kinds, upload }) {
  const { projectId } = useProject();
  const { can } = useRbac();
  const { recordId, openRecord, openRecordInTab, closeRecord } = useWorkspaceUrl();
  const canEdit = can("campaign.content.edit");

  // undefined while loading, null when the read failed.
  const [assets, setAssets] = useState(undefined);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [moveTarget, setMoveTarget] = useState(null);
  const [folderTarget, setFolderTarget] = useState(null);
  const [pending, setPending] = useState(false);
  const [replacingId, setReplacingId] = useState(null);
  const replaceInput = useRef(null);
  const replaceTarget = useRef(null);

  const fetchAssets = useCallback(() => listAssets(projectId, { kinds }), [projectId, kinds]);

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    fetchAssets().then((rows) => {
      if (alive) setAssets(rows);
    });
    return () => {
      alive = false;
    };
  }, [projectId, fetchAssets]);

  const reload = async () => {
    setAssets(undefined);
    setAssets(await fetchAssets());
  };

  const folders = useMemo(() => folderNames(assets), [assets]);
  const put = (asset) => setAssets((prev) => (prev || []).map((a) => (a.id === asset.id ? { ...a, ...asset } : a)));

  const save = async (id, patch, message = "Saved.") => {
    const updated = await updateAsset(id, patch);
    if (!updated) {
      toast.error("Couldn't save. Check your access and try again.");
      return false;
    }
    put(updated);
    toast.success(message);
    return true;
  };

  const remove = async (asset) => {
    setPending(true);
    const result = await deleteAsset(asset);
    setPending(false);
    if (!result) {
      toast.error(`Couldn't delete "${asset.name}". Check your access and try again.`);
      return;
    }
    setDeleteTarget(null);
    setAssets((prev) => (prev || []).filter((a) => a.id !== asset.id));
    if (asset.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    if (result.fileRemoved) toast.success(`Deleted "${asset.name}".`);
    else toast.warning(`"${asset.name}" is out of your library, but its web address still works. Only the person who uploaded it can remove the stored file.`);
  };

  const askReplace = (asset) => {
    replaceTarget.current = asset;
    if (!replaceInput.current) return;
    replaceInput.current.accept = ACCEPT[asset.kind] || "";
    replaceInput.current.click();
  };

  const replace = async (file) => {
    const asset = replaceTarget.current;
    if (!file || !asset) return;
    if (asset.kind in ACCEPT && !file.type.startsWith(`${asset.kind}/`)) {
      toast.error(`Choose ${asset.kind === "image" ? "an image" : "a video"} to replace "${asset.name}".`);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error(`"${file.name}" is over the 25 MB limit.`);
      return;
    }
    if (asset.kind === "image" && !(await readableImage(file))) {
      toast.error(unreadableMessage(file));
      return;
    }
    setReplacingId(asset.id);
    const updated = await replaceAssetFile(projectId, asset, file);
    setReplacingId(null);
    if (!updated) {
      toast.error(`Couldn't replace "${asset.name}". The old file is still in place.`);
      return;
    }
    put(updated);
    toast.success("File replaced. Emails and pages that already use it keep the old one.");
  };

  const moveTo = async (folder) => {
    setPending(true);
    const ok = await save(moveTarget.id, { folder }, folder ? `Moved to "${folder}".` : "Taken out of its folder.");
    setPending(false);
    if (ok) setMoveTarget(null);
  };

  const renameFolder = async (to) => {
    const { from, onRenamed } = folderTarget;
    setPending(true);
    const ok = await renameAssetFolder(projectId, from, to);
    setPending(false);
    if (!ok) {
      toast.error("Couldn't rename the folder. Check your access and try again.");
      return;
    }
    setAssets((prev) => (prev || []).map((a) => (a.folder === from ? { ...a, folder: to } : a)));
    setFolderTarget(null);
    onRenamed?.(to);
    toast.success("Folder renamed.");
  };

  const editImage = (asset) => openRecordInTab(asset.id, "Image Editor");

  const actionsFor = (asset) => [
    { label: canEdit ? "Edit details" : "View details", icon: Pencil, onSelect: () => openRecord(asset.id) },
    ...(canEdit && EDITABLE_IMAGE(asset) ? [{ label: "Edit image", icon: Crop, onSelect: () => editImage(asset) }] : []),
    { label: "Download", icon: Download, onSelect: () => downloadAsset(asset) },
    { label: "Copy URL", icon: Link2, onSelect: () => copyAssetUrl(asset) },
    ...(canEdit
      ? [
          { label: "Move to folder", icon: FolderInput, onSelect: () => setMoveTarget(asset) },
          { label: "Replace file", icon: RefreshCw, onSelect: () => askReplace(asset) },
          { separator: true },
          { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(asset) },
        ]
      : []),
  ];

  const dialogs = (
    <>
      <input
        ref={replaceInput}
        type="file"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          replace(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        projectId={projectId}
        folders={folders}
        onUploaded={(rows) => setAssets((prev) => [...rows.filter((a) => !kinds || kinds.includes(a.kind)), ...(prev || [])])}
        {...upload}
      />
      <DeleteDialog
        target={deleteTarget}
        noun="file"
        name={deleteTarget?.name}
        consequence="Emails and pages that use it will show a gap where it was, including emails already sent. This can't be undone."
        pending={pending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={remove}
      />
      {moveTarget ? (
        <FolderDialog
          title="Move to folder"
          description={`Choose where to keep "${moveTarget.name}". Type a new name to make a folder, or leave it empty for none.`}
          initial={moveTarget.folder}
          folders={folders}
          action="Move"
          pending={pending}
          onCancel={() => setMoveTarget(null)}
          onSubmit={moveTo}
        />
      ) : null}
      {folderTarget ? (
        <FolderDialog
          title="Rename folder"
          description={`Every file in "${folderTarget.from}" moves to the new name. An existing name puts the two together.`}
          initial={folderTarget.from}
          folders={folders}
          action="Rename"
          required
          pending={pending}
          onCancel={() => setFolderTarget(null)}
          onSubmit={renameFolder}
        />
      ) : null}
    </>
  );

  const open = recordId ? (assets || []).find((a) => a.id === recordId) : null;
  const editor = open ? (
    <>
      <AssetEditor
        key={open.id}
        record={open}
        folders={folders}
        canEdit={canEdit}
        replacing={replacingId === open.id}
        onBack={closeRecord}
        onSave={save}
        onDelete={setDeleteTarget}
        onReplace={askReplace}
        onEditImage={canEdit ? editImage : null}
      />
      {dialogs}
    </>
  ) : null;

  return {
    assets: assets || [],
    loading: assets === undefined,
    failed: assets === null,
    reload,
    folders,
    canEdit,
    editor,
    dialogs,
    actionsFor,
    openAsset: openRecord,
    openUpload: () => setUploadOpen(true),
    askRenameFolder: (from, onRenamed) => setFolderTarget({ from, onRenamed }),
  };
}

function FolderDialog({ title, description, initial, folders, action, required = false, pending, onCancel, onSubmit }) {
  const [value, setValue] = useState(initial || "");
  const name = value.trim();
  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          id="asset-folder"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(name);
          }}
        >
          <Field label="Folder" htmlFor="asset-folder-name">
            <Input id="asset-folder-name" list="asset-folder-options" value={value} onChange={(e) => setValue(e.target.value)} maxLength={80} autoFocus />
            <datalist id="asset-folder-options">
              {folders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </Field>
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="asset-folder" disabled={pending || name === (initial || "") || (required && !name)}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
