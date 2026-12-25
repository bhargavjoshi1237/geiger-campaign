"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@geiger/ui";
import { guardLeaving } from "@/lib/workspace/leave_guard";

/**
 * Asks before unsaved edits are dropped: by the editor's Back button, a sidebar tab, search, another project or closing the browser tab.
 * Returns { guard, dialog }: run the editor's own way out through guard(go) and render dialog. onSave resolves truthy once saved.
 */
export function useUnsavedChanges(dirty, { description = "Your edits haven't been saved.", onSave } = {}) {
  const [next, setNext] = useState(null);
  const [saving, setSaving] = useState(false);
  const release = useRef(null);

  useEffect(() => {
    if (!dirty) return undefined;
    release.current = guardLeaving((go) => setNext(() => go));
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      release.current?.();
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  const leave = () => {
    release.current?.();
    setNext(null);
    next?.();
  };

  const saveAndLeave = async () => {
    setSaving(true);
    const saved = await onSave();
    setSaving(false);
    if (saved) leave();
    else setNext(null);
  };

  const dialog = (
    <Dialog open={Boolean(next)} onOpenChange={(open) => !open && !saving && setNext(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Discard unsaved changes?</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={() => setNext(null)}>
            Keep editing
          </Button>
          <Button variant="outline" className="border-border bg-surface-card hover:bg-surface-active" disabled={saving} onClick={leave}>
            Discard
          </Button>
          {onSave ? (
            <Button disabled={saving} onClick={saveAndLeave}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save and leave
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { guard: (go) => (dirty ? setNext(() => go) : go()), dialog };
}
