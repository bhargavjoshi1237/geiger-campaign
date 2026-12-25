"use client";

import React, { useMemo } from "react";
import { Field, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@geiger/ui";

import { draftFromTemplate, languageLabel, renderTemplatePreview, variableCount } from "@/lib/channels/whatsapp_templates";

const NONE = "__none";
const list = (v) => (Array.isArray(v) ? v : []);
const places = (n) => Array.from({ length: n }, (_, i) => i);

// Picks an approved WhatsApp template and fills in its variables, for campaigns and automation steps.
// `value` is { id, name, language, variables: { header, body, buttons } } or null for a plain message.
export function WhatsAppTemplateFields({ value, onChange, templates, disabled = false }) {
  const approved = useMemo(() => list(templates).filter((t) => t.status === "approved" && t.category !== "authentication"), [templates]);
  // Steps once kept only a typed name, so match on that too.
  const template = approved.find((t) => t.id === value?.id) || approved.find((t) => !value?.id && t.name === value?.name) || null;
  const draft = useMemo(() => (template ? draftFromTemplate(template) : null), [template]);
  const variables = value?.variables || {};
  const setVariables = (patch) => onChange({ ...value, id: template.id, name: template.name, language: template.language, variables: { ...variables, ...patch } });
  const setPlace = (key, i, text) => {
    const next = [...list(variables[key])];
    next[i] = text;
    setVariables({ [key]: Array.from(next, (v) => v ?? "") });
  };

  const choose = (id) => {
    const picked = approved.find((t) => t.id === id);
    onChange(picked ? { id: picked.id, name: picked.name, language: picked.language, variables: {} } : null);
  };

  const missing = Boolean(value?.id || value?.name) && !template && Array.isArray(templates);
  const preview = draft ? renderTemplatePreview({ ...draft, headerSamples: list(variables.header), bodySamples: list(variables.body) }) : null;
  const buttons = draft ? draft.buttons.map((b, index) => ({ ...b, index })).filter((b) => b.type === "url" && variableCount(b.url)) : [];

  return (
    <div className="space-y-4">
      <Field
        label="Template"
        hint={approved.length ? "WhatsApp delivers templates at any time. Without one, it only delivers within 24 hours of the contact's last message." : "No approved template yet. Create one in Channels → WhatsApp and wait for WhatsApp to approve it."}
      >
        <Select value={template?.id || NONE} onValueChange={(v) => choose(v === NONE ? null : v)} disabled={disabled || !approved.length}>
          <SelectTrigger className="w-full" aria-label="WhatsApp template">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No template, write a message</SelectItem>
            {approved.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name} · {languageLabel(t.language)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {missing ? <p className="text-xs text-red-600 dark:text-red-400">The template “{value.name || "chosen earlier"}” no longer exists or isn&apos;t approved. Choose another one.</p> : null}

      {draft ? (
        <>
          {places(draft.headerType === "text" ? variableCount(draft.headerText) : 0).map((i) => (
            <Field key={`header-${i}`} label="Header variable">
              <Input value={list(variables.header)[i] || ""} onChange={(e) => setPlace("header", i, e.target.value)} placeholder={draft.headerSamples?.[i] || ""} disabled={disabled} />
            </Field>
          ))}
          {places(variableCount(draft.body)).map((i) => (
            <Field key={`body-${i}`} label={`Text for {{${i + 1}}}`} hint={i === 0 ? "Merge tags work here, for example {{first_name|there}}." : undefined}>
              <Input value={list(variables.body)[i] || ""} onChange={(e) => setPlace("body", i, e.target.value)} placeholder={draft.bodySamples?.[i] || ""} disabled={disabled} />
            </Field>
          ))}
          {buttons.map((b) => (
            <Field key={`button-${b.index}`} label={`End of the link on “${b.text}”`}>
              <Input
                value={variables.buttons?.[b.index] || ""}
                onChange={(e) => setVariables({ buttons: { ...(variables.buttons || {}), [b.index]: e.target.value } })}
                placeholder={b.urlSample}
                disabled={disabled}
              />
            </Field>
          ))}
          <div className="rounded-lg border border-border bg-surface-card p-3 text-sm">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">Preview</p>
            {preview.header ? <p className="mb-1 font-medium text-foreground">{preview.header}</p> : null}
            <p className="whitespace-pre-wrap text-foreground">{preview.body}</p>
            {preview.footer ? <p className="mt-1 text-xs text-text-secondary">{preview.footer}</p> : null}
            {preview.buttons.length ? <p className="mt-2 text-xs text-text-secondary">{preview.buttons.map((b) => b.text).join(" · ")}</p> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

export default WhatsAppTemplateFields;
