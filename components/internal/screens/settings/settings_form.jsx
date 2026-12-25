"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Lock, TriangleAlert } from "lucide-react";
import { Button, EmptyState, LoadingArea, ScreenHeader } from "@geiger/ui";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { useUnsavedChanges } from "@/components/internal/shared/unsaved_changes";
import { getWorkspaceSettings } from "@/lib/supabase/workspace_settings";

// Settings form state: a saved snapshot vs the live form, so Save Changes is enabled only when dirty.
// onSave(form) persists it and returns true, an error message to show, or false; `reset(values)` loads
// fetched values as the new saved snapshot. save() resolves true once saved; render `leaveDialog` for the unsaved-edits question.
export function useSettingsForm(initial, { onSave }) {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);

  // Curried updater: set("name")(value).
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  const reset = useCallback((values) => {
    setForm(values);
    setSaved(values);
  }, []);

  const save = async () => {
    const snapshot = form;
    setSaving(true);
    const result = await onSave(snapshot);
    setSaving(false);
    if (result !== true) {
      toast.error(typeof result === "string" ? result : "Couldn't save settings.");
      return false;
    }
    setSaved(snapshot);
    toast.success("Settings saved.");
    return true;
  };

  const { dialog: leaveDialog } = useUnsavedChanges(dirty, { description: "Your changes to these settings haven't been saved.", onSave: save });

  return { form, set, setForm, dirty, saving, save, reset, leaveDialog };
}

// Reads the project's settings, then renders children(settings). A failed read never shows the form: its defaults
// would look like the real settings and could be saved over them.
export function StoredSettings({ projectId, title, description, children }) {
  const [settings, setSettings] = useState(undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    getWorkspaceSettings(projectId).then((stored) => alive && setSettings(stored));
    return () => {
      alive = false;
    };
  }, [projectId, attempt]);

  if (settings) return children(settings);
  return (
    <MainScreenWrapper>
      <ScreenHeader title={title} description={description} />
      {settings === undefined ? (
        <LoadingArea size={48} label="Loading settings" />
      ) : (
        <EmptyState
          icon={TriangleAlert}
          title="Couldn't load your settings"
          description="Nothing was changed. Check your connection and try again."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSettings(undefined);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          }
        />
      )}
    </MainScreenWrapper>
  );
}

export function ReadOnlyNotice() {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-subtle px-4 py-3 text-sm text-text-secondary">
      <Lock className="h-4 w-4 shrink-0" /> You can view these settings; changing them needs the “Manage settings” permission.
    </div>
  );
}

// The ScreenHeader primary action shared by every settings screen.
export function SaveChangesButton({ dirty, saving, onClick, disabled = false }) {
  return (
    <Button
      className="bg-primary text-primary-foreground hover:bg-primary/90"
      disabled={!dirty || saving || disabled}
      onClick={onClick}
    >
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      {saving ? "Saving…" : "Save Changes"}
    </Button>
  );
}
