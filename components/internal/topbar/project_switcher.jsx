"use client";

import React, { useState } from "react";
import { Check, ChevronsUpDown, Loader2, Plus } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@geiger/ui";
import { useOptionalProject } from "@/context/project-context";
import { CreateProjectDialog } from "./create_project_dialog";

const ITEM = "cursor-pointer gap-2 text-muted-foreground focus:bg-surface-hover focus:text-foreground";

// The open project's name, a menu to switch to another one, and "New project".
export function ProjectSwitcher({ className }) {
  const context = useOptionalProject();
  const [createOpen, setCreateOpen] = useState(false);

  if (!context) return null;
  const { project, projects, loading, setActiveProject } = context;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            disabled={loading}
            aria-label={project ? `Project: ${project.name}. Switch project` : "Choose a project"}
            className={cn("h-8 min-w-0 gap-1.5 px-2 text-sm font-medium text-foreground hover:bg-surface-hover", className)}
          >
            <span className="max-w-[140px] truncate lg:max-w-[200px]">
              {loading ? "Loading…" : project?.name || "Choose a project"}
            </span>
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64 border-border bg-surface-subtle shadow-xl">
          <DropdownMenuLabel className="text-xs font-medium text-text-tertiary">Projects</DropdownMenuLabel>
          <div className="max-h-72 overflow-y-auto">
            {projects.map((p) => (
              <DropdownMenuItem key={p.id} className={ITEM} onSelect={() => p.id !== project?.id && setActiveProject(p.id)}>
                <Check className={cn("h-4 w-4 shrink-0", p.id === project?.id ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{p.name || "Untitled project"}</span>
              </DropdownMenuItem>
            ))}
            {projects.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">No projects yet.</p> : null}
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={ITEM} onSelect={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 shrink-0" /> New project
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
    </>
  );
}

export default ProjectSwitcher;
