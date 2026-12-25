"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Code2, Copy, Loader2, MessageCircle, MessagesSquare, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { ActionMenu, Button, DataTable, ScreenHeader, SegmentedTabs, StatusPill } from "@geiger/ui";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { useCan } from "@/context/rbac-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { createChatWidget, listChatWidgets, softDeleteChatWidget, updateChatWidget } from "@/lib/supabase/chat_widgets";
import { getUser } from "@/lib/supabase/user";
import {
  CHANNEL_MANAGE,
  DeleteConfirmDialog,
  ListEmptyState,
  OUTLINE_BUTTON,
  PRIMARY_BUTTON,
  SectionLoading,
  copyText,
  formatRelative,
  useChannelStatus,
  useNow,
} from "../channels/channels_kit";
import { businessHoursSummary } from "./business_hours_editor";
import { ChatWidgetEditor, WIDGET_STATUS_MAP } from "./chat_widget_editor";
import { InboxWorkspace } from "./inbox_kit";

// Live Chat: website chats in the shared inbox workspace, plus the widgets that start them (?section=widgets, ?section=widget-<id>).

const TITLE = "Live Chat";
const DESCRIPTION = "Talk to visitors on your website and set up the chat widget they use.";
const VIEWS = [
  { value: "chats", label: "Chats", icon: MessagesSquare },
  { value: "widgets", label: "Widget", icon: Code2 },
];

export function LiveChatScreen() {
  const { projectId, section, setSection } = useWorkspaceUrl();
  const canManage = useCan(CHANNEL_MANAGE);
  const { status } = useChannelStatus();
  const now = useNow();
  const [widgets, setWidgets] = useState([]);
  const [load, setLoad] = useState("loading");
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const pager = usePagination(widgets);

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    listChatWidgets(projectId).then((rows) => {
      if (!alive) return;
      setWidgets(rows ?? []);
      setLoad(rows ? "ready" : "failed");
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const embedScript = status?.urls?.embedScript || "";
  const openWidget = (id) => setSection(`widget-${id}`);

  const create = async () => {
    setCreating(true);
    const user = await getUser();
    const row = await createChatWidget(projectId, { name: widgets.length ? `Website chat ${widgets.length + 1}` : "Website chat", createdBy: user?.id ?? null });
    setCreating(false);
    if (!row) return toast.error("Couldn't create the chat widget.");
    setWidgets((prev) => [...prev, row]);
    openWidget(row.id);
    return undefined;
  };

  const save = async (widget, patch, message = "Widget saved.") => {
    const row = await updateChatWidget(widget.id, patch);
    if (!row) {
      toast.error("Couldn't save the widget.");
      return null;
    }
    setWidgets((prev) => prev.map((w) => (w.id === row.id ? row : w)));
    toast.success(message);
    return row;
  };

  const remove = async (widget) => {
    setDeleteTarget(null);
    if (!(await softDeleteChatWidget(widget.id))) return toast.error("Couldn't delete the widget.");
    setWidgets((prev) => prev.filter((w) => w.id !== widget.id));
    if (section !== "widgets") setSection("widgets");
    toast.success(`Deleted “${widget.name}”.`);
    return undefined;
  };

  const deleteDialog = (
    <DeleteConfirmDialog
      target={deleteTarget}
      title="Delete chat widget"
      name={deleteTarget?.name}
      description="The chat disappears from your website. Chats you already have stay here."
      onCancel={() => setDeleteTarget(null)}
      onConfirm={remove}
    />
  );

  const createButton = canManage ? (
    <Button className={PRIMARY_BUTTON} disabled={creating} onClick={create}>
      {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} New widget
    </Button>
  ) : null;

  const inWidgets = section.startsWith("widget");
  const tabs = (
    <div className="flex">
      <SegmentedTabs tabs={VIEWS} value={inWidgets ? "widgets" : "chats"} onChange={(view) => setSection(view === "widgets" ? "widgets" : null)} />
    </div>
  );

  if (!inWidgets) {
    const none = load === "ready" && !widgets.length;
    return (
      <InboxWorkspace
        title={TITLE}
        description={DESCRIPTION}
        channels={["chat"]}
        tabs={tabs}
        emptyTitle="No chats yet"
        emptyDescription={
          none ? "Create a chat widget and add it to your website. Visitor messages show up here." : "When a visitor writes in the chat on your website, the conversation shows up here."
        }
        emptyAction={
          none ? (
            createButton
          ) : widgets.length ? (
            <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => openWidget(widgets[0].id)}>
              <Code2 className="h-4 w-4" /> Open the widget
            </Button>
          ) : null
        }
      />
    );
  }

  const editing = widgets.find((w) => section === `widget-${w.id}`);
  if (editing) {
    return (
      <>
        <ChatWidgetEditor key={editing.id} widget={editing} embedScript={embedScript} canManage={canManage} now={now} onBack={() => setSection("widgets")} onSave={save} onDelete={setDeleteTarget} />
        {deleteDialog}
      </>
    );
  }

  const columns = [
    {
      key: "name",
      header: "Widget",
      render: (w) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground">
            <MessageCircle className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">{w.name}</p>
            <p className="truncate text-xs text-text-secondary">{w.appearance.title}</p>
          </div>
        </div>
      ),
    },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (w) => <StatusPill status={w.status} map={WIDGET_STATUS_MAP} /> },
    { key: "sites", header: "Websites", className: "text-muted-foreground", render: (w) => <span className="block max-w-56 truncate">{w.allowedDomains.length ? w.allowedDomains.join(", ") : "Any website"}</span> },
    { key: "hours", header: "Hours", className: "whitespace-nowrap text-muted-foreground", render: (w) => (w.businessHours.enabled ? businessHoursSummary(w.businessHours) : "Always open") },
    { key: "updated", header: "Updated", className: "whitespace-nowrap text-muted-foreground", render: (w) => formatRelative(w.updatedAt || w.createdAt, now) },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (w) => (
        <ActionMenu
          label={`Actions for ${w.name}`}
          items={[
            { label: canManage ? "Edit" : "View", icon: Pencil, onSelect: () => openWidget(w.id) },
            embedScript && { label: "Copy snippet", icon: Copy, onSelect: () => copyText(`<script src="${embedScript}" data-geiger-chat="${w.publicId}" async></script>`, "Snippet copied") },
            canManage && (w.status === "active"
              ? { label: "Pause", icon: Pause, onSelect: () => save(w, { status: "paused" }, "Paused. The chat button no longer shows on your website.") }
              : { label: "Turn on", icon: Play, onSelect: () => save(w, { status: "active" }, "The widget is on.") }),
            canManage && { separator: true },
            canManage && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(w) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title={TITLE} description={DESCRIPTION} actions={widgets.length ? createButton : null} />
      {tabs}
      {status && !status.server?.admin ? (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-600 dark:text-amber-400">
          Chats can&apos;t start yet: live chat isn&apos;t switched on for this workspace.
        </div>
      ) : null}
      {load === "loading" ? (
        <SectionLoading label="Loading chat widgets" />
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(w) => w.id}
            onRowClick={(w) => openWidget(w.id)}
            empty={
              <ListEmptyState
                icon={MessageCircle}
                title={load === "failed" ? "Couldn't load the chat widgets" : "No chat widget yet"}
                description={load === "failed" ? "Check your connection and refresh the page." : "Create one, choose how it looks, then paste one line of code on your website."}
                action={load === "failed" ? null : createButton}
              />
            }
          />
          <ListPagination {...pager} itemLabel="widgets" />
        </div>
      )}
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default LiveChatScreen;
