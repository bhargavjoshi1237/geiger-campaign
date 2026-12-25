"use client";

import React, { useMemo, useState } from "react";
import { FolderPen, Image as ImageIcon, TriangleAlert, Upload } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { ActionMenu, Button, EmptyState, LoadingArea, ScreenHeader, SearchInput, Toolbar } from "@geiger/ui";
import { formatBytes, formatLabel, matchesAsset } from "@/lib/content/files";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { OUTLINE_BUTTON } from "../acquisition/constants";
import { useAssetManager } from "./asset_manager";
import { AssetThumb } from "./asset_thumb";

const KINDS = ["image", "video"];
const KIND_OPTIONS = [
  { value: "all", label: "Images and videos" },
  { value: "image", label: "Images" },
  { value: "video", label: "Videos" },
];
const ALL_FOLDERS = "__all__";
const NO_FOLDER = "__none__";
const PAGE_SIZES = [24, 48, 96];
const UPLOAD = {
  title: "Upload images and videos",
  description: "They're ready to use in emails, forms and pages as soon as they're uploaded.",
  accept: "image/*,video/*",
  acceptLabel: "an image or a video",
};

export function AssetLibraryScreen() {
  const { recordId } = useWorkspaceUrl();
  const manager = useAssetManager({ kinds: KINDS, upload: UPLOAD });
  const { assets, loading, failed, folders, canEdit, actionsFor, openAsset } = manager;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [folder, setFolder] = useState(ALL_FOLDERS);

  const filtered = useMemo(
    () =>
      assets.filter(
        (a) =>
          (kind === "all" || a.kind === kind) &&
          (folder === ALL_FOLDERS || (folder === NO_FOLDER ? !a.folder : a.folder === folder)) &&
          matchesAsset(a, query),
      ),
    [assets, kind, folder, query],
  );
  const pager = usePagination(filtered, { pageSize: PAGE_SIZES[0], resetKey: `${query}|${kind}|${folder}` });

  if (recordId && loading) return <LoadingArea size={48} label="Loading file" />;
  if (manager.editor) return manager.editor;

  const filtersActive = Boolean(query) || kind !== "all" || folder !== ALL_FOLDERS;
  const clearFilters = () => {
    setQuery("");
    setKind("all");
    setFolder(ALL_FOLDERS);
  };
  const folderOptions = [
    { value: ALL_FOLDERS, label: "All folders" },
    ...folders.map((f) => ({ value: f, label: f })),
    ...(folders.length ? [{ value: NO_FOLDER, label: "No folder" }] : []),
  ];
  const uploadButton = canEdit ? (
    <Button onClick={manager.openUpload}>
      <Upload className="h-4 w-4" /> Upload
    </Button>
  ) : null;

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Asset Library" description="Images and videos for your emails, forms and pages." actions={uploadButton} />

      {loading ? (
        <LoadingArea size={48} label="Loading your library" />
      ) : failed ? (
        <EmptyState
          icon={TriangleAlert}
          title="Couldn't load your library"
          description="Your files are safe. Check your connection and try again."
          action={<Button variant="outline" onClick={manager.reload}>Try again</Button>}
        />
      ) : assets.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title="No images or videos yet"
          description={canEdit ? "Upload one to use it in your emails, forms and pages." : "Someone with permission to edit content can upload the first one."}
          className="rounded-xl border border-dashed border-border bg-surface-subtle"
          action={uploadButton}
        />
      ) : (
        <>
          <Toolbar>
            <div className="flex items-center gap-2">
              <FilterDropdown value={kind} onValueChange={setKind} options={KIND_OPTIONS} height="h-9" />
              {folders.length ? <FilterDropdown value={folder} onValueChange={setFolder} options={folderOptions} height="h-9" /> : null}
              {canEdit && folders.includes(folder) ? (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => manager.askRenameFolder(folder, setFolder)}>
                  <FolderPen className="h-4 w-4" /> Rename folder
                </Button>
              ) : null}
            </div>
            <SearchInput value={query} onChange={setQuery} placeholder="Search names, tags and folders…" />
          </Toolbar>

          {filtered.length === 0 ? (
            <EmptyState
              icon={ImageIcon}
              title="Nothing matches"
              description="Try a different search or filter."
              className="rounded-xl border border-dashed border-border bg-surface-subtle"
              action={
                filtersActive ? (
                  <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null
              }
            />
          ) : (
            <>
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {pager.pageItems.map((a) => (
                  <li
                    key={a.id}
                    className="group relative overflow-hidden rounded-xl border border-border bg-surface-subtle transition-colors hover:border-border-strong hover:bg-surface-hover"
                  >
                    <button
                      type="button"
                      aria-label={`Open ${a.name}`}
                      onClick={() => openAsset(a.id)}
                      className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                    >
                      <AssetThumb asset={a} className="aspect-video w-full bg-surface-card object-cover" />
                      <span className="block p-3 pr-12">
                        <span className="block truncate text-sm font-medium text-foreground">{a.name}</span>
                        <span className="mt-0.5 block truncate text-xs text-text-secondary">
                          {[formatLabel(a.name, a.mime), formatBytes(a.size), a.folder].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </button>
                    <ActionMenu className="absolute bottom-3 right-2" label={`Actions for ${a.name}`} items={actionsFor(a)} />
                  </li>
                ))}
              </ul>
              <ListPagination {...pager} pageSizeOptions={PAGE_SIZES} itemLabel="files" />
            </>
          )}
        </>
      )}
      {manager.dialogs}
    </MainScreenWrapper>
  );
}

export default AssetLibraryScreen;
