"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Clock, Download, Eye, Loader2, MailCheck, MousePointerClick, Tags } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import {
  Button,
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
import { apiGet } from "@/lib/api/client";
import { RETENTION_OPTIONS } from "@/lib/settings/defaults";
import { useWorkspaceLocale } from "@/lib/settings/use_workspace_locale";
import { saveWorkspaceSettings } from "@/lib/supabase/workspace_settings";
import { getUser } from "@/lib/supabase/user";
import { saveBlob } from "../content/asset_editor";
import { ReadOnlyNotice, SaveChangesButton, StoredSettings, useSettingsForm } from "./settings_form";

const TITLE = "Advanced";
const DESCRIPTION = "Tracking, the default for new lists, how long activity is kept, and a copy of your data.";
const UTM_VALUE = /^[a-z0-9_.-]{0,60}$/i;

function toForm({ tracking, advanced }) {
  return {
    opens: tracking.opens,
    clicks: tracking.clicks,
    utmEnabled: Boolean(tracking.utm),
    utmSource: tracking.utm?.source || "",
    utmMedium: tracking.utm?.medium || "",
    doubleOptInDefault: advanced.doubleOptInDefault,
    retention: advanced.retentionMonths ? String(advanced.retentionMonths) : "forever",
  };
}

function validate(form) {
  if (form.utmEnabled && (!UTM_VALUE.test(form.utmSource.trim()) || !UTM_VALUE.test(form.utmMedium.trim()))) {
    return "UTM values can only use letters, numbers, dots, dashes and underscores.";
  }
  return null;
}

export function AdvancedSettingsScreen() {
  const { projectId } = useProject();
  return (
    <StoredSettings projectId={projectId} title={TITLE} description={DESCRIPTION}>
      {(settings) => <AdvancedForm projectId={projectId} initial={toForm(settings)} />}
    </StoredSettings>
  );
}

function AdvancedForm({ projectId, initial }) {
  const { can } = useRbac();
  const { number } = useWorkspaceLocale();
  const disabled = !can("campaign.settings.manage");
  const [exporting, setExporting] = useState(false);

  const { form, set, dirty, saving, save, leaveDialog } = useSettingsForm(initial, {
    onSave: async (values) => {
      const problem = validate(values);
      if (problem) return problem;
      const user = await getUser().catch(() => null);
      const saved = await saveWorkspaceSettings(
        projectId,
        {
          tracking: {
            opens: values.opens,
            clicks: values.clicks,
            utm: values.utmEnabled ? { enabled: true, source: values.utmSource.trim(), medium: values.utmMedium.trim() } : null,
          },
          advanced: {
            doubleOptInDefault: values.doubleOptInDefault,
            retentionMonths: values.retention === "forever" ? null : Number(values.retention),
          },
        },
        { createdBy: user?.id ?? null },
      );
      return saved ? true : "Couldn't save settings. Check your access and try again.";
    },
  });

  const exportData = async () => {
    setExporting(true);
    const res = await apiGet(`/api/projects/${projectId}/settings/export`);
    setExporting(false);
    if (!res.ok || !res.data) {
      toast.error(res.error || "Couldn't export the workspace.");
      return;
    }
    const manifest = res.data.manifest || [];
    const names = (tables) => tables.map((t) => t.table.replace(/_/g, " ")).join(", ");
    const failed = manifest.filter((t) => t.error);
    const cut = manifest.filter((t) => t.truncated);
    if (failed.length && failed.length === manifest.length) {
      toast.error("Couldn't read any of your data. Try again in a moment.");
      return;
    }
    saveBlob(new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" }), `campaign-export-${String(res.data.exportedAt || new Date().toISOString()).slice(0, 10)}.json`);
    const total = `Exported ${number(manifest.reduce((sum, t) => sum + (t.rows || 0), 0))} rows.`;
    const missing = [
      failed.length ? `Couldn't read: ${names(failed)}.` : "",
      cut.length ? `Only the first ${number(res.data.rowLimitPerTable)} rows of: ${names(cut)}.` : "",
    ].filter(Boolean);
    if (missing.length) toast.warning(`${total} The file is incomplete. ${missing.join(" ")}`, { duration: 12_000 });
    else toast.success(total);
  };

  return (
    <MainScreenWrapper>
      <ScreenHeader title={TITLE} description={DESCRIPTION} actions={<SaveChangesButton dirty={dirty} saving={saving} onClick={save} disabled={disabled} />} />

      <div className="space-y-6">
        {disabled ? <ReadOnlyNotice /> : null}

        <SectionCard title="Tracking" description="What campaign and automation emails measure. Applies to emails sent from now on.">
          <SettingsList>
            <SettingRow
              icon={Eye}
              title="Open tracking"
              description="Adds an invisible image to emails. Apple Mail opens it by itself, so real opens are lower than the number shown."
              control={<Switch checked={form.opens} onCheckedChange={set("opens")} disabled={disabled} aria-label="Open tracking" />}
            />
            <SettingRow
              icon={MousePointerClick}
              title="Click tracking"
              description="Sends links through Geiger first, to count clicks and connect them to sales."
              control={<Switch checked={form.clicks} onCheckedChange={set("clicks")} disabled={disabled} aria-label="Click tracking" />}
            />
            <SettingRow
              icon={Tags}
              title="UTM tags"
              description="Adds utm_source, utm_medium and utm_campaign to links in campaign emails, so other analytics tools know where a visit came from. Links that have them keep their own."
              control={<Switch checked={form.utmEnabled} onCheckedChange={set("utmEnabled")} disabled={disabled} aria-label="UTM tags" />}
            />
            {form.utmEnabled ? (
              <div className="grid max-w-lg gap-3 py-3.5 sm:grid-cols-2">
                <Field label="utm_source" htmlFor="adv-utm-source" hint="Empty uses “geiger”.">
                  <Input id="adv-utm-source" value={form.utmSource} onChange={(e) => set("utmSource")(e.target.value)} placeholder="geiger" disabled={disabled} />
                </Field>
                <Field label="utm_medium" htmlFor="adv-utm-medium" hint="Empty uses “email”.">
                  <Input id="adv-utm-medium" value={form.utmMedium} onChange={(e) => set("utmMedium")(e.target.value)} placeholder="email" disabled={disabled} />
                </Field>
              </div>
            ) : null}
          </SettingsList>
        </SectionCard>

        <SectionCard title="New lists">
          <SettingsList>
            <SettingRow
              icon={MailCheck}
              title="Ask people to confirm"
              description="New lists start with double opt-in on: people are subscribed only after they click a link in a confirmation email. You can change it per list."
              control={<Switch checked={form.doubleOptInDefault} onCheckedChange={set("doubleOptInDefault")} disabled={disabled} aria-label="Double opt-in for new lists" />}
            />
          </SettingsList>
        </SectionCard>

        <SectionCard title="Data">
          <SettingsList>
            <SettingRow
              icon={Clock}
              title="Keep activity for"
              description="Sent messages, opens, clicks and other events older than this disappear from reports, segments and exports. Contacts and campaigns stay. You can't bring them back here."
              control={
                <Select value={form.retention} onValueChange={set("retention")} disabled={disabled}>
                  <SelectTrigger className="w-40" aria-label="Keep activity for">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RETENTION_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            />
            <SettingRow
              icon={Download}
              title="Export workspace data"
              description="One JSON file with contacts, lists, segments, campaigns, messages, events, conversations, files, brand and settings. Passwords and keys are never included."
              control={
                <Button variant="outline" className="border-border bg-surface-card text-foreground hover:bg-surface-subtle" disabled={disabled || exporting} onClick={exportData}>
                  {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {exporting ? "Exporting…" : "Export"}
                </Button>
              }
            />
          </SettingsList>
        </SectionCard>
      </div>
      {leaveDialog}
    </MainScreenWrapper>
  );
}

export default AdvancedSettingsScreen;
