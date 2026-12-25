"use client";

import React, { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ProjectProvider,
  useProject,
  pickDefaultProjectId,
} from "@/context/project-context";
import { NoProjects } from "@/components/internal/shared/no_projects";
import { DEFAULT_TAB } from "@/lib/hooks/use-workspace-url";
import { slugToTab, tabToSlug } from "@/lib/workspace/tabs";
import { LoadingArea } from "@geiger/ui";

// Entry resolver for the project-scoped workspace. Opens the last-used (or first) project, on ?tab= when given;
// with no reachable projects it offers to create one.
function ProjectResolver() {
  const router = useRouter();
  const tab = slugToTab(useSearchParams().get("tab"));
  const { projects, loading } = useProject();
  const id = loading ? null : pickDefaultProjectId(projects);

  useEffect(() => {
    if (!id) return;
    router.replace(tab && tab !== DEFAULT_TAB ? `/project/${id}/${tabToSlug(tab)}` : `/project/${id}`);
  }, [id, tab, router]);

  return loading || id ? <LoadingArea label="Loading projects" className="h-full" /> : <NoProjects />;
}

export default function ProjectIndexPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] w-full items-center justify-center bg-background" />
      }
    >
      <ProjectProvider>
        <div className="h-[100dvh] w-full overflow-y-auto bg-background text-foreground">
          <ProjectResolver />
        </div>
      </ProjectProvider>
    </Suspense>
  );
}
