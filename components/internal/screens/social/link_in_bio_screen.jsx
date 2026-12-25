"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Copy, Download, ExternalLink, FileText, GripVertical, ImageIcon, Link2, Loader2, Palette, Plus, QrCode, Trash2, UserRound } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { useUnsavedChanges } from "@/components/internal/shared/unsaved_changes";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { sameData } from "@/lib/workspace/same_data";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { copyText, useAcquisitionStatus } from "@/components/internal/screens/acquisition/shared";
import { AssetPicker } from "@/components/internal/screens/content/asset_picker";
import { ColorField } from "@/components/internal/screens/campaigns/builder/block_fields";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useCan } from "@/context/rbac-context";
import { getUser } from "@/lib/supabase/user";
import { getBrandKit } from "@/lib/supabase/brand_kits";
import { getWorkspaceSettings } from "@/lib/supabase/workspace_settings";
import { createBioPage, isSlugAvailable, listBioLinks, listBioPages, saveBioLinks, slugify, softDeleteBioPage, updateBioPage } from "@/lib/supabase/bio_pages";
import { isHexColor, resolveBrand } from "@/lib/content/brand";
import { bioIssue, moveItem, normalizeBioTheme, normalizeBioUrl } from "@/lib/social/bio_model";
import { BioView } from "@/lib/social/ui/bio_view";
import {
  ActionMenu,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  InlineTitleInput,
  Input,
  LoadingArea,
  ScreenHeader,
  SearchInput,
  SectionCard,
  SegmentedTabs,
  SettingRow,
  SettingsList,
  StatsBar,
  StatusPill,
  Switch,
  Textarea,
  Toolbar,
  cn,
} from "@geiger/ui";
import { shown } from "@/lib/settings/current_locale";

const OUTLINE_BUTTON = "border-border bg-transparent text-muted-foreground hover:bg-surface-active hover:text-foreground";
const SLUG_TAKEN = "That address is already taken. Try another one.";

const STATUS_MAP = {
  published: { label: "Published", variant: "success", dotClass: "bg-emerald-500 dark:bg-emerald-400" },
  draft: { label: "Draft", variant: "neutral", dotClass: "bg-zinc-400" },
};
const STATUS_FILTERS = [
  { value: "all", label: "All pages" },
  { value: "published", label: "Published" },
  { value: "draft", label: "Drafts" },
];

const NAV = [
  { key: "links", label: "Links", icon: Link2, desc: "Add links, drag them into order and switch them on or off." },
  { key: "profile", label: "Profile", icon: UserRound, desc: "The picture, name and text at the top, and the page's address." },
  { key: "design", label: "Design", icon: Palette, desc: "Your brand's colours, or colours just for this page." },
];

const formatNumber = (n) => shown().number(Number(n) || 0);
const formatDate = (iso) => shown().date(iso);

const pageDraft = (page) => ({ slug: page.slug, title: page.title, bio: page.bio, avatarUrl: page.avatarUrl, theme: { ...page.theme } });
const linkDraft = (l) => ({ id: l.id, label: l.label, url: l.url, active: l.active });

function QrDialog({ page, url, onClose }) {
  const [image, setImage] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!page || !url) return undefined;
    let alive = true;
    import("qrcode")
      .then((mod) => (mod.toDataURL || mod.default.toDataURL)(url, { width: 1024, margin: 2, errorCorrectionLevel: "M" }))
      .then((data) => alive && setImage(data))
      .catch((e) => {
        console.error("[link_in_bio.qr]", e);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      setImage(null);
      setFailed(false);
    };
  }, [page, url]);
  return (
    <Dialog open={!!page} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>QR code</DialogTitle>
          <DialogDescription>
            {page?.status === "published" ? "Opens your page when someone scans it. Print it or add it to a poster." : "This page isn't published yet, so the code won't open until you publish it."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex aspect-square items-center justify-center rounded-xl border border-border bg-white p-3">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt={`QR code for ${url}`} className="h-full w-full" />
          ) : failed ? (
            <p className="px-6 text-center text-sm text-zinc-600">Couldn&apos;t make the code. Close this and try again.</p>
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />
          )}
        </div>
        <p className="break-all text-center text-xs text-text-secondary">{url}</p>
        <DialogFooter>
          <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => copyText(url, "Link copied.")}>
            <Copy className="h-4 w-4" /> Copy link
          </Button>
          {image ? (
            <Button asChild>
              <a href={image} download={`${page.slug}-qr.png`}>
                <Download className="h-4 w-4" /> Download
              </a>
            </Button>
          ) : (
            <Button disabled>
              <Download className="h-4 w-4" /> Download
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateDialog({ open, onOpenChange, projectId, baseUrl, suggestion, onCreate }) {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const address = slugEdited ? slug : slugify(title);

  const submit = async (e) => {
    e.preventDefault();
    const issue = bioIssue({ slug: address });
    if (issue) return setProblem(issue);
    setBusy(true);
    const available = await isSlugAvailable(projectId, address);
    const saved = available === false ? null : await onCreate({ title: title.trim(), slug: address });
    setBusy(false);
    if (!saved) return setProblem(available === false ? SLUG_TAKEN : "Couldn't create the page. The address may be taken, so try another one.");
    setTitle("");
    setSlug("");
    setSlugEdited(false);
    setProblem(null);
    return onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>New link-in-bio page</DialogTitle>
            <DialogDescription>One page with all your links, for the link in your social profiles.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Name" htmlFor="lb-title" hint="Shown at the top of the page.">
              <Input
                id="lb-title"
                maxLength={120}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setProblem(null);
                }}
                placeholder={suggestion || "Your brand"}
                disabled={busy}
                autoFocus
              />
            </Field>
            <Field label="Page address" htmlFor="lb-slug" hint={`${baseUrl}/bio/${address || "your-name"}`}>
              <Input
                id="lb-slug"
                maxLength={60}
                value={address}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"));
                  setProblem(null);
                }}
                onBlur={() => slugEdited && setSlug(slugify(slug))}
                placeholder="your-name"
                disabled={busy}
              />
            </Field>
            {problem ? (
              <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                {problem}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !address}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create page
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ target, onCancel, onConfirm }) {
  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete page</DialogTitle>
          <DialogDescription>
            Delete <span className="font-medium text-foreground">{target?.title || target?.slug}</span>? Anyone who opens its link sees &quot;Page not found&quot;. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button className="bg-red-500/90 text-white hover:bg-red-500" onClick={() => onConfirm(target)}>
            <Trash2 className="h-4 w-4" /> Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The ordered links: drag by the handle, or use the arrows (keyboard and touch).
function LinksEditor({ links, clicksById, onChange, onRemove, disabled }) {
  const [dragId, setDragId] = useState(null);
  const patch = (id, change) => onChange(links.map((l) => (l.id === id ? { ...l, ...change } : l)));
  const add = () => onChange([...links, { id: crypto.randomUUID(), label: "", url: "", active: true }]);
  const dragOver = (index) => (e) => {
    if (!dragId) return;
    e.preventDefault();
    const from = links.findIndex((l) => l.id === dragId);
    if (from !== index) onChange(moveItem(links, from, index));
  };

  return (
    <div className="space-y-3">
      {links.length ? (
        <ul className="space-y-3">
          {links.map((link, index) => {
            const invalid = Boolean(link.url.trim()) && !normalizeBioUrl(link.url);
            return (
              <li
                key={link.id}
                onDragOver={dragOver(index)}
                onDrop={(e) => e.preventDefault()}
                className={cn("flex items-start gap-2 rounded-xl border border-border bg-surface-subtle p-3 transition-opacity", dragId === link.id && "opacity-50")}
              >
                <button
                  type="button"
                  draggable={!disabled}
                  disabled={disabled}
                  aria-label={`Drag ${link.label || "link"} to reorder`}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", link.id);
                    e.dataTransfer.setDragImage(e.currentTarget.closest("li"), 16, 16);
                    setDragId(link.id);
                  }}
                  onDragEnd={() => setDragId(null)}
                  className="mt-1.5 hidden shrink-0 cursor-grab rounded p-1 text-text-tertiary hover:text-foreground active:cursor-grabbing disabled:cursor-default sm:block"
                >
                  <GripVertical className="h-4 w-4" />
                </button>
                <div className="grid min-w-0 flex-1 gap-2">
                  <Input aria-label="Link label" maxLength={120} value={link.label} onChange={(e) => patch(link.id, { label: e.target.value })} placeholder="Label, like Shop the new range" disabled={disabled} />
                  <Input
                    aria-label="Link address"
                    aria-invalid={invalid}
                    inputMode="url"
                    value={link.url}
                    onChange={(e) => patch(link.id, { url: e.target.value })}
                    onBlur={() => {
                      const full = normalizeBioUrl(link.url);
                      if (full && full !== link.url) patch(link.id, { url: full });
                    }}
                    placeholder="https://yourstore.com or hello@yourstore.com"
                    disabled={disabled}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={cn("text-xs tabular-nums", invalid ? "text-red-600 dark:text-red-400" : "text-text-secondary")}>
                      {invalid ? "This isn't a full web address, email or phone link." : `${formatNumber(clicksById.get(link.id))} ${clicksById.get(link.id) === 1 ? "click" : "clicks"}`}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Move up" disabled={disabled || index === 0} onClick={() => onChange(moveItem(links, index, index - 1))}>
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Move down" disabled={disabled || index === links.length - 1} onClick={() => onChange(moveItem(links, index, index + 1))}>
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove link" disabled={disabled} onClick={() => onRemove(link.id)} className="text-text-secondary hover:text-red-600 dark:hover:text-red-400">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      <Switch aria-label={`Show ${link.label || "this link"}`} checked={link.active} onCheckedChange={(active) => patch(link.id, { active })} disabled={disabled} className="ml-1" />
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-xl border border-border bg-surface-subtle">
          <EmptyState icon={Link2} title="No links yet" description="Add your shop, newsletter, latest video or anything else people ask for." />
        </div>
      )}
      {disabled ? null : (
        <Button type="button" variant="outline" className={cn(OUTLINE_BUTTON, "w-full")} onClick={add} disabled={links.length >= 100}>
          <Plus className="h-4 w-4" /> Add link
        </Button>
      )}
    </div>
  );
}

function PhonePreview({ children }) {
  return (
    <div className="mx-auto w-full max-w-[300px]">
      <div className="overflow-hidden rounded-[2.25rem] border-[6px] border-border-strong bg-background shadow-sm">
        <div className="h-[560px] overflow-y-auto">{children}</div>
      </div>
      <p className="mt-3 text-center text-xs text-text-tertiary">Live preview, before you save</p>
    </div>
  );
}

function BioEditor({ record, savedLinks, projectId, brand, baseUrl, canEdit, onBack, onSave, onDelete, onShowQr }) {
  const [draft, setDraft] = useState(() => pageDraft(record));
  const [links, setLinks] = useState(() => savedLinks.map(linkDraft));
  const [saving, setSaving] = useState(null);
  const [picker, setPicker] = useState(false);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const setTheme = (key) => (value) => setDraft((d) => ({ ...d, theme: { ...d.theme, [key]: value } }));

  const clicksById = useMemo(() => new Map(savedLinks.map((l) => [l.id, l.clicks])), [savedLinks]);
  const dirty = !sameData(draft, pageDraft(record)) || !sameData(links, savedLinks.map(linkDraft));
  const published = record.status === "published";
  const url = `${baseUrl}/bio/${record.slug}`;
  const disabled = !canEdit || Boolean(saving);
  const previewLinks = links.map((l, position) => ({ ...l, position, url: normalizeBioUrl(l.url) }));

  const save = async (status = record.status) => {
    const page = { ...draft, slug: slugify(draft.slug), title: draft.title.trim(), bio: draft.bio.trim(), theme: normalizeBioTheme(draft.theme), status };
    const badColor = ["primaryColor", "textColor", "backgroundColor"].find((key) => draft.theme[key] && !isHexColor(draft.theme[key]));
    const issue = bioIssue({ slug: page.slug, links }, { publishing: status === "published" }) || (badColor ? "Colours need a hex value like #1F2937." : null);
    if (issue) {
      toast.error(issue);
      return false;
    }
    setSaving(status === record.status ? "save" : "status");
    const kept = new Set(links.map((l) => l.id));
    const result = await onSave(record, { page, links, removedIds: savedLinks.filter((l) => !kept.has(l.id)).map((l) => l.id) });
    if (result) {
      setDraft(pageDraft(result.page));
      setLinks(result.links.map(linkDraft));
    }
    setSaving(null);
    return Boolean(result);
  };
  const unsaved = useUnsavedChanges(dirty && canEdit, { description: "Your edits to this page haven't been saved.", onSave: () => save() });

  return (
    <EditorShell
      back={{ label: "Back", onClick: () => unsaved.guard(onBack) }}
      after={unsaved.dialog}
      title={
        <InlineTitleInput
          value={draft.title}
          onChange={(e) => set("title")(e.target.value)}
          aria-label="Page name"
          placeholder={brand.displayName || "Page name"}
          maxLength={120}
          disabled={disabled}
          className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
        />
      }
      status={record.status}
      statusMap={STATUS_MAP}
      badges={<span className="break-all text-xs text-text-tertiary">{url}</span>}
      actions={
        <>
          {canEdit ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Delete page"
              className="text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
              disabled={disabled}
              onClick={() => onDelete(record)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          ) : null}
          <Button variant="outline" size="icon" className={OUTLINE_BUTTON} aria-label="Show QR code" onClick={() => onShowQr(record)}>
            <QrCode className="h-4 w-4" />
          </Button>
          {published ? (
            <>
              <Button variant="outline" size="icon" className={OUTLINE_BUTTON} aria-label="Copy link" onClick={() => copyText(url, "Link copied.")}>
                <Copy className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" className={OUTLINE_BUTTON} asChild>
                <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Open page">
                  <ExternalLink className="h-4 w-4" />
                </a>
              </Button>
            </>
          ) : null}
          {canEdit ? (
            <>
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={disabled || !dirty} onClick={() => save()}>
                {saving === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
              </Button>
              <Button variant={published ? "outline" : "default"} className={published ? OUTLINE_BUTTON : undefined} disabled={disabled} onClick={() => save(published ? "draft" : "published")}>
                {saving === "status" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {published ? "Unpublish" : "Publish"}
              </Button>
            </>
          ) : null}
        </>
      }
      nav={NAV}
      defaultSection="links"
    >
      {({ active }) => (
        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            {active === "profile" ? (
              <SectionCard bare title="Profile" description="What people see first.">
                <div className="grid gap-4">
                  <Field label="Picture" hint={draft.avatarUrl ? undefined : "Your brand kit's icon is used until you choose one."}>
                    <div className="flex items-center gap-3">
                      <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-card text-text-tertiary">
                        {draft.avatarUrl || brand.iconUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={draft.avatarUrl || brand.iconUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <ImageIcon className="h-5 w-5" />
                        )}
                      </span>
                      <Button type="button" variant="outline" className={OUTLINE_BUTTON} disabled={disabled} onClick={() => setPicker(true)}>
                        Choose picture
                      </Button>
                      {draft.avatarUrl ? (
                        <Button type="button" variant="ghost" disabled={disabled} onClick={() => set("avatarUrl")("")}>
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                  <Field label="Name" htmlFor="be-title" hint={!draft.title && brand.displayName ? `Shows "${brand.displayName}" while this is empty.` : undefined}>
                    <Input id="be-title" maxLength={120} value={draft.title} onChange={(e) => set("title")(e.target.value)} disabled={disabled} placeholder={brand.displayName || "Your brand"} />
                  </Field>
                  <Field label="Text" htmlFor="be-bio">
                    <Textarea id="be-bio" rows={4} maxLength={500} value={draft.bio} onChange={(e) => set("bio")(e.target.value)} disabled={disabled} placeholder="What you do, in a sentence or two." />
                  </Field>
                  <Field
                    label="Page address"
                    htmlFor="be-slug"
                    hint={draft.slug !== record.slug && published ? "The old address stops working when you save. Update the link in your profiles and any printed QR codes." : `${baseUrl}/bio/${draft.slug || "your-name"}`}
                  >
                    <Input
                      id="be-slug"
                      maxLength={60}
                      value={draft.slug}
                      onChange={(e) => set("slug")(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))}
                      onBlur={() => set("slug")(slugify(draft.slug))}
                      disabled={disabled}
                    />
                  </Field>
                </div>
                <AssetPicker open={picker} onOpenChange={setPicker} projectId={projectId} onPick={(a) => set("avatarUrl")(a.url)} title="Choose a picture" />
              </SectionCard>
            ) : active === "design" ? (
              <SectionCard bare title="Design" description="How the page looks. The preview updates as you change it.">
                <SettingsList>
                  <SettingRow
                    title="Use your brand kit"
                    description="Your logo, colours, fonts and footer. Turn it off to pick colours for this page only."
                    checked={draft.theme.useBrandKit}
                    onCheckedChange={disabled ? undefined : setTheme("useBrandKit")}
                  />
                </SettingsList>
                {draft.theme.useBrandKit ? null : (
                  <div className="mt-5 grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
                    <ColorField label="Buttons" value={draft.theme.primaryColor} onChange={setTheme("primaryColor")} fallback="#18181b" inheritLabel="Default" disabled={disabled} />
                    <ColorField label="Background" value={draft.theme.backgroundColor} onChange={setTheme("backgroundColor")} fallback="#ffffff" inheritLabel="Light or dark, like the visitor's device" disabled={disabled} />
                    {isHexColor(draft.theme.backgroundColor) ? (
                      <ColorField label="Text" value={draft.theme.textColor} onChange={setTheme("textColor")} fallback="#18181b" inheritLabel="Black or white, whichever reads better" disabled={disabled} />
                    ) : null}
                  </div>
                )}
                <Field label="Button style" className="mt-5">
                  <SegmentedTabs
                    value={draft.theme.buttonStyle}
                    onChange={(v) => !disabled && setTheme("buttonStyle")(v)}
                    className="w-fit"
                    tabs={[
                      { value: "solid", label: "Filled" },
                      { value: "outline", label: "Outline" },
                    ]}
                  />
                </Field>
              </SectionCard>
            ) : (
              <LinksEditor links={links} clicksById={clicksById} onChange={setLinks} onRemove={(id) => setLinks((prev) => prev.filter((l) => l.id !== id))} disabled={disabled} />
            )}
          </div>
          <PhonePreview>
            <BioView page={draft} links={previewLinks} brand={brand} frame="preview" />
          </PhonePreview>
        </div>
      )}
    </EditorShell>
  );
}

export function LinkInBioScreen() {
  const { projectId, project } = useProject();
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const canEdit = useCan("campaign.social.edit");
  const { baseUrl } = useAcquisitionStatus(projectId);
  const [pages, setPages] = useState([]);
  const [links, setLinks] = useState([]);
  const [brandKit, setBrandKit] = useState(null);
  const [brandName, setBrandName] = useState("");
  const [userId, setUserId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [qrPage, setQrPage] = useState(null);

  useEffect(() => {
    let alive = true;
    Promise.all([listBioPages(projectId), listBioLinks(projectId), getBrandKit(projectId), getWorkspaceSettings(projectId), getUser()]).then(([pageRows, linkRows, kit, settings, user]) => {
      if (!alive) return;
      setPages(pageRows ?? []);
      setLinks(linkRows ?? []);
      setBrandKit(kit);
      setBrandName(settings?.general?.name || "");
      setUserId(user?.id || null);
      setFailed(!pageRows || !linkRows);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const reload = async () => {
    const [pageRows, linkRows] = await Promise.all([listBioPages(projectId), listBioLinks(projectId)]);
    if (pageRows) setPages(pageRows);
    if (linkRows) setLinks(linkRows);
    setFailed(!pageRows || !linkRows);
  };

  const brand = useMemo(() => resolveBrand(brandKit, { fallbackName: brandName || project?.name || "" }), [brandKit, brandName, project?.name]);
  const linksByPage = useMemo(() => {
    const map = new Map();
    for (const link of links) map.set(link.pageId, [...(map.get(link.pageId) || []), link]);
    return map;
  }, [links]);
  const linksOf = (id) => linksByPage.get(id) || [];
  const clicksOf = (id) => linksOf(id).reduce((s, l) => s + l.clicks, 0);
  const urlOf = (page) => `${baseUrl}/bio/${page.slug}`;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pages.filter((p) => (status === "all" || p.status === status) && (!q || `${p.title} ${p.slug}`.toLowerCase().includes(q)));
  }, [pages, query, status]);
  const pager = usePagination(filtered, { resetKey: `${query}|${status}` });

  const stats = useMemo(() => {
    const top = [...links].sort((a, b) => b.clicks - a.clicks)[0];
    return [
      { label: "Pages", value: formatNumber(pages.length), footer: `${pages.filter((p) => p.status === "published").length} published` },
      { label: "Links", value: formatNumber(links.length), footer: `${links.filter((l) => l.active).length} switched on` },
      { label: "Clicks", value: formatNumber(links.reduce((s, l) => s + l.clicks, 0)), footer: "On links you still have" },
      { label: "Most clicked", value: top?.clicks ? top.label || "Untitled" : "—", footer: top?.clicks ? `${formatNumber(top.clicks)} click${top.clicks === 1 ? "" : "s"}` : "No clicks yet" },
    ];
  }, [pages, links]);

  const handleCreate = async ({ title, slug }) => {
    const saved = await createBioPage(projectId, { title, slug, status: "draft", theme: { useBrandKit: true, buttonStyle: "solid" }, createdBy: userId });
    if (!saved) return null;
    setPages((prev) => [saved, ...prev]);
    openRecord(saved.id);
    return saved;
  };

  // Links go first, so a page is never published ahead of its own links.
  const handleSave = async (record, { page, links: nextLinks, removedIds }) => {
    if (page.slug !== record.slug && (await isSlugAvailable(projectId, page.slug, record.id)) === false) {
      toast.error(SLUG_TAKEN);
      return null;
    }
    const savedLinks = await saveBioLinks(projectId, record.id, nextLinks, removedIds);
    if (!savedLinks) {
      toast.error("Couldn't save the links. Nothing else was changed.");
      return null;
    }
    setLinks((prev) => [...prev.filter((l) => l.pageId !== record.id), ...savedLinks]);
    const savedPage = await updateBioPage(record.id, page);
    if (!savedPage) {
      toast.error(page.slug !== record.slug ? "The links were saved, but the page wasn't. Its new address may be taken." : "The links were saved, but the rest of the page wasn't. Try again.");
      return null;
    }
    setPages((prev) => prev.map((p) => (p.id === savedPage.id ? savedPage : p)));
    if (savedPage.status === record.status) toast.success(savedPage.status === "published" ? "Saved. Your page is updated." : "Page saved.");
    else toast.success(savedPage.status === "published" ? "Your page is live." : "Your page is offline.");
    return { page: savedPage, links: savedLinks };
  };

  const handleDelete = async (page) => {
    setDeleteTarget(null);
    const ok = await softDeleteBioPage(page.id);
    if (!ok) {
      toast.error("Couldn't delete the page.");
      return;
    }
    setPages((prev) => prev.filter((p) => p.id !== page.id));
    setLinks((prev) => prev.filter((l) => l.pageId !== page.id));
    if (page.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    toast.success("Page deleted.");
  };

  const dialogs = (
    <>
      <DeleteDialog target={deleteTarget} onCancel={() => setDeleteTarget(null)} onConfirm={handleDelete} />
      {qrPage ? <QrDialog key={`qr-${qrPage.id}`} page={qrPage} url={urlOf(qrPage)} onClose={() => setQrPage(null)} /> : null}
    </>
  );

  const open = pages.find((p) => p.id === recordId);
  if (open) {
    return (
      <>
        <BioEditor
          key={open.id}
          record={open}
          savedLinks={linksOf(open.id)}
          projectId={projectId}
          brand={brand}
          baseUrl={baseUrl}
          canEdit={canEdit}
          onBack={closeRecord}
          onSave={handleSave}
          onDelete={setDeleteTarget}
          onShowQr={setQrPage}
        />
        {dialogs}
      </>
    );
  }

  const filtersActive = Boolean(query) || status !== "all";
  const createButton = canEdit ? (
    <Button onClick={() => setCreateOpen(true)}>
      <Plus className="h-4 w-4" /> New page
    </Button>
  ) : null;

  const columns = [
    {
      key: "page",
      header: "Page",
      render: (p) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-foreground">{p.title || brand.displayName || p.slug}</span>
          <span className="truncate text-xs text-text-secondary">/bio/{p.slug}</span>
        </div>
      ),
    },
    { key: "status", header: "Status", render: (p) => <StatusPill status={p.status} map={STATUS_MAP} /> },
    { key: "links", header: "Links", align: "right", className: "tabular-nums", render: (p) => formatNumber(linksOf(p.id).length) },
    { key: "clicks", header: "Clicks", align: "right", className: "tabular-nums font-medium text-foreground", render: (p) => formatNumber(clicksOf(p.id)) },
    { key: "updated", header: "Updated", render: (p) => <span className="text-text-secondary">{formatDate(p.updatedAt)}</span> },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (p) => (
        <ActionMenu
          label={`Actions for ${p.title || p.slug}`}
          items={[
            { label: canEdit ? "Edit" : "Open", icon: FileText, onSelect: () => openRecord(p.id) },
            p.status === "published" && { label: "Copy link", icon: Copy, onSelect: () => copyText(urlOf(p), "Link copied.") },
            { label: "QR code", icon: QrCode, onSelect: () => setQrPage(p) },
            canEdit && { separator: true },
            canEdit && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(p) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Link in Bio" description="One page for all your links. Put its address in your social profiles and see what people click." actions={createButton} />
      <StatsBar stats={stats} />
      <Toolbar>
        <FilterDropdown value={status} onValueChange={setStatus} options={STATUS_FILTERS} />
        <SearchInput value={query} onChange={setQuery} placeholder="Search pages…" />
      </Toolbar>

      {loading ? (
        <LoadingArea panel size={48} label="Loading pages" />
      ) : failed ? (
        <div className="rounded-xl border border-border bg-surface-subtle">
          <EmptyState
            icon={Link2}
            title="Couldn't load your pages"
            description="Check your connection and try again."
            action={
              <Button variant="outline" className={OUTLINE_BUTTON} onClick={reload}>
                Try again
              </Button>
            }
          />
        </div>
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(p) => p.id}
            onRowClick={(p) => openRecord(p.id)}
            empty={
              <div className="rounded-xl border border-border bg-surface-subtle">
                <EmptyState
                  icon={Link2}
                  title={filtersActive ? "No matches" : "No pages yet"}
                  description={filtersActive ? "Try a different search or filter." : "Create a page, add your links and publish it."}
                  action={
                    filtersActive ? (
                      <Button
                        variant="outline"
                        className={OUTLINE_BUTTON}
                        onClick={() => {
                          setQuery("");
                          setStatus("all");
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : (
                      createButton
                    )
                  }
                />
              </div>
            }
          />
          <ListPagination {...pager} itemLabel="pages" />
        </div>
      )}

      <CreateDialog open={createOpen} onOpenChange={setCreateOpen} projectId={projectId} baseUrl={baseUrl} suggestion={brand.displayName} onCreate={handleCreate} />
      {dialogs}
    </MainScreenWrapper>
  );
}

export default LinkInBioScreen;
