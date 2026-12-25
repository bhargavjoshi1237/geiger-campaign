"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { viewerZone } from "@/lib/settings/current_locale";
import { isValidEmail } from "@/lib/settings/defaults";
import { getBrandKit, saveBrandKit } from "@/lib/supabase/brand_kits";
import { getUser } from "@/lib/supabase/user";
import { getWorkspaceSettings, saveWorkspaceSettings } from "@/lib/supabase/workspace_settings";
import { BRAND_DEFAULTS, prepareBrandPatch } from "./brand";

// Shared editor state for the project's one brand (Content -> Brand Kit and Settings -> Branding edit the same
// records). Looks and wording live in brand_kits; who email is from lives in workspace_settings, where sending reads it.

const KIT_KEYS = Object.keys(BRAND_DEFAULTS).filter((key) => key !== "name");
const SENDER_KEYS = ["brandName", "senderName", "replyTo"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function toForm(kit, settings) {
  return {
    ...Object.fromEntries(KIT_KEYS.map((key) => [key, kit[key] ?? BRAND_DEFAULTS[key]])),
    brandName: settings.general.name,
    senderName: settings.sending.fromName,
    replyTo: settings.sending.replyTo || settings.sending.fromEmail,
  };
}

// Reads the settings again so a change made elsewhere since this page opened is kept.
async function saveSender(projectId, values, options) {
  const current = await getWorkspaceSettings(projectId);
  if (!current) return null;
  const patch = {};
  // Without a saved time zone the viewer's is stored, the one every screen already shows, not the UTC default.
  const timezone = current.timezoneSaved ? current.general.timezone : viewerZone();
  if ("brandName" in values) patch.general = { ...current.general, timezone, name: values.brandName.trim() };
  if ("senderName" in values || "replyTo" in values) {
    patch.sending = {
      ...current.sending,
      ...("senderName" in values ? { fromName: values.senderName.trim() } : {}),
      ...("replyTo" in values ? { replyTo: values.replyTo.trim().toLowerCase(), fromEmail: "" } : {}),
    };
  }
  return saveWorkspaceSettings(projectId, patch, options);
}

export function useBrandKit(projectId) {
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  // Without both records on screen nothing may be saved, or defaults would overwrite the real brand.
  const load = useCallback(
    () =>
      Promise.all([getBrandKit(projectId), getWorkspaceSettings(projectId)]).then(([kit, settings]) =>
        kit && settings ? toForm(kit, settings) : null,
      ),
    [projectId],
  );
  const show = useCallback((value) => {
    setFailed(!value);
    setSaved(value);
    setForm(value);
  }, []);

  useEffect(() => {
    if (!projectId) return undefined;
    let cancelled = false;
    load().then((value) => {
      if (!cancelled) show(value);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, load, show]);

  const retry = useCallback(async () => {
    setFailed(false);
    show(await load());
  }, [load, show]);

  const changed = useMemo(
    () => (form && saved ? [...KIT_KEYS, ...SENDER_KEYS].filter((key) => !same(form[key], saved[key])) : []),
    [form, saved],
  );

  const set = useCallback((key) => (value) => setForm((f) => ({ ...f, [key]: value })), []);

  const save = async () => {
    if (!changed.length || saving) return false;
    const pick = (keys) => Object.fromEntries(keys.filter((key) => changed.includes(key)).map((key) => [key, form[key]]));
    const sender = pick(SENDER_KEYS);
    const { patch, problem } = prepareBrandPatch(pick(KIT_KEYS));
    if (problem) {
      toast.error(problem);
      return false;
    }
    if (sender.replyTo?.trim() && !isValidEmail(sender.replyTo)) {
      toast.error("The reply address isn't a valid email.");
      return false;
    }

    setSaving(true);
    const user = await getUser().catch(() => null);
    const options = { createdBy: user?.id ?? null };
    const kit = Object.keys(patch).length ? await saveBrandKit(projectId, patch, options) : undefined;
    const settings = Object.keys(sender).length ? await saveSender(projectId, sender, options) : undefined;
    setSaving(false);

    // Only what the database confirmed counts as saved; the rest stays in the form to try again.
    const done = {
      ...(kit ? Object.fromEntries(Object.keys(patch).map((key) => [key, kit[key]])) : {}),
      ...(settings ? pickSaved(sender, settings) : {}),
    };
    setSaved((prev) => ({ ...prev, ...done }));
    setForm((prev) => ({ ...prev, ...done }));
    if (kit === null || settings === null) {
      toast.error(
        settings === null && kit
          ? "The brand was saved, but the sender wasn't. Changing it needs the “Manage settings” permission."
          : "Couldn't save the brand. Check your access and try again.",
      );
      return false;
    }
    toast.success("Brand saved.");
    return true;
  };

  return { form, set, dirty: changed.length > 0, saving, save, retry, loading: !form && !failed, failed };
}

function pickSaved(sender, settings) {
  const stored = { brandName: settings.general.name, senderName: settings.sending.fromName, replyTo: settings.sending.replyTo };
  return Object.fromEntries(Object.keys(sender).map((key) => [key, stored[key]]));
}
