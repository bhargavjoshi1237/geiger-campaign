"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Clock, Code2, Loader2, MessageCircle, Palette, Trash2, X } from "lucide-react";
import {
  Button,
  Field,
  InlineTitleInput,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  SettingsList,
  Switch,
  Textarea,
  cn,
} from "@geiger/ui";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { websiteHost } from "@/lib/supabase/chat_widgets";
import { CodeBlock, DANGER_ICON_BUTTON, PRIMARY_BUTTON, formatRelative } from "../channels/channels_kit";
import { BusinessHoursEditor } from "./business_hours_editor";

// One website chat widget: how it looks, when you're open, and the snippet that puts it on a site.

export const WIDGET_STATUS_MAP = {
  active: { label: "On", variant: "success" },
  paused: { label: "Paused", variant: "neutral" },
};

const NAV = [
  { key: "look", label: "Look and greeting", desc: "What visitors see on your website.", icon: Palette },
  { key: "hours", label: "Hours", desc: "When someone is there to answer, and what visitors see when nobody is.", icon: Clock },
  { key: "install", label: "Install", desc: "Paste the snippet once, just before </body>, on every page that should have the chat.", icon: Code2 },
];

const POSITIONS = [
  { value: "bottom-right", label: "Bottom right" },
  { value: "bottom-left", label: "Bottom left" },
];

// `fallback` is what public/embed/v1.js shows when the message is left empty.
const OFFLINE_MODES = [
  { value: "email_capture", label: "Ask for an email and a message", fallback: "Leave a message and we'll reply by email." },
  { value: "message", label: "Only show a message", fallback: "We're not available right now. Please try again later." },
  { value: "hide", label: "Hide the chat button", fallback: "" },
];

const HEX = /^#[0-9a-f]{6}$/i;
const HOST = /^(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]+$|^localhost$/;

const pick = (w) => ({
  name: w.name,
  status: w.status,
  appearance: { position: w.appearance.position, color: w.appearance.color, title: w.appearance.title, launcherLabel: w.appearance.launcherLabel },
  greeting: w.greeting,
  requireEmail: w.requireEmail,
  offline: w.offline,
  businessHours: w.businessHours,
  websites: w.allowedDomains.join("\n"),
});

const toHosts = (text) => [...new Set(text.split(/[\s,]+/).map(websiteHost).filter(Boolean))];

// Same rule as textOn() in public/embed/v1.js: white only where it reads clearly.
function textOn(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05) >= 4.5 ? "#ffffff" : "#111111";
}

// A picture of the widget on a white page, in the widget's own fixed colours.
function WidgetPreview({ draft, away }) {
  const color = HEX.test(draft.appearance.color) ? draft.appearance.color : "#111827";
  const paint = { backgroundColor: color, color: textOn(color) };
  const mode = OFFLINE_MODES.find((m) => m.value === draft.offline.mode) || OFFLINE_MODES[0];
  if (away && mode.value === "hide") {
    return <div className="flex h-40 items-center justify-center rounded-xl border border-border bg-white px-6 text-center text-sm text-neutral-600">No chat button while you&apos;re closed.</div>;
  }
  return (
    <div className="space-y-3 rounded-xl border border-border bg-white p-4 text-sm text-neutral-900" aria-hidden="true">
      <div className="overflow-hidden rounded-2xl border border-neutral-200">
        <div className="flex items-center gap-2 px-4 py-3" style={paint}>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{draft.appearance.title || "Chat with us"}</p>
            {away ? <p className="text-xs">We&apos;re away right now</p> : null}
          </div>
          <X className="h-4 w-4 shrink-0" />
        </div>
        <div className="min-h-32 space-y-2 p-4">
          {draft.greeting ? <p className="w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-bl-md bg-neutral-100 px-3 py-2">{draft.greeting}</p> : null}
        </div>
        <div className="space-y-2 border-t border-neutral-200 p-3">
          {away ? <p className="whitespace-pre-wrap break-words rounded-lg bg-neutral-100 px-3 py-2 text-xs">{draft.offline.message || mode.fallback}</p> : null}
          {away && mode.value === "email_capture" ? ["Name (optional)", "Email", "Message"].map((label) => (
            <div key={label} className="rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-500">{label}</div>
          )) : null}
          {!away && draft.requireEmail ? <div className="rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-500">Email</div> : null}
          {!away ? <div className="rounded-2xl border border-neutral-300 px-3 py-2 text-neutral-500">Write a message…</div> : null}
        </div>
      </div>
      <div className={cn("flex", draft.appearance.position === "bottom-left" ? "justify-start" : "justify-end")}>
        <span className="inline-flex h-11 max-w-full items-center gap-2 rounded-full px-4 font-semibold" style={paint}>
          <MessageCircle className="h-5 w-5 shrink-0" /> <span className="truncate">{draft.appearance.launcherLabel || "Chat"}</span>
        </span>
      </div>
    </div>
  );
}

export function ChatWidgetEditor({ widget, embedScript, canManage, now, onBack, onSave, onDelete }) {
  const [initial, setInitial] = useState(() => pick(widget));
  const [draft, setDraft] = useState(initial);
  const [active, setActive] = useState("look");
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const setLook = (key) => (value) => setDraft((d) => ({ ...d, appearance: { ...d.appearance, [key]: value } }));
  const locked = !canManage;
  const badHosts = toHosts(draft.websites).filter((h) => !HOST.test(h));
  const mode = OFFLINE_MODES.find((m) => m.value === draft.offline.mode) || OFFLINE_MODES[0];

  const save = async () => {
    if (!HEX.test(draft.appearance.color)) {
      setActive("look");
      return toast.error("Enter the color as # and six letters or numbers, like #E8613C.");
    }
    if (badHosts.length) {
      setActive("install");
      return toast.error(`“${badHosts[0]}” isn't a website address.`);
    }
    setSaving(true);
    const { websites, ...patch } = draft;
    const saved = await onSave(widget, { ...patch, allowedDomains: toHosts(websites) });
    setSaving(false);
    if (!saved) return undefined;
    setInitial(pick(saved));
    setDraft(pick(saved));
    return undefined;
  };

  const snippet = embedScript ? `<script src="${embedScript}" data-geiger-chat="${widget.publicId}" async></script>` : "";

  return (
    <EditorShell
      dirty={dirty}
      back={{ label: "Chat widgets", onClick: onBack }}
      title={
        <InlineTitleInput
          value={draft.name}
          onChange={(e) => set("name")(e.target.value)}
          aria-label="Widget name"
          placeholder="Website chat"
          disabled={locked}
          className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
        />
      }
      status={widget.status}
      statusMap={WIDGET_STATUS_MAP}
      badges={<span className="text-xs text-text-tertiary">Updated {formatRelative(widget.updatedAt || widget.createdAt, now)}</span>}
      actions={
        canManage ? (
          <>
            <Button variant="ghost" size="icon" aria-label="Delete widget" className={DANGER_ICON_BUTTON} onClick={() => onDelete(widget)}>
              <Trash2 className="h-4 w-4" />
            </Button>
            <Button className={PRIMARY_BUTTON} disabled={!dirty || saving} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save changes
            </Button>
          </>
        ) : null
      }
      nav={NAV}
      active={active}
      onActiveChange={setActive}
    >
      {({ active: section }) => (
        <>
          {section === "look" ? (
            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Heading" htmlFor="cw-title">
                    <Input id="cw-title" maxLength={60} value={draft.appearance.title} disabled={locked} onChange={(e) => setLook("title")(e.target.value)} placeholder="Chat with us" />
                  </Field>
                  <Field label="Button text" htmlFor="cw-label">
                    <Input id="cw-label" maxLength={30} value={draft.appearance.launcherLabel} disabled={locked} onChange={(e) => setLook("launcherLabel")(e.target.value)} placeholder="Chat" />
                  </Field>
                  <Field label="Color" htmlFor="cw-color">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label="Pick a color"
                        value={HEX.test(draft.appearance.color) ? draft.appearance.color : "#111827"}
                        disabled={locked}
                        onChange={(e) => setLook("color")(e.target.value)}
                        className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-surface-card p-1"
                      />
                      <Input id="cw-color" value={draft.appearance.color} disabled={locked} onChange={(e) => setLook("color")(e.target.value.trim())} className="font-mono text-xs" />
                    </div>
                  </Field>
                  <Field label="Position">
                    <Select value={draft.appearance.position} onValueChange={setLook("position")} disabled={locked}>
                      <SelectTrigger className="w-full" aria-label="Position"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {POSITIONS.map((p) => (
                          <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <Field label="Greeting" htmlFor="cw-greeting" hint="Shown when a visitor opens the chat. Leave it empty for none.">
                  <Textarea id="cw-greeting" rows={3} maxLength={500} value={draft.greeting} disabled={locked} onChange={(e) => set("greeting")(e.target.value)} placeholder="Hi! How can we help?" />
                </Field>
                <SettingsList>
                  <SettingRow
                    title="Ask for an email first"
                    description="Visitors enter their email before the first message, so you can reach them after they leave."
                    control={<Switch checked={draft.requireEmail} disabled={locked} onCheckedChange={set("requireEmail")} aria-label="Ask for an email first" />}
                  />
                  <SettingRow
                    title="Widget is on"
                    description="When it's off, the chat button disappears from your website and new messages are refused."
                    control={<Switch checked={draft.status === "active"} disabled={locked} onCheckedChange={(on) => set("status")(on ? "active" : "paused")} aria-label="Widget is on" />}
                  />
                </SettingsList>
              </div>
              <WidgetPreview draft={draft} away={false} />
            </div>
          ) : null}

          {section === "hours" ? (
            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0 space-y-5">
                <BusinessHoursEditor
                  value={draft.businessHours}
                  onChange={set("businessHours")}
                  idPrefix="cw"
                  disabled={locked}
                  hints={{ on: "Outside these hours visitors see that you're away.", off: "Off. The chat always shows as open." }}
                />
                {draft.businessHours.enabled ? (
                  <>
                    <Field label="When you're closed" hint={mode.value === "email_capture" ? "The message lands in Live Chat, and your answer is also sent to their email." : undefined}>
                      <Select value={mode.value} onValueChange={(value) => set("offline")({ ...draft.offline, mode: value })} disabled={locked}>
                        <SelectTrigger className="w-full" aria-label="When you're closed"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {OFFLINE_MODES.map((m) => (
                            <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    {mode.value !== "hide" ? (
                      <Field label="Message while you're closed" htmlFor="cw-offline">
                        <Textarea id="cw-offline" rows={2} maxLength={500} value={draft.offline.message} disabled={locked} onChange={(e) => set("offline")({ ...draft.offline, message: e.target.value })} placeholder={mode.fallback} />
                      </Field>
                    ) : null}
                    <p className="text-xs text-text-secondary">A visitor who already has a chat open can keep writing after you close.</p>
                  </>
                ) : null}
              </div>
              {draft.businessHours.enabled ? <WidgetPreview draft={draft} away /> : null}
            </div>
          ) : null}

          {section === "install" ? (
            <div className="space-y-5">
              {snippet ? <CodeBlock label="snippet">{snippet}</CodeBlock> : <p className="text-sm text-text-secondary">Couldn&apos;t load the snippet. Refresh the page to try again.</p>}
              <Field label="Allowed websites" htmlFor="cw-sites" hint="One per line, like example.com. Subdomains are included. Leave it empty to allow any website.">
                <Textarea id="cw-sites" rows={4} value={draft.websites} disabled={locked} onChange={(e) => set("websites")(e.target.value)} placeholder="example.com" className="font-mono text-xs" aria-invalid={badHosts.length > 0} />
              </Field>
              {badHosts.length ? <p className="text-xs text-red-600 dark:text-red-400">Not a website address: {badHosts.join(", ")}</p> : null}
              <p className="text-xs text-text-secondary">Saved changes show the next time someone loads a page. The snippet stays the same.</p>
            </div>
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export default ChatWidgetEditor;
