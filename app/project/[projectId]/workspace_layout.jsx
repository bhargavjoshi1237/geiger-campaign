"use client";

import React, { Suspense, useLayoutEffect, useRef } from "react";
import { SidebarInset, SidebarProvider } from "@geiger/ui";
import { ProjectSidebar } from "@/components/internal/sidebar/projects/project_sidebar";
import { Topbar } from "@/components/internal/topbar/topbar";
import { ProjectProvider } from "@/context/project-context";
import { RbacProvider } from "@/context/rbac-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";

function WorkspaceShell({ children }) {
  // The active tab lives in the URL (path) so a refresh keeps the user in place.
  const { projectId, tab, setTab } = useWorkspaceUrl();
  const mainRef = useRef(null);

  // The scroll area outlives the screens in it, so each tab starts from the top.
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [projectId, tab]);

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
            <main ref={mainRef} className="flex-1 overflow-y-auto p-4 md:p-8 relative z-10 w-full min-w-0">
              {children}
            </main>
          </SidebarInset>
        </div>
      </SidebarProvider>
    </div>
  );
}

// Lives in the layout, not the page: a link to another tab remounts the [[...rest]] page, which would drop the loaded
// project and role and redraw the whole shell each time.
export default function ProjectWorkspaceLayout({ children }) {
  // useSearchParams / useParams (via useWorkspaceUrl) need a Suspense boundary.
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] w-full items-center justify-center bg-background" />
      }
    >
      <ProjectProvider>
        <RbacProvider>
          <WorkspaceShell>{children}</WorkspaceShell>
        </RbacProvider>
      </ProjectProvider>
    </Suspense>
  );
}
