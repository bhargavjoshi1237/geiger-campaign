"use client";

import React, { useEffect, useMemo, useState } from "react";
import { FileText, Mail, User } from "lucide-react";
import { Topbar as SuiteTopbar, SidebarTrigger } from "@geiger/ui";
import { useRbac } from "@/context/rbac-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { isPlaygroundActive } from "@/lib/playground/mode";
import { canOpenTab, visibleLater, visibleNav } from "@/lib/workspace/nav";
import { MIN_SEARCH_LENGTH, cleanSearchTerm, searchRecords } from "@/lib/workspace/search";
import { NotificationsDropdown } from "./dialogue/notifications_dropdown";
import { ProfileDropdown } from "./dialogue/profile_dropdown";
import { ProjectSwitcher } from "./project_switcher";
import { SupabaseActivityLine } from "./supabase_activity_line";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || "";
// The Help Center belongs to geiger-dash at the domain root.
const HELP_HREF = "/help/campaign";
const SEARCH_DELAY = 200;

// Campaigns, contacts and templates matching the text typed in the search palette, as palette entries.
function useRecordResults(term) {
  const { projectId, openRecordInTab } = useWorkspaceUrl();
  const { can } = useRbac();
  const [found, setFound] = useState({ projectId: null, rows: null });

  const campaigns = canOpenTab("All Campaigns", can);
  const contacts = canOpenTab("Contacts", can);
  const query = cleanSearchTerm(term);
  const searching = Boolean(projectId) && query.length >= MIN_SEARCH_LENGTH;

  useEffect(() => {
    if (!searching) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      const rows = await searchRecords(projectId, query, { campaigns, contacts });
      if (alive) setFound({ projectId, rows });
    }, SEARCH_DELAY);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [searching, projectId, query, campaigns, contacts]);

  // Earlier results stay up while the next ones load; the palette filters them by the new text anyway.
  return useMemo(() => {
    if (!searching || !found.rows || found.projectId !== projectId) return [];
    const toEntry = (kind, icon, tab) => (row) => ({
      id: `${kind}/${row.id}`,
      title:
        row.name ||
        [row.first_name, row.last_name].filter(Boolean).join(" ") ||
        row.email ||
        row.phone ||
        `Untitled ${kind.toLowerCase()}`,
      group: kind,
      icon,
      keywords: [row.subject, row.email, row.phone].filter(Boolean).join(" "),
      onSelect: () => openRecordInTab(row.id, tab),
    });
    return [
      ...found.rows.campaigns.map(toEntry("Campaign", Mail, "All Campaigns")),
      ...found.rows.contacts.map(toEntry("Contact", User, "Contacts")),
      ...found.rows.templates.map(toEntry("Template", FileText, "Templates")),
    ];
  }, [searching, found, projectId, openRecordInTab]);
}

// The product name, with the project switcher beside it; below md the switcher sits in the sidebar instead.
function TopbarLabel() {
  return (
    <span className="flex items-center gap-1.5">
      Campaign
      <span className="hidden items-center gap-1 md:flex">
        <span className="font-normal text-text-tertiary" aria-hidden="true">
          /
        </span>
        <ProjectSwitcher />
      </span>
    </span>
  );
}

// Suite topbar from @geiger/ui, wired with this product's name + data-bound slots.
export function Topbar() {
  const { can } = useRbac();
  const { setTab } = useWorkspaceUrl();
  const [term, setTerm] = useState("");
  const records = useRecordResults(term);

  const nav = useMemo(() => visibleNav(can), [can]);
  const later = useMemo(
    () =>
      visibleLater(can).flatMap(({ section, items }) =>
        items.map((item) => ({
          id: `Later/${item.title}`,
          title: item.title,
          icon: item.icon,
          group: "Later",
          keywords: section,
          item,
        })),
      ),
    [can],
  );
  const searchItems = useMemo(() => [...records, ...later], [records, later]);

  // The shared palette keeps its text to itself, so it is read here as the change event bubbles out of its portal.
  const handleChange = (event) => {
    if (event.target.closest?.('[data-slot="command-palette"]')) setTerm(event.target.value);
  };

  return (
    <div className="contents" onChange={handleChange}>
      <SuiteTopbar
        label={<TopbarLabel />}
        logoSrc={`${BASE_PATH}/logo1.svg`}
        homeHref={BASE_PATH || "/"}
        helpHref={HELP_HREF}
        showHelp={!isPlaygroundActive()}
        searchPlaceholder="Search..."
        searchNav={nav}
        searchItems={searchItems}
        onSearchSelect={(item) => setTab(item.title)}
        searchRootGroupLabel="Workspace"
        searchRecentsKey="geiger:campaign:search-recents"
        sidebarTrigger={
          <SidebarTrigger className="md:hidden -ml-2 text-foreground" />
        }
        notifications={<NotificationsDropdown />}
        profile={<ProfileDropdown />}
        activity={<SupabaseActivityLine />}
      />
    </div>
  );
}
