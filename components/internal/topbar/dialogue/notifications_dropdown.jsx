"use client";

import React, { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import {
  AtSign,
  Bell,
  CheckCheck,
  ListChecks,
  MessageCircle,
  MessagesSquare,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  LogoLoading,
  SegmentedTabs,
  cn,
} from "@geiger/ui";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { listNotifications, markNotificationsRead } from "@/lib/workspace/notifications";

const FILTERS = [
  { label: "All", value: "all" },
  { label: "Unread", value: "unread" },
];

// Icon names the suite's apps write on a notification; anything else gets the bell.
const ICONS = { AtSign, ListChecks, MessageCircle, MessagesSquare, Send, ShieldAlert, ShieldCheck, UserCheck };

function timeAgo(value) {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? formatDistanceToNow(date, { addSuffix: true }) : "";
}

export function NotificationsDropdown() {
  const { projectId, openRecordInTab } = useWorkspaceUrl();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  // undefined while first loading, null when the read failed.
  const [notifications, setNotifications] = useState(undefined);

  // Read on arrival for the unread dot, and again each time the menu opens.
  useEffect(() => {
    let alive = true;
    listNotifications().then((rows) => {
      if (alive) setNotifications(rows);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const retry = async () => {
    setNotifications(undefined);
    setNotifications(await listNotifications());
  };

  const unread = (notifications || []).filter((n) => !n.read);
  const shown = filter === "unread" ? unread : notifications || [];

  const markRead = async (ids) => {
    if (!ids.length) return;
    const setRead = (read) =>
      setNotifications((prev) => (prev || []).map((n) => (ids.includes(n.id) ? { ...n, read } : n)));
    setRead(true);
    if (!(await markNotificationsRead(ids))) {
      setRead(false);
      toast.error("Couldn't mark that as read.");
    }
  };

  // Only a conversation in the open project has somewhere to go; the rest are just marked as read.
  const opensHere = (n) => Boolean(n.conversationId && n.projectId === projectId);
  const handleSelect = (n) => {
    if (!n.read) markRead([n.id]);
    if (!opensHere(n)) return;
    setOpen(false);
    openRecordInTab(n.conversationId, "Conversations");
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={unread.length ? `Notifications, ${unread.length} unread` : "Notifications"}
          className="relative flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <Bell className="h-[18px] w-[18px]" strokeWidth={2} />
          {unread.length ? (
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full border border-topbar-bg bg-foreground" aria-hidden="true" />
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="mt-1 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-background p-0"
      >
        <div className="flex flex-col gap-4 border-b border-border px-5 pb-4 pt-5">
          <div className="flex h-7 items-center justify-between">
            <h2 className="text-[15px] font-semibold text-foreground">Notifications</h2>
            {unread.length ? (
              <Button
                variant="ghost"
                size="sm"
                className="-mr-2 h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => markRead(unread.map((n) => n.id))}
              >
                <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
              </Button>
            ) : null}
          </div>
          <SegmentedTabs tabs={FILTERS} value={filter} onChange={setFilter} fullWidth />
        </div>

        <div className="max-h-[420px] overflow-y-auto pb-2">
          {notifications === undefined ? (
            <div className="flex justify-center px-4 py-12">
              <LogoLoading size={32} aria-label="Loading notifications" />
            </div>
          ) : notifications === null ? (
            <div className="px-4 py-10 text-center">
              <p className="text-[13px] text-text-secondary">Couldn&apos;t load your notifications.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
                Try again
              </Button>
            </div>
          ) : shown.length === 0 ? (
            <p className="px-4 py-12 text-center text-[13px] text-text-secondary">
              {filter === "unread" ? "You're all caught up." : "No notifications yet."}
            </p>
          ) : (
            shown.map((n) => {
              const Icon = ICONS[n.icon] || Bell;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleSelect(n)}
                  className={cn(
                    "relative flex w-full items-start gap-3 border-b border-border px-5 py-3.5 text-left transition-colors last:border-b-0 hover:bg-surface-card",
                    !n.read && "bg-surface-subtle",
                    n.read && !opensHere(n) && "cursor-default",
                  )}
                >
                  {!n.read ? (
                    <span className="absolute left-2 top-7 h-1.5 w-1.5 rounded-full bg-foreground" aria-label="Unread" />
                  ) : null}
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-card text-muted-foreground">
                    <Icon className="h-4 w-4" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-3">
                      <span className={cn("truncate text-[13px] font-medium", n.read ? "text-muted-foreground" : "text-foreground")}>
                        {n.title}
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-[11px] text-text-tertiary">{timeAgo(n.time)}</span>
                    </span>
                    {n.description ? (
                      <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{n.description}</span>
                    ) : null}
                    {n.quote ? (
                      <span className="mt-2 block rounded-lg border border-border bg-surface-card p-2.5 text-xs leading-relaxed text-muted-foreground">
                        {n.quote}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
