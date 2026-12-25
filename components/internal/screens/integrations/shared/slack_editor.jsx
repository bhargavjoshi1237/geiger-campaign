"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Activity, Link2, Loader2, Plug, Send, Unplug, Zap } from "lucide-react";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { OUTLINE_BUTTON } from "@/components/internal/screens/data/shared/format";
import { useDataFormat } from "@/components/internal/screens/data/shared/use_data_format";
import { slackUrlError } from "@/lib/integrations/slack";
import { DeliveryLog } from "./delivery_log";
import { EventPicker } from "./event_picker";
import { AppTile } from "./app_tile";
import { Button, EmptyState, Field, Input, SectionCard, SettingRow, SettingsList } from "@geiger/ui";

const DEFAULT_EVENTS = ["contact.created", "campaign.sent"];

const SLACK_NAV = [
  { key: "connection", label: "Connection", icon: Link2, desc: "The Slack channel we post to." },
  { key: "events", label: "Messages", icon: Zap, desc: "Which events post a message." },
  { key: "activity", label: "Activity", icon: Activity, desc: "What was posted and how Slack answered." },
];

const STEPS = [
  <>Open <span className="font-mono text-foreground">api.slack.com/apps</span> and create an app for your workspace.</>,
  <>Choose Incoming Webhooks, turn it on and add a new webhook.</>,
  <>Pick the channel, copy the webhook URL and paste it here.</>,
];

const ReadOut = ({ children }) => <span className="text-sm font-medium text-foreground">{children}</span>;

export function SlackEditor({ app, integration, statusMap, projectId, canEdit, busy, reloadKey, onBack, onConnect, onDisconnect, onTest, onSaveConfig }) {
  const { formatDate, relativeTime } = useDataFormat();
  const status = integration?.status || "disconnected";
  const connected = status !== "disconnected";
  const saved = { channel: integration?.config?.channel || "", events: integration?.config?.events?.length ? integration.config.events : DEFAULT_EVENTS };
  const [url, setUrl] = useState("");
  const [draft, setDraft] = useState(saved);
  const [replacing, setReplacing] = useState(false);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const urlError = url.trim() ? slackUrlError(url) : null;

  const connect = async () => {
    if (slackUrlError(url)) {
      toast.error(slackUrlError(url));
      return;
    }
    if (!draft.events.length) {
      toast.error("Choose at least one event under Messages.");
      return;
    }
    const next = { channel: draft.channel.trim(), events: draft.events };
    const ok = await onConnect({ webhookUrl: url.trim(), ...next });
    if (ok) {
      setDraft(next);
      setUrl("");
      setReplacing(false);
    }
  };

  const save = async () => {
    if (!draft.events.length) {
      toast.error("Choose at least one event.");
      return;
    }
    const next = { channel: draft.channel.trim(), events: draft.events };
    if (await onSaveConfig(integration, next)) setDraft(next);
  };

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Back", onClick: onBack }}
      title={
        <div className="flex min-w-0 items-center gap-3">
          <AppTile app={app} className="h-10 w-10 text-base" />
          <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground md:text-3xl">{app.name}</h1>
        </div>
      }
      status={status}
      statusMap={statusMap}
      actions={
        canEdit && connected ? (
          <>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => onTest(app)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => onDisconnect(app)}>
              <Unplug className="h-4 w-4" /> Disconnect
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || busy} onClick={save}>
              Save
            </Button>
          </>
        ) : null
      }
      nav={SLACK_NAV}
      defaultSection="connection"
    >
      {({ active }) => (
        <>
          {active === "connection" ? (
            <div className="space-y-6">
              {connected ? (
                <SectionCard bare title="Connected channel" description="Slack decides the channel when you create the webhook.">
                  <SettingsList>
                    <SettingRow
                      title="Channel name"
                      description="Only a label to remember which channel it is."
                      control={<Input value={draft.channel} disabled={!canEdit} maxLength={80} onChange={(e) => set("channel")(e.target.value)} placeholder="#marketing" aria-label="Channel name" className="w-48" />}
                    />
                    <SettingRow title="Connected" description="When the webhook URL was last saved." control={<ReadOut>{formatDate(integration.connectedAt)}</ReadOut>} />
                    <SettingRow title="Last message" description={integration.lastError || "The last message Slack accepted."} control={<ReadOut>{relativeTime(integration.lastSuccessAt)}</ReadOut>} />
                    {canEdit && !replacing ? (
                      <SettingRow
                        title="Webhook URL"
                        description="Kept private, so it can't be shown again. You can replace it."
                        control={<Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={() => setReplacing(true)}>Replace</Button>}
                      />
                    ) : null}
                  </SettingsList>
                </SectionCard>
              ) : null}

              {canEdit && (!connected || replacing) ? (
                <SectionCard bare title={connected ? "Replace the webhook URL" : "Connect a channel"} description="Slack gives you a private address for one channel. We post to it.">
                  <div className="grid gap-4">
                    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-text-secondary">
                      {STEPS.map((step, i) => <li key={i}>{step}</li>)}
                    </ol>
                    <Field label="Webhook URL" htmlFor="slack-url" hint={urlError ? <span className="text-red-600 dark:text-red-400">{urlError}</span> : "Stored privately and never shown again."}>
                      <Input id="slack-url" type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.slack.com/services/…" className="font-mono text-sm" />
                    </Field>
                    {!connected ? (
                      <Field label="Channel name" htmlFor="slack-channel" hint="Optional. Only a label.">
                        <Input id="slack-channel" value={draft.channel} maxLength={80} onChange={(e) => set("channel")(e.target.value)} placeholder="#marketing" />
                      </Field>
                    ) : null}
                    <div className="flex items-center gap-2">
                      <Button onClick={connect} disabled={!url.trim() || Boolean(urlError) || busy}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}
                        {connected ? "Replace and send test" : "Connect and send test"}
                      </Button>
                      {replacing ? <Button variant="ghost" onClick={() => setReplacing(false)}>Cancel</Button> : null}
                    </div>
                  </div>
                </SectionCard>
              ) : null}

              {!canEdit && !connected ? <p className="text-sm text-text-secondary">Slack isn&apos;t connected. Ask someone who manages integrations to set it up.</p> : null}
            </div>
          ) : null}

          {active === "events" ? (
            <SectionCard bare title="Post a message when" description={connected ? "Changes apply once you save." : "You can change this before or after connecting."}>
              <EventPicker value={draft.events} onChange={set("events")} disabled={!canEdit} idPrefix="slack" />
            </SectionCard>
          ) : null}

          {active === "activity" ? (
            integration ? (
              <SectionCard bare title="Messages" description="Messages Slack didn't accept are tried again, up to 10 times in all.">
                <DeliveryLog projectId={projectId} integrationId={integration.id} canEdit={canEdit && connected} reloadKey={reloadKey} />
              </SectionCard>
            ) : (
              <EmptyState icon={Activity} title="Nothing posted yet" description="Connect Slack to see its messages here." className="rounded-xl border border-border bg-surface-subtle" />
            )
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export default SlackEditor;
