"use client";

import React from "react";
import { ArrowDownToLine, ArrowUpFromLine, KeyRound, Webhook } from "lucide-react";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { CodeBlock } from "@/components/internal/screens/data/shared/code_block";
import { appBaseUrl, OUTLINE_BUTTON } from "@/components/internal/screens/data/shared/format";
import { useDataFormat } from "@/components/internal/screens/data/shared/use_data_format";
import { AppTile } from "./app_tile";
import { Button, SectionCard, SettingRow, SettingsList } from "@geiger/ui";

const GUIDES = {
  zapier: {
    out: ["In Zapier, start a Zap with Webhooks by Zapier and choose Catch Hook.", "Copy the address it shows.", "Here, open Webhooks, add a webhook with that address and choose the events.", "Send a test from the webhook. Zapier then knows which fields it can use."],
    in: ["Open API Keys and create a secret key that can write contacts or send events.", "In your Zap, add a Webhooks by Zapier step and choose Custom Request.", "Fill it in like the example below."],
  },
  make: {
    out: ["In Make, start a scenario with Webhooks and choose Custom webhook.", "Copy the address it shows.", "Here, open Webhooks, add a webhook with that address and choose the events.", "Send a test from the webhook. Make then knows which fields it can use."],
    in: ["Open API Keys and create a secret key that can write contacts or send events.", "In your scenario, add the HTTP module and choose Make a request.", "Fill it in like the example below."],
  },
};

const NAV = [
  { key: "out", label: "Events out", icon: ArrowUpFromLine, desc: "Start something there when something happens here." },
  { key: "in", label: "Data in", icon: ArrowDownToLine, desc: "Create contacts and events here from there." },
];

const Steps = ({ items }) => (
  <ol className="list-decimal space-y-1.5 pl-5 text-sm text-text-secondary">
    {items.map((step) => <li key={step}>{step}</li>)}
  </ol>
);

// Zapier and Make have no account to connect: they use our webhooks and API, so this explains both ways.
export function WebhookAppGuide({ app, status, statusMap, endpoints, onBack, onOpenTab, onOpenEndpoint }) {
  const { relativeTime } = useDataFormat();
  const guide = GUIDES[app.key];
  const example = `POST ${appBaseUrl()}/api/v1/contacts
Authorization: Bearer <your secret key>
Content-Type: application/json

{ "email": "jane@example.com", "first_name": "Jane", "tags": ["${app.key}"] }`;

  return (
    <EditorShell
      back={{ label: "Back", onClick: onBack }}
      title={
        <div className="flex min-w-0 items-center gap-3">
          <AppTile app={app} className="h-10 w-10 text-base" />
          <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground md:text-3xl">{app.name}</h1>
        </div>
      }
      status={status}
      statusMap={statusMap}
      meta={`${app.name} works through webhooks and an API key. There is no account to connect here.`}
      nav={NAV}
      defaultSection="out"
    >
      {({ active }) => (
        <>
          {active === "out" ? (
            <div className="space-y-6">
              <SectionCard bare title={`Send events to ${app.name}`} description="Takes about four steps.">
                <div className="space-y-4">
                  <Steps items={guide.out} />
                  <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => onOpenTab("Webhooks")}>
                    <Webhook className="h-4 w-4" /> Open Webhooks
                  </Button>
                </div>
              </SectionCard>
              {endpoints.length ? (
                <SectionCard bare title="In use" description={`Webhooks that point to ${app.name}.`}>
                  <SettingsList>
                    {endpoints.map((e) => (
                      <SettingRow
                        key={e.id}
                        title={e.description || <span className="break-all font-mono text-xs">{e.url}</span>}
                        description={`Last accepted: ${relativeTime(e.lastSuccessAt).toLowerCase()}`}
                        control={<Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={() => onOpenEndpoint(e.id)}>Open</Button>}
                      />
                    ))}
                  </SettingsList>
                </SectionCard>
              ) : null}
            </div>
          ) : null}

          {active === "in" ? (
            <SectionCard bare title={`Write data from ${app.name}`} description="Adds or updates a contact by email.">
              <div className="space-y-4">
                <Steps items={guide.in} />
                <CodeBlock code={example} label="Copy example" />
                <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => onOpenTab("API Keys")}>
                  <KeyRound className="h-4 w-4" /> Open API Keys
                </Button>
              </div>
            </SectionCard>
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export default WebhookAppGuide;
