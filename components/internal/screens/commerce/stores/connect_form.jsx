"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { KeyRound, Loader2 } from "lucide-react";
import { Button, Field, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@geiger/ui";
import { apiFetch } from "@/lib/api/client";
import { API_SETUP } from "@/lib/commerce/platforms";

// Asks for the store's API keys, says how to make them, and connects: the server checks the keys, saves them
// encrypted and creates the webhooks.
export function ApiConnectForm({ projectId, store, onConnected, canEdit = true, replacing = false }) {
  const ways = API_SETUP[store.platform] || [];
  const [method, setMethod] = useState(ways[0]?.method);
  const [form, setForm] = useState({ address: store.platform === "shopify" && !/\.myshopify\.com$/i.test(store.domain) ? "" : store.domain || "" });
  const [pending, setPending] = useState(false);
  const way = ways.find((w) => w.method === method) || ways[0];
  if (!way) return null;
  const ready = way.fields.every((f) => String(form[f.key] || "").trim());

  const submit = async () => {
    setPending(true);
    const values = Object.fromEntries(way.fields.map((f) => [f.key, String(form[f.key] || "").trim()]));
    const res = await apiFetch(`/api/projects/${projectId}/commerce/stores/${store.id}/connection`, { method: "PUT", body: { action: "connect", method, ...values } });
    setPending(false);
    if (!res.ok) return toast.error(res.error);
    setForm({ address: values.address });
    const failed = res.data.api?.webhooks?.failed?.length || 0;
    if (failed) toast.warning("Store connected, but some webhooks couldn't be created. See Connection.");
    else toast.success("Store connected and its webhooks created.");
    onConnected(res.data);
    return undefined;
  };

  return (
    <div className="grid gap-4">
      {ways.length > 1 ? (
        <Field label="Kind of app">
          <Select value={method} onValueChange={setMethod} disabled={!canEdit}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ways.map((w) => <SelectItem key={w.method} value={w.method}>{w.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      ) : null}
      <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-text-secondary">
        {way.steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      {way.fields.map((f) => (
        <Field key={f.key} label={f.label} htmlFor={`api-${f.key}`} hint={f.hint}>
          <Input
            id={`api-${f.key}`}
            type={f.secret ? "password" : "text"}
            autoComplete="off"
            value={form[f.key] || ""}
            onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
            placeholder={f.placeholder}
            className={f.secret || f.mono ? "font-mono text-xs" : undefined}
            disabled={!canEdit}
          />
        </Field>
      ))}
      <p className="text-xs text-text-tertiary">{way.note} The keys are stored encrypted and never shown again.</p>
      <div>
        <Button onClick={submit} disabled={!canEdit || pending || !ready}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} {replacing ? "Replace keys" : "Connect"}
        </Button>
      </div>
    </div>
  );
}
