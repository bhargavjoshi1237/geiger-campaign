"use client";

import React, { useMemo, useState } from "react";
import { Files as FilesIcon, FolderPen, TriangleAlert, Upload } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { statValue } from "@/components/internal/shared/stat_value";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { ActionMenu, Badge, Button, DataTable, EmptyState, LoadingArea, ScreenHeader, SearchInput, StatsBar, Toolbar } from "@geiger/ui";
import { ASSET_KINDS, ASSET_KIND_LABEL, formatBytes, formatLabel, matchesAsset } from "@/lib/content/files";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useWorkspaceLocale } from "@/lib/settings/use_workspace_locale";
import { OUTLINE_BUTTON } from "../acquisition/constants";
import { useAssetManager } from "./asset_manager";
import { AssetThumb, KIND_TONE } from "./asset_thumb";

const KIND_OPTIONS = [{ value: "all", label: "All types" }, ...ASSET_KINDS];
const ALL_FOLDERS = "__all__";
const NO_FOLDER = "__none__";
const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "name", label: "Name" },
  { value: "largest", label: "Largest first" },
];
const SORTERS = {
  newest: (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  name: (a, b) => a.name.localeCompare(b.name),
  largest: (a, b) => b.size - a.size,
};
const UPLOAD = {
  title: "Upload files",
  description: "Any type of file. Anyone with a file's web address can open it, so keep private documents elsewhere.",
};

export function FilesScreen() {
  const { recordId } = useWorkspaceUrl();
  const { date, number } = useWorkspaceLocale();
  const manager = useAssetManager({ upload: UPLOAD });
  const { assets, loading, failed, folders, canEdit, actionsFor, openAsset } = manager;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [folder, setFolder] = useState(ALL_FOLDERS);
  const [sort, setSort] = useState("newest");

  const filtered = useMemo(
    () =>
      assets
        .filter(
          (a) =>
            (kind === "all" || a.kind === kind) &&
            (folder === ALL_FOLDERS || (folder === NO_FOLDER ? !a.folder : a.folder === folder)) &&
            matchesAsset(a, query),
        )
        .sort(SORTERS[sort]),
    [assets, kind, folder, query, sort],
  );
  const pager = usePagination(filtered, { resetKey: `${query}|${kind}|${folder}|${sort}` });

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

  const columns = [
    {
      key: "name",
      header: "Name",
      render: (a) => (
        <div className="flex min-w-0 items-center gap-3">
          <AssetThumb asset={a} className="h-9 w-9 shrink-0 rounded-md border border-border bg-surface-card object-cover [&>svg]:h-4 [&>svg]:w-4" />
          <div className="min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openAsset(a.id);
              }}
              className="block max-w-[18rem] truncate text-left text-sm font-medium text-foreground underline-offset-4 hover:underline"
            >
              {a.name}
            </button>
            {a.tags.length ? <p className="max-w-[18rem] truncate text-xs text-text-secondary">{a.tags.join(", ")}</p> : null}
          </div>
        </div>
      ),
    },
    {
      key: "kind",
      header: "Type",
      render: (a) => (
        <span className="flex items-center gap-2">
          <Badge variant={KIND_TONE[a.kind] || "neutral"}>{ASSET_KIND_LABEL[a.kind] || a.kind}</Badge>
          <span className="text-xs text-text-secondary">{formatLabel(a.name, a.mime)}</span>
        </span>
      ),
    },
    { key: "folder", header: "Folder", render: (a) => <span className="text-muted-foreground">{a.folder || "—"}</span> },
    { key: "size", header: "Size", align: "right", render: (a) => <span className="tabular-nums text-muted-foreground">{formatBytes(a.size)}</span> },
    { key: "createdAt", header: "Added", render: (a) => <span className="whitespace-nowrap text-muted-foreground">{date(a.createdAt)}</span> },
    { key: "actions", header: "", align: "right", render: (a) => <ActionMenu label={`Actions for ${a.name}`} items={actionsFor(a)} className="flex justify-end" /> },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Files" description="Every file in this project, including the images and videos in the Asset Library." actions={uploadButton} />

      {loading ? (
        <LoadingArea size={48} label="Loading your files" />
      ) : failed ? (
        <EmptyState
          icon={TriangleAlert}
          title="Couldn't load your files"
          description="Your files are safe. Check your connection and try again."
          action={<Button variant="outline" onClick={manager.reload}>Try again</Button>}
        />
      ) : assets.length === 0 ? (
        <EmptyState
          icon={FilesIcon}
          title="No files yet"
          description={canEdit ? "Upload images, PDFs, spreadsheets or anything else your campaigns link to." : "Someone with permission to edit content can upload the first one."}
          className="rounded-xl border border-dashed border-border bg-surface-subtle"
          action={uploadButton}
        />
      ) : (
        <>
          <StatsBar
            columns={3}
            stats={[
              { label: "Files", value: number(assets.length) },
              { label: "Total size", value: statValue(formatBytes(assets.reduce((sum, a) => sum + a.size, 0))) },
              { label: "Folders", value: number(folders.length) },
            ]}
          />
          <Toolbar>
            <div className="flex items-center gap-2">
              <FilterDropdown value={kind} onValueChange={setKind} options={KIND_OPTIONS} height="h-9" />
              {folders.length ? <FilterDropdown value={folder} onValueChange={setFolder} options={folderOptions} height="h-9" /> : null}
              <FilterDropdown value={sort} onValueChange={setSort} options={SORT_OPTIONS} height="h-9" />
              {canEdit && folders.includes(folder) ? (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => manager.askRenameFolder(folder, setFolder)}>
                  <FolderPen className="h-4 w-4" /> Rename folder
                </Button>
              ) : null}
            </div>
            <SearchInput value={query} onChange={setQuery} placeholder="Search names, tags and folders…" />
          </Toolbar>
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(a) => a.id}
            onRowClick={(a) => openAsset(a.id)}
            empty={
              <EmptyState
                icon={FilesIcon}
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
            }
          />
          <ListPagination {...pager} itemLabel="files" />
        </>
      )}
      {manager.dialogs}
    </MainScreenWrapper>
  );
}

export default FilesScreen;
