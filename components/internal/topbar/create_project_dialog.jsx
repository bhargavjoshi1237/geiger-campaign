"use client";

import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
} from "@geiger/ui";
import { useProject } from "@/context/project-context";

// Name field + submit state for a new project, shared by the dialog and the "no projects" page.
export function useCreateProject({ onCreated } = {}) {
  const { createProject } = useProject();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    if (!name.trim()) {
      toast.error("Give your project a name.");
      return;
    }
    setSaving(true);
    const { project, error } = await createProject(name);
    setSaving(false);
    if (!project) {
      toast.error(error || "Couldn't create the project.");
      return;
    }
    toast.success(`Created "${project.name}".`);
    setName("");
    onCreated?.(project);
  };

  return { name, setName, saving, submit };
}

// Names and creates a project, then switches to it.
export function CreateProjectDialog({ open, onOpenChange }) {
  const { name, setName, saving, submit } = useCreateProject({ onCreated: () => onOpenChange(false) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create project</DialogTitle>
          <DialogDescription>
            Each project keeps its own contacts, campaigns and settings. The other Geiger apps can open it too.
          </DialogDescription>
        </DialogHeader>
        <form
          id="create-project"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="Project name" htmlFor="project-name">
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Acme newsletter"
              maxLength={80}
              autoFocus
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="create-project" disabled={saving || !name.trim()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default CreateProjectDialog;
