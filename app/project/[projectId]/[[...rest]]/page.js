"use client";

import React, { Suspense, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { ProjectSidebar } from "@/components/internal/sidebar/projects/project_sidebar";
import { Topbar } from "@/components/internal/topbar/topbar";
import {
  Button,
  EmptyState,
  LoadingArea,
  SidebarInset,
  SidebarProvider,
} from "@geiger/ui";
import { ComingSoonScreen } from "@/components/internal/screens/coming_soon";
import { getScreen } from "@/components/internal/screens/screen_registry";
import { NoProjects } from "@/components/internal/shared/no_projects";
import { ScreenBoundary } from "@/components/internal/shared/screen_boundary";
import { DEFAULT_TAB, useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import {
  ProjectProvider,
  useProject,
  pickDefaultProjectId,
} from "@/context/project-context";
import { RbacProvider, useRbac } from "@/context/rbac-context";
import { canOpenTab } from "@/lib/workspace/nav";
import { useWorkspaceLocale, useWorkspaceLocaleReady } from "@/lib/settings/use_workspace_locale";

// The active screen for the current tab, gated on the path's project resolving
// to one the user can reach. Keyed by project id so switching projects remounts
// the screen and it re-fetches its (now project-scoped) data from a clean slate.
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
  if (loading || !project || !localeReady || accessLoading) return <LoadingArea label="Loading project" />;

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
    <div key={project.id} className="h-full">
      <ScreenBoundary title={tab} place={`${tab}/${recordId || ""}`} onHome={tab === DEFAULT_TAB ? null : () => setTab(DEFAULT_TAB)}>
        {Screen ? <Screen /> : <ComingSoonScreen title={tab} />}
      </ScreenBoundary>
    </div>
  );
}

function WorkspaceContent() {
  // The active tab lives in the URL (path) so a refresh keeps the user in place.
  const { tab, setTab } = useWorkspaceUrl();
  const Screen = getScreen(tab);

  return (
    <div className="flex-col h-[100dvh] w-full bg-background text-foreground font-sans overflow-hidden selection:bg-surface-strong flex">
      <SidebarProvider
        className="flex-col !flex h-full min-w-0"
        style={{ flexDirection: "column" }}
      >
        <Topbar />
        <div className="flex flex-1 overflow-hidden relative">
          <ProjectSidebar activeTab={tab} onTabChange={setTab} />
          <SidebarInset className="flex-1 flex flex-col h-full bg-transparent overflow-hidden relative border-none">
            <div className="absolute top-0 right-0 w-[500px] h-[300px] bg-white/[0.02] blur-[120px] pointer-events-none rounded-full"></div>
            <main className="flex-1 overflow-y-auto p-4 md:p-8 relative z-10 w-full min-w-0">
              <ScreenArea tab={tab} Screen={Screen} />
            </main>
          </SidebarInset>
        </div>
      </SidebarProvider>
    </div>
  );
}

export default function ProjectWorkspacePage() {
  // useSearchParams / useParams (via useWorkspaceUrl, used by ProjectProvider)
  // need a Suspense boundary.
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] w-full items-center justify-center bg-background" />
      }
    >
      <ProjectProvider>
        <RbacProvider>
          <WorkspaceContent />
        </RbacProvider>
      </ProjectProvider>
    </Suspense>
  );
}
