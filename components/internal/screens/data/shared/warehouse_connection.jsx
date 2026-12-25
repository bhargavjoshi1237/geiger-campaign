"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { KeyRound, Loader2 } from "lucide-react";
import { Button, Field, Input, SettingRow, SettingsList, Textarea } from "@geiger/ui";
import { apiFetch } from "@/lib/api/client";
import { OUTLINE_BUTTON } from "./format";

// What the customer has to set up on their side before the keys can be entered.
export function WarehouseSteps({ destination }) {
  return (
    <div className="rounded-lg border border-border bg-surface-card px-4 py-3">
      <p className="text-sm font-medium text-foreground">Do this in {destination.label} first</p>
      <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-text-secondary">
        {destination.steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
    </div>
  );
}

// Settings (`only="fields"`), keys (`only="secrets"`) or both. values: { config, credentials }.
export function WarehouseFields({ destination, source, values, onChange, only = "", disabled = false }) {
  const set = (group, key) => (e) => onChange({ ...values, [group]: { ...values[group], [key]: e.target.value } });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {only !== "secrets"
        ? destination.fields.map((f) => (
            <Field key={f.key} label={f.optional ? `${f.label} (optional)` : f.label} htmlFor={`wh-${f.key}`}>
              <Input id={`wh-${f.key}`} value={values.config[f.key] || ""} onChange={set("config", f.key)} disabled={disabled} placeholder={f.placeholderFor?.(source) || f.placeholder} className="font-mono text-sm" autoComplete="off" spellCheck={false} />
            </Field>
          ))
        : null}
      {only !== "fields"
        ? destination.secrets.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`wh-${f.key}`} hint={f.hint} className={f.multiline ? "sm:col-span-2" : undefined}>
              {f.multiline ? (
                <Textarea id={`wh-${f.key}`} rows={5} value={values.credentials[f.key] || ""} onChange={set("credentials", f.key)} disabled={disabled} placeholder={f.placeholder} className="font-mono text-xs" autoComplete="off" spellCheck={false} />
              ) : (
                <Input id={`wh-${f.key}`} type={f.password ? "password" : "text"} value={values.credentials[f.key] || ""} onChange={set("credentials", f.key)} disabled={disabled} placeholder={f.placeholder} className="font-mono text-sm" autoComplete="off" spellCheck={false} />
              )}
            </Field>
          ))
        : null}
    </div>
  );
}

// The first required box left empty, as a message, or "".
export function missingField(destination, values, { secrets = true } = {}) {
  const empty =
    destination.fields.find((f) => !f.optional && !String(values.config[f.key] || "").trim()) || (secrets ? destination.secrets.find((f) => !String(values.credentials[f.key] || "").trim()) : null);
  return empty ? `“${empty.label}” is still empty.` : "";
}

// Editor section: change where rows go or replace the keys. Both are tried out before anything is saved.
export function WarehouseConnection({ projectId, sync, destination, canEdit, onSaved }) {
  const [values, setValues] = useState({ config: sync.config, credentials: {} });
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);
  const moved = destination.fields.some((f) => (values.config[f.key] || "") !== (sync.config[f.key] || ""));

  const save = async () => {
    const problem = missingField(destination, values, { secrets: replacing });
    if (problem) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    const res = await apiFetch(`/api/projects/${projectId}/data/syncs/${sync.id}/connection`, {
      method: "PUT",
      body: { config: values.config, ...(replacing ? { credentials: values.credentials } : {}) },
    });
    setSaving(false);
    if (!res.ok) {
      toast.error(res.error || "Couldn't save the connection.");
      return;
    }
    const saved = onSaved(res.data.sync);
    setValues({ config: saved.config, credentials: {} });
    setReplacing(false);
    toast.success(res.data.restarted ? "Connection works. The next run sends every row to the new place." : "Connection works and is saved.");
  };

  return (
    <div className="space-y-5">
      <WarehouseFields destination={destination} source={sync.source} values={values} onChange={setValues} only={replacing ? "" : "fields"} disabled={!canEdit || saving} />
      <p className="text-xs text-text-secondary">{destination.result}</p>
      <SettingsList className="border-t border-border pt-4">
        <SettingRow
          icon={KeyRound}
          title="Key"
          description={sync.secretHint ? `${destination.keyLabel(sync.secretHint)}. It's stored encrypted and can't be read back.` : "No key is stored."}
          control={
            canEdit ? (
              <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={saving} onClick={() => { setReplacing((r) => !r); setValues((v) => ({ ...v, credentials: {} })); }}>
                {replacing ? "Keep the saved key" : "Replace key"}
              </Button>
            ) : null
          }
        />
      </SettingsList>
      {canEdit ? (
        <Button onClick={save} disabled={saving || (!moved && !replacing)}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {saving ? "Trying the connection…" : "Test and save"}
        </Button>
      ) : null}
    </div>
  );
}

export default WarehouseConnection;
