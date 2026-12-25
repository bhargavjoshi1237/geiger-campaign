"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { KeyRound, Loader2, RefreshCw, Unplug } from "lucide-react";
import { Badge, Button, Field, Input, LoadingArea, SectionCard, SettingsList, SettingRow } from "@geiger/ui";
import { apiDelete, apiFetch, apiGet, apiPost } from "@/lib/api/client";
import { CUSTOM_EVENT_EXAMPLE, platformInfo } from "@/lib/commerce/platforms";
import { OUTLINE_BUTTON } from "../constants";
import { ConfirmDialog, CopyField } from "../commerce_ui";
import { useCommerceFormat } from "../use_commerce_format";
import { ApiConnectForm } from "./connect_form";

const pathFor = (projectId, storeId) => `/api/projects/${projectId}/commerce/stores/${storeId}/connection`;

// Shows a freshly generated secret once, with what to do with it.
function SecretReveal({ secret }) {
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3">
      <p className="text-xs font-medium text-amber-600 dark:text-amber-400">Copy this secret now. It isn&apos;t shown again.</p>
      <CopyField value={secret} label="Signing secret" />
    </div>
  );
}

export function TopicList({ topics }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {topics.map((t) => (
        <code key={t} className="rounded-md border border-border bg-surface-card px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
          {t}
        </code>
      ))}
    </div>
  );
}

// Generates (or, for Shopify, takes) the secret a hand-made webhook is signed with.
export function SecretSetup({ projectId, store, connection, onConnection, canEdit, compact = false }) {
  const info = platformInfo(store.platform);
  const [pasted, setPasted] = useState("");
  const [pending, setPending] = useState(false);
  const [revealed, setRevealed] = useState("");

  const submit = async () => {
    setPending(true);
    const res = await apiPost(pathFor(projectId, store.id), info.secretSource === "store" ? { secret: pasted.trim() } : {});
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setPasted("");
    setRevealed(res.data.secret || "");
    onConnection(res.data);
    toast.success(info.secretSource === "store" ? "Signing secret saved." : connection?.configured ? "Secret rotated." : "Signing secret generated.");
  };

  if (info.secretSource === "store") {
    return (
      <Field label="Shopify webhook signing secret" htmlFor={`secret-${store.id}`} hint="Shown in Shopify admin under Settings → Notifications → Webhooks.">
        <div className="flex items-center gap-2">
          <Input id={`secret-${store.id}`} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={connection?.configured ? `Replace •••• ${connection.hint}` : "Paste the secret"} className="font-mono text-xs" disabled={!canEdit} />
          <Button variant="outline" className={OUTLINE_BUTTON} disabled={!canEdit || pending || pasted.trim().length < 16} onClick={submit}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Save
          </Button>
        </div>
      </Field>
    );
  }

  return (
    <div className="space-y-3">
      {revealed ? <SecretReveal secret={revealed} /> : null}
      {!revealed && !compact ? (
        <p className="text-xs text-text-secondary">
          {connection?.configured
            ? "Rotating issues a new secret and stops accepting events signed with the old one."
            : "Generate the secret your store signs every request with."}
        </p>
      ) : null}
      {!revealed ? (
        <Button variant="outline" className={OUTLINE_BUTTON} disabled={!canEdit || pending} onClick={submit}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {connection?.configured ? "Rotate secret" : "Generate secret"}
        </Button>
      ) : null}
    </div>
  );
}

// Each reason once, with the webhooks it's about.
function webhookProblems(failed) {
  const reasons = new Map();
  for (const { topic, message } of failed) reasons.set(message, [...(reasons.get(message) || []), topic]);
  if (reasons.size === 1) return failed[0].message;
  return [...reasons].map(([message, topics]) => (topics.includes("all") ? message : `${topics.join(", ")}: ${message}`)).join(" ");
}

const NO_COUPONS = {
  shopify: "The app has no write_discounts scope, so create codes in Shopify yourself.",
  woocommerce: "The key can only read. In WooCommerce give it Read/Write permission, then connect again.",
};

// The connected state: which keys, which webhooks, and what couldn't be created.
export function ApiStatus({ connection }) {
  const { formatDateTime } = useCommerceFormat();
  const { api } = connection;
  const { topics, failed } = api.webhooks;
  return (
    <SettingsList>
      <SettingRow title="API keys" description={`${api.address} · key ending ${api.keyHint} · connected ${formatDateTime(api.connectedAt)}`} control={<Badge variant="success">Connected</Badge>} />
      <SettingRow
        title="Webhooks"
        description={
          failed.length
            ? webhookProblems(failed)
            : `${topics.length} created by Geiger, so new orders and changes arrive on their own.`
        }
        control={failed.length ? <Badge variant="warning">{topics.length ? "Some missing" : "Not created"}</Badge> : <Badge variant="success">Active</Badge>}
      />
      {api.customerDetails ? null : (
        <SettingRow
          title="Customer details"
          description="Shopify hides some names, emails or addresses from this app. In the app's settings allow protected customer data, then connect again."
          control={<Badge variant="warning">Limited</Badge>}
        />
      )}
      <SettingRow
        title="Coupon codes"
        description={api.canCreateCoupons ? "Geiger can create discount codes in this store." : NO_COUPONS[connection.platform]}
        control={<Badge variant={api.canCreateCoupons ? "success" : "neutral"}>{api.canCreateCoupons ? "Allowed" : "Off"}</Badge>}
      />
    </SettingsList>
  );
}

function ManualSetup({ projectId, store, connection, onConnection, canEdit }) {
  const { formatDateTime } = useCommerceFormat();
  const info = platformInfo(store.platform);
  return (
    <SectionCard bare title={store.platform === "custom" ? "Endpoint & secret" : "Set up by hand"} description={store.platform === "custom" ? "Post your store's events here, signed with the secret." : "For when you can't make API keys. New activity arrives, but history can't be imported this way."}>
      <div className="grid gap-5">
        <p className="text-sm text-text-secondary">{info.setup}</p>
        <Field label="Ingest URL" hint="Every webhook and event for this store is sent here.">
          <CopyField value={connection.ingestUrl} label="Ingest URL" />
        </Field>
        <Field label={store.platform === "custom" ? "Event types" : "Webhook topics"}>
          <TopicList topics={info.topics} />
        </Field>
        <SettingsList className="border-t border-border pt-4">
          <SettingRow
            title="Signing secret"
            description={
              connection.configured
                ? `Ends in ${connection.hint} · set ${formatDateTime(connection.rotatedAt)} · checked in ${connection.signatureHeader}`
                : "Not set. Every request is refused until it is."
            }
            control={connection.configured ? <Badge variant="success">Set</Badge> : <Badge variant="warning">Missing</Badge>}
          />
        </SettingsList>
        <SecretSetup projectId={projectId} store={store} connection={connection} onConnection={onConnection} canEdit={canEdit} />
        {store.platform === "custom" ? (
          <div className="space-y-2">
            <p className="text-xs text-text-secondary">
              Example body. Send one event, or up to 100 as <code className="font-mono">{"{ \"events\": [...] }"}</code>. Products and orders are matched on your ids, so sending twice is safe. To bring in past orders, send them the same way with their real <code className="font-mono">placed_at</code>: orders more than three days old start no automations.
            </p>
            <pre className="overflow-x-auto rounded-lg border border-border bg-surface-card p-3 font-mono text-[11px] leading-relaxed text-text-secondary">
              {JSON.stringify(CUSTOM_EVENT_EXAMPLE, null, 2)}
            </pre>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}

export function ConnectionSection({ projectId, store, canEdit, onStoreChanged }) {
  const [connection, setConnection] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [asking, setAsking] = useState(false);
  const [showManual, setShowManual] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGet(pathFor(projectId, store.id)).then((res) => {
      if (!alive) return;
      if (res.ok) setConnection(res.data);
      else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [projectId, store.id]);

  if (!connection && !error) return <LoadingArea size={40} label="Loading connection" panel />;
  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{error}</p>;

  const changed = (next) => {
    setConnection(next);
    onStoreChanged?.(store.id);
  };

  const checkWebhooks = async () => {
    setBusy("webhooks");
    const res = await apiFetch(pathFor(projectId, store.id), { method: "PUT", body: { action: "webhooks" } });
    setBusy("");
    if (!res.ok) return toast.error(res.error);
    changed(res.data);
    if (res.data.api.webhooks.failed.length) toast.warning("Some webhooks still couldn't be created.");
    else toast.success("All webhooks are in place.");
    return undefined;
  };

  const disconnect = async () => {
    setBusy("disconnect");
    const res = await apiDelete(pathFor(projectId, store.id));
    setBusy("");
    setAsking(false);
    if (!res.ok) return toast.error(res.error);
    changed(res.data);
    toast.success(res.data.webhooksRemoved ? "Keys forgotten and webhooks removed from the store." : "Keys forgotten. The store didn't answer, so remove its webhooks there.");
    return undefined;
  };

  const manual = <ManualSetup projectId={projectId} store={store} connection={connection} onConnection={changed} canEdit={canEdit} />;
  if (!connection.apiSupported) return manual;

  return (
    <div className="space-y-8">
      {connection.api ? (
        <SectionCard bare title="Connection" description="Geiger uses the store's API to keep webhooks in place and read its history.">
          <ApiStatus connection={connection} />
          {canEdit ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={Boolean(busy)} onClick={checkWebhooks}>
                {busy === "webhooks" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check webhooks
              </Button>
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={Boolean(busy)} onClick={() => setAsking(true)}>
                <Unplug className="h-4 w-4" /> Forget keys
              </Button>
            </div>
          ) : null}
        </SectionCard>
      ) : null}
      {!connection.api ? (
        <SectionCard bare title="Connect with API keys" description="Creates the webhooks for you and lets you import what the store already has.">
          {connection.reachable ? null : <p className="mb-4 text-xs text-amber-600 dark:text-amber-400">Geiger is running on an address your store can&apos;t reach, so webhooks can&apos;t be created here. Importing works.</p>}
          <ApiConnectForm projectId={projectId} store={store} onConnected={changed} canEdit={canEdit} />
        </SectionCard>
      ) : null}
      {connection.api ? null : showManual || connection.configured ? (
        manual
      ) : (
        <Button variant="ghost" className="text-muted-foreground" onClick={() => setShowManual(true)}>Can&apos;t make API keys? Set up by hand</Button>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Forget the store's keys"
        description="Geiger removes the webhooks it created and forgets the keys. New orders stop arriving until you connect again. What's already here stays."
        confirmLabel="Forget keys"
        icon={Unplug}
        pending={busy === "disconnect"}
        onConfirm={disconnect}
      />
    </div>
  );
}
