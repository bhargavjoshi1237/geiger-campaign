"use client";

import { createContext, useCallback, useContext } from "react";
import {
  useRouter,
  usePathname,
  useSearchParams,
  useParams,
} from "next/navigation";
import { leaveTo } from "@/lib/workspace/leave_guard";
import { tabToSlug, slugToTab } from "@/lib/workspace/tabs";

// Persistent workspace navigation, mirrored to the URL so a refresh (or a shared
// link) lands the user on the exact same place — the active project, sidebar
// tab, and any open record. Matches the suite pattern (Geiger Events / Flow): the
// project and tab live in the PATH, transient per-record selection stays in the
// query string.
//
// Schema:  /project/<uuid>/<tabSlug>?record=rec_123&section=details
//   - <uuid>    → active project (public.projects). Scopes all data.
//   - <tabSlug> → sidebar tab, lowercased with no spaces/caps
//                 ("All Campaigns" -> "allcampaigns"). The default tab (Overview)
//                 is omitted, so a bare /project/<uuid> is the Overview.
//   - record    → id of the open record in a list screen. None ⇒ omitted.
//   - section   → editor section inside a record. Default "overview" ⇒ omitted.
//
// Components reading this hook must sit under a <Suspense> boundary (required by
// `useSearchParams`); the project shell provides one.
export const DEFAULT_TAB = "Overview";
export const DEFAULT_SECTION = "overview";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || "";

// Lets a shell outside a /project/<id> route (the landing playground) serve this same API from React state.
export const WorkspaceUrlContext = createContext(null);

export function useWorkspaceUrl() {
  const override = useContext(WorkspaceUrlContext);
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams();
  const searchParams = useSearchParams();

  const projectId = params?.projectId || null;
  // The tab comes from the pathname: tab changes use pushState, which useParams doesn't follow.
  const parts = pathname.split("/").filter(Boolean);
  const tabSlug = parts[0] === "project" ? parts[2] : null;
  const tab = (tabSlug && slugToTab(tabSlug)) || DEFAULT_TAB;

  const recordId = searchParams.get("record") || null;
  const section = searchParams.get("section") || DEFAULT_SECTION;

  // Build the next URL from a partial patch. For each key: `undefined` keeps the
  // current value; an explicit value (incl. null) replaces it. Defaults and
  // empties drop from the URL so it stays clean.
  const buildUrl = useCallback(
    (next) => {
      const pid = next.project !== undefined ? next.project : projectId;
      if (!pid) return pathname; // no active project — nothing to navigate to
      const nextTab = next.tab !== undefined ? next.tab : tab;
      const slug = nextTab && nextTab !== DEFAULT_TAB ? tabToSlug(nextTab) : "";
      let path = `/project/${pid}`;
      if (slug) path += `/${slug}`;

      const qp = new URLSearchParams();
      const rc = next.record !== undefined ? next.record : recordId;
      const sec = next.section !== undefined ? next.section : section;
      if (rc) qp.set("record", rc);
      if (sec && sec !== DEFAULT_SECTION) qp.set("section", sec);

      const qs = qp.toString();
      return qs ? `${path}?${qs}` : path;
    },
    [projectId, tab, recordId, section, pathname],
  );

  const apply = useCallback(
    (next) => {
      const url = buildUrl(next);
      if (next.project !== undefined || !projectId) {
        router.push(url, { scroll: false });
        return;
      }
      // Every screen is already in the browser and loads its own data, so moving within a project skips the server.
      const href = `${BASE_PATH}${url}`;
      const { pathname: path, search } = window.location;
      if (href !== `${path}${search}`) window.history.pushState(null, "", href);
    },
    [router, buildUrl, projectId],
  );
  // Moves that close the open record; an editor with unsaved work asks first.
  const leave = useCallback((next) => leaveTo(() => apply(next)), [apply]);

  // Switching the active project resets any open record/section (their ids
  // belong to the previous project); the sidebar tab is kept.
  const setProject = useCallback(
    (id) => leave({ project: id, record: null, section: null }),
    [leave],
  );
  // Switching workspace tabs exits any open record/section.
  const setTab = useCallback(
    (next) => leave({ tab: next, record: null, section: null }),
    [leave],
  );
  // Opening a record keeps the tab but resets to its default section.
  const openRecord = useCallback(
    (id) => leave({ record: id, section: null }),
    [leave],
  );
  // Switch to another tab and open a record there in one navigation.
  const openRecordInTab = useCallback(
    (id, nextTab, nextSection = null) => leave({ tab: nextTab, record: id, section: nextSection }),
    [leave],
  );
  const closeRecord = useCallback(
    () => leave({ record: null, section: null }),
    [leave],
  );
  const setSection = useCallback((next) => apply({ section: next }), [apply]);

  if (override) return override;

  return {
    projectId,
    tab,
    recordId,
    section,
    setProject,
    setTab,
    openRecord,
    openRecordInTab,
    closeRecord,
    setSection,
  };
}
