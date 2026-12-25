"use client";

import React, { useState } from "react";
import { Gauge, Moon } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import {
  Field,
  Input,
  ScreenHeader,
  SectionCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  SettingsList,
  Switch,
} from "@geiger/ui";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { CURRENCY_OPTIONS, LOCALE_OPTIONS, TIMEZONE_OPTIONS, isValidEmail, isValidTime } from "@/lib/settings/defaults";
import { viewerZone } from "@/lib/settings/current_locale";
import { workspaceFormatters } from "@/lib/settings/locale";
import { saveWorkspaceSettings } from "@/lib/supabase/workspace_settings";
import { getUser } from "@/lib/supabase/user";
import { ReadOnlyNotice, SaveChangesButton, StoredSettings, useSettingsForm } from "./settings_form";

const TITLE = "General";
const DESCRIPTION = "Your workspace name, how dates and money are shown, and who your messages come from.";

function toForm({ general, sending, timezoneSaved }, projectName) {
  return {
    name: general.name || projectName || "",
    timezone: timezoneSaved ? general.timezone : viewerZone(),
    locale: general.locale,
    currency: general.currency,
    fromName: sending.fromName,
    // Workspaces saved before the shared sender kept their own address in fromEmail.
    replyTo: sending.replyTo || sending.fromEmail,
    quietEnabled: Boolean(sending.quietHours),
    quietStart: sending.quietHours?.start || "21:00",
    quietEnd: sending.quietHours?.end || "08:00",
    capEnabled: Boolean(sending.weeklyFrequencyCap),
    weeklyFrequencyCap: String(sending.weeklyFrequencyCap || 3),
  };
}

function validate(form) {
  if (!form.name.trim()) return "Give the workspace a name.";
  if (form.replyTo && !isValidEmail(form.replyTo)) return "The address for replies isn't a valid email.";
  if (form.quietEnabled && (!isValidTime(form.quietStart) || !isValidTime(form.quietEnd))) return "Quiet hours need a start and end time.";
  if (form.quietEnabled && form.quietStart === form.quietEnd) return "Quiet hours can't start and end at the same time.";
  const cap = Number(form.weeklyFrequencyCap);
  if (form.capEnabled && (!Number.isInteger(cap) || cap < 1 || cap > 50)) return "The weekly limit must be a whole number from 1 to 50.";
  return null;
}

export function GeneralSettingsScreen() {
  const { projectId, project } = useProject();
  return (
    <StoredSettings projectId={projectId} title={TITLE} description={DESCRIPTION}>
      {(settings) => <GeneralForm projectId={projectId} initial={toForm(settings, project?.name)} />}
    </StoredSettings>
  );
}

function GeneralForm({ projectId, initial }) {
  const { can } = useRbac();
  const disabled = !can("campaign.settings.manage");
  const [openedAt] = useState(() => new Date());

  const { form, set, dirty, saving, save, leaveDialog } = useSettingsForm(initial, {
    onSave: async (values) => {
      const problem = validate(values);
      if (problem) return problem;
      const user = await getUser().catch(() => null);
      const saved = await saveWorkspaceSettings(
        projectId,
        {
          general: { name: values.name.trim(), timezone: values.timezone, locale: values.locale, currency: values.currency },
          sending: {
            fromName: values.fromName.trim(),
            fromEmail: "",
            replyTo: values.replyTo.trim().toLowerCase(),
            quietHours: values.quietEnabled ? { start: values.quietStart, end: values.quietEnd } : null,
            weeklyFrequencyCap: values.capEnabled ? Number(values.weeklyFrequencyCap) : null,
          },
        },
        { createdBy: user?.id ?? null },
      );
      return saved ? true : "Couldn't save settings. Check your access and try again.";
    },
  });

  const timezones = TIMEZONE_OPTIONS.includes(form.timezone) ? TIMEZONE_OPTIONS : [form.timezone, ...TIMEZONE_OPTIONS];
  const preview = workspaceFormatters(form);

  return (
    <MainScreenWrapper>
      <ScreenHeader title={TITLE} description={DESCRIPTION} actions={<SaveChangesButton dirty={dirty} saving={saving} onClick={save} disabled={disabled} />} />

      <div className="space-y-6">
        {disabled ? <ReadOnlyNotice /> : null}

        <SectionCard title="Workspace" description="How the workspace is named and how dates, times and money are shown.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Workspace name" htmlFor="ws-name" hint="Also your brand name: shown in email footers and on hosted pages without a logo.">
              <Input id="ws-name" value={form.name} onChange={(e) => set("name")(e.target.value)} maxLength={80} disabled={disabled} />
            </Field>
            <Field label="Time zone" hint="Used for sending times, quiet hours and the dates you see.">
              <Select value={form.timezone} onValueChange={set("timezone")} disabled={disabled}>
                <SelectTrigger className="w-full" aria-label="Time zone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {timezones.map((tz) => (
                    <SelectItem key={tz} value={tz}>
                      {tz.replace(/_/g, " ")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Date and number format" hint="Changes how dates and numbers are written, not the language of the app.">
              <Select value={form.locale} onValueChange={set("locale")} disabled={disabled}>
                <SelectTrigger className="w-full" aria-label="Date and number format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LOCALE_OPTIONS.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Currency" hint="For amounts without a currency of their own. Nothing is converted.">
              <Select value={form.currency} onValueChange={set("currency")} disabled={disabled}>
                <SelectTrigger className="w-full" aria-label="Currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_OPTIONS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <p className="mt-4 border-t border-border pt-4 text-sm text-text-secondary">
            Example: <span className="text-foreground">{preview.dateTime(openedAt)}</span> and <span className="text-foreground">{preview.money(1234.5)}</span>
          </p>
        </SectionCard>

        <SectionCard title="Sending" description="Used when a campaign or automation doesn't set its own sender.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sender name" htmlFor="ws-from-name" hint="The name people see on your email. Empty uses the workspace name.">
              <Input id="ws-from-name" value={form.fromName} onChange={(e) => set("fromName")(e.target.value)} placeholder={form.name || "Your company"} maxLength={64} disabled={disabled} />
            </Field>
            <Field label="Replies go to" htmlFor="ws-reply-to" hint="Your own address. Answers to your emails arrive there.">
              <Input id="ws-reply-to" type="email" value={form.replyTo} onChange={(e) => set("replyTo")(e.target.value)} placeholder="hello@yourdomain.com" disabled={disabled} />
            </Field>
          </div>
          <p className="mt-4 text-xs text-text-secondary">
            Email leaves from a shared Geiger address with your name on it, because sending from your own domain isn&apos;t available yet. Settings, Branding shows the same name and address.
          </p>

          <SettingsList className="mt-5 border-t border-border pt-4">
            <SettingRow
              icon={Moon}
              title="Quiet hours"
              description="Campaign and automation messages due inside this window wait until it ends, in each contact's own time zone when it's known."
              control={<Switch checked={form.quietEnabled} onCheckedChange={set("quietEnabled")} disabled={disabled} aria-label="Quiet hours" />}
            />
            {form.quietEnabled ? (
              <div className="grid max-w-sm grid-cols-2 gap-3 py-3.5">
                <Field label="From" htmlFor="ws-quiet-start">
                  <Input id="ws-quiet-start" type="time" value={form.quietStart} onChange={(e) => set("quietStart")(e.target.value)} disabled={disabled} />
                </Field>
                <Field label="Until" htmlFor="ws-quiet-end">
                  <Input id="ws-quiet-end" type="time" value={form.quietEnd} onChange={(e) => set("quietEnd")(e.target.value)} disabled={disabled} />
                </Field>
              </div>
            ) : null}
            <SettingRow
              icon={Gauge}
              title="Weekly limit per contact"
              description="Contacts who already got this many marketing messages in the last 7 days are skipped by campaigns and automations."
              control={
                <div className="flex items-center gap-3">
                  {form.capEnabled ? (
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={form.weeklyFrequencyCap}
                      onChange={(e) => set("weeklyFrequencyCap")(e.target.value)}
                      aria-label="Messages per week"
                      className="h-8 w-20 tabular-nums"
                      disabled={disabled}
                    />
                  ) : null}
                  <Switch checked={form.capEnabled} onCheckedChange={set("capEnabled")} disabled={disabled} aria-label="Weekly limit per contact" />
                </div>
              }
            />
          </SettingsList>
        </SectionCard>
      </div>
      {leaveDialog}
    </MainScreenWrapper>
  );
}

export default GeneralSettingsScreen;
