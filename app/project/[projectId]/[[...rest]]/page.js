"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button, EmptyState, LoadingArea } from "@geiger/ui";
import { ComingSoonScreen } from "@/components/internal/screens/coming_soon";
import { getScreen } from "@/components/internal/screens/screen_registry";
import { NoProjects } from "@/components/internal/shared/no_projects";
import { ScreenBoundary } from "@/components/internal/shared/screen_boundary";
import { DEFAULT_TAB, useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject, pickDefaultProjectId } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { canOpenTab } from "@/lib/workspace/nav";
import { useWorkspaceLocale, useWorkspaceLocaleReady } from "@/lib/settings/use_workspace_locale";

// The active screen for the current tab, gated on the path's project resolving
// to one the user can reach. Keyed by project id so switching projects remounts
// the screen and it re-fetches its (now project-scoped) data from a clean slate;
// keyed by tab too, since tabs change without a new page and some share a screen.
function ScreenArea({ tab, Screen }) {
  const router = useRouter();
  const { project, projects, loading } = useProject();
  const { can, hasGrant, loading: accessLoading } = useRbac();
  const { recordId, setTab } = useWorkspaceUrl();
  useWorkspaceLocale(); // Draws the screen again when the date, number or currency settings change.
  const localeReady = useWorkspaceLocaleReady();

  // A stale or invalid id in the path → a project they can open.
  useEffect(() => {
    if (loading || project || projects.length === 0) return;
    const fallback = pickDefaultProjectId(projects);
    if (fallback) router.replace(`/project/${fallback}`);
  }, [loading, project, projects, router]);

  if (!loading && projects.length === 0) return <NoProjects />;
  // A first visit also waits for the role: until it exists, the app's own routes answer 403.
  if (loading || !project || accessLoading) return <LoadingArea label="Loading project" />;
  // The Overview lays out at zero and waits for the settings itself.
  if (!localeReady && tab !== DEFAULT_TAB) return <LoadingArea label="Loading project" />;

  // Advisory UI gate, for menu, Settings and Later tabs alike: a tab the role doesn't carry shows this instead.
  if (!hasGrant || !canOpenTab(tab, can)) {
    const canOverview = hasGrant && tab !== DEFAULT_TAB && canOpenTab(DEFAULT_TAB, can);
    return (
      <EmptyState
        icon={Lock}
        title={hasGrant ? `No access to ${tab}` : "No access to this project"}
        description={
          hasGrant
            ? "Your role doesn't include this section. Ask a workspace admin to update your role."
            : "You don't hold a role in this project yet. Ask a workspace admin to add you from Team & Roles."
        }
        action={
          canOverview ? (
            <Button variant="outline" onClick={() => setTab(DEFAULT_TAB)}>
              Go to Overview
            </Button>
          ) : null
        }
      />
    );
  }

  return (
    <div key={`${project.id}/${tab}`} className="h-full">
      <ScreenBoundary title={tab} place={`${tab}/${recordId || ""}`} onHome={tab === DEFAULT_TAB ? null : () => setTab(DEFAULT_TAB)}>
        {Screen ? <Screen /> : <ComingSoonScreen title={tab} />}
      </ScreenBoundary>
    </div>
  );
}

// Only the screen: the topbar, sidebar and providers live in the layout, so changing tabs never reloads them.
export default function ProjectWorkspacePage() {
  const { tab } = useWorkspaceUrl();
  return <ScreenArea tab={tab} Screen={getScreen(tab)} />;
}
