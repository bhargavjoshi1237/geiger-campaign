"use client";

import React, { useEffect, useState } from "react";
import { FileText, Image as ImageIcon, Lock, Megaphone, Palette, Plus, Send, Share2, Trash2, TriangleAlert, Type, Upload } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { EditorSections } from "@/components/internal/shared/editor_shell";
import { useUnsavedChanges } from "@/components/internal/shared/unsaved_changes";
import {
  Button,
  EmptyState,
  Field,
  Input,
  LoadingArea,
  ScreenHeader,
  SectionCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  cn,
} from "@geiger/ui";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { EMAIL_FALLBACK, FONT_OPTIONS, SOCIAL_KEYS, fontStack, googleFontsHref, normalizeHex, readableOn } from "@/lib/content/brand";
import { useBrandKit } from "@/lib/content/use_brand_kit";
import { loadDefaultSender } from "@/lib/email/sender";
import { schemaClient } from "@/supabase/components/campaign-client";
import { SaveChangesButton } from "../settings/settings_form";
import { AssetPicker } from "./asset_picker";

// The one brand editor behind Content -> Brand Kit and Settings -> Branding: both save the same records, so a
// change in either shows in the other, in email and on hosted pages.

const SYSTEM_FONT = "system";
const LOGO_SLOTS = [
  { key: "logoUrl", label: "Logo", hint: "Shown at the top of emails and hosted pages. PNG or JPG works in every mail app; SVG doesn't." },
  { key: "logoDarkUrl", label: "Logo for dark backgrounds", hint: "Used on hosted pages with a dark background. Optional.", dark: true },
  { key: "iconUrl", label: "Icon", hint: "A square mark, used as the picture on your Link in Bio page." },
];
const COLOR_SLOTS = [
  { key: "primaryColor", label: "Main", hint: "Buttons and links in emails and on hosted pages." },
  { key: "textColor", label: "Text", hint: "Text in emails and on hosted pages with a background color." },
  { key: "backgroundColor", label: "Background", hint: "Behind emails and hosted pages. Empty follows each visitor's light or dark mode." },
  { key: "accentColor", label: "Accent", hint: "A second color to pick from in the Image Editor." },
];

export const BRAND_SECTIONS = {
  logo: { key: "logo", label: "Logo", icon: ImageIcon, desc: "Your mark on emails, forms, landing pages and your Link in Bio page." },
  colors: { key: "colors", label: "Colors", icon: Palette, desc: "Used by new emails and by every hosted page." },
  fonts: { key: "fonts", label: "Fonts", icon: Type, desc: "Loaded on hosted pages. Emails use them where the mail app allows it." },
  voice: { key: "voice", label: "Voice", icon: Megaphone, desc: "How your brand sounds. The AI writing tools follow it." },
  footer: { key: "footer", label: "Footer and address", icon: FileText, desc: "Shown at the bottom of every marketing email and hosted page." },
  social: { key: "social", label: "Social links", icon: Share2, desc: "Used by the social block in emails and the footer of hosted pages." },
  sender: { key: "sender", label: "Sender", icon: Send, desc: "The name people see on your email, and where their replies go." },
};

export function BrandEditor({ title, description, sections }) {
  const { projectId, project } = useProject();
  const { can } = useRbac();
  const brand = useBrandKit(projectId);
  const canManage = can("campaign.settings.manage");
  const canEditKit = canManage || can("campaign.content.edit");
  const { form, set, dirty, saving, save, loading, failed, retry } = brand;
  const unsaved = useUnsavedChanges(dirty, { description: "Your changes to the brand haven't been saved.", onSave: save });
  const nav = sections.map((key) => BRAND_SECTIONS[key]);

  if (failed || loading) {
    return (
      <MainScreenWrapper>
        <ScreenHeader title={title} description={description} />
        {failed ? (
          <EmptyState
            icon={TriangleAlert}
            title="Couldn't load your brand"
            description="Nothing was changed. Check your connection and try again."
            action={<Button variant="outline" onClick={retry}>Try again</Button>}
          />
        ) : (
          <LoadingArea size={48} label="Loading your brand" />
        )}
      </MainScreenWrapper>
    );
  }

  const fonts = googleFontsHref(form);
  const name = form.brandName || project?.name || "";

  return (
    <MainScreenWrapper>
      {fonts ? <link rel="stylesheet" href={fonts} precedence="default" /> : null}
      <ScreenHeader
        title={title}
        description={description}
        actions={<SaveChangesButton dirty={dirty} saving={saving} onClick={save} disabled={!canEditKit} />}
      />

      <EditorSections nav={nav} defaultSection={nav[0].key}>
        {({ active }) => {
          const disabled = active === "sender" ? !canManage : !canEditKit;
          const props = { form, set, disabled, projectId, name };
          return (
            <div className="space-y-5">
              {disabled ? (
                <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-subtle px-4 py-3 text-sm text-text-secondary">
                  <Lock className="h-4 w-4 shrink-0" />
                  {active === "sender"
                    ? "You can view the sender; changing it needs the “Manage settings” permission."
                    : "You can view the brand; changing it needs permission to edit content or manage settings."}
                </div>
              ) : null}
              {active === "logo" ? <LogoSection {...props} /> : null}
              {active === "colors" ? <ColorSection {...props} /> : null}
              {active === "fonts" ? <FontSection {...props} /> : null}
              {active === "voice" ? <VoiceSection {...props} /> : null}
              {active === "footer" ? <FooterSection {...props} /> : null}
              {active === "social" ? <SocialSection {...props} /> : null}
              {active === "sender" ? <SenderSection {...props} /> : null}
              {["logo", "colors", "fonts", "footer"].includes(active) ? <EmailPreview form={form} name={name} /> : null}
            </div>
          );
        }}
      </EditorSections>
      {unsaved.dialog}
    </MainScreenWrapper>
  );
}

function LogoSection({ form, set, disabled, projectId }) {
  const [picking, setPicking] = useState(null);
  const slot = LOGO_SLOTS.find((s) => s.key === picking);
  return (
    <SectionCard>
      <div className="divide-y divide-border">
        {LOGO_SLOTS.map(({ key, label, hint, dark }) => (
          <div key={key} className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
            <div
              className={cn(
                "flex h-20 w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border p-3",
                dark ? "bg-zinc-900" : "bg-white",
              )}
            >
              {form[key] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={form[key]} alt={`${label} preview`} className="max-h-full max-w-full object-contain" />
              ) : (
                <ImageIcon className="h-6 w-6 text-zinc-400" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{label}</p>
              <p className="mt-0.5 text-xs text-text-secondary">{hint}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" className="bg-surface-card" onClick={() => setPicking(key)} disabled={disabled}>
                <Upload className="h-4 w-4" /> {form[key] ? "Replace" : "Add"}
              </Button>
              {form[key] ? (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => set(key)("")} disabled={disabled}>
                  Remove
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <AssetPicker
        open={Boolean(picking)}
        onOpenChange={(open) => !open && setPicking(null)}
        projectId={projectId}
        folder="Brand"
        compress={false}
        title={slot ? `Choose the ${slot.label.toLowerCase()}` : undefined}
        onPick={(asset) => set(picking)(asset.url)}
      />
    </SectionCard>
  );
}

// A swatch that opens the browser's color picker, beside the hex value it sets.
export function ColorInput({ id, value, onChange, disabled, label }) {
  const hex = normalizeHex(value && !value.startsWith("#") ? `#${value}` : value);
  return (
    <div className="flex items-center gap-2">
      <label
        className={cn(
          "relative h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-border bg-surface-card",
          disabled ? "opacity-60" : "cursor-pointer focus-within:ring-2 focus-within:ring-ring/40",
        )}
        style={hex ? { backgroundColor: hex } : undefined}
      >
        <input
          type="color"
          value={(hex || EMAIL_FALLBACK.primary).toLowerCase()}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          disabled={disabled}
          aria-label={`Pick the ${label.toLowerCase()} color`}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
      </label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Not set" maxLength={7} disabled={disabled} className="font-mono" />
    </div>
  );
}

function ColorSection({ form, set, disabled }) {
  const palette = form.palette || [];
  const setColor = (index, patch) => set("palette")(palette.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  return (
    <>
      <SectionCard bare title="Brand colors">
        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
          {COLOR_SLOTS.map(({ key, label, hint }) => (
            <Field key={key} label={label} htmlFor={`brand-${key}`} hint={hint}>
              <ColorInput id={`brand-${key}`} label={label} value={form[key]} onChange={set(key)} disabled={disabled} />
            </Field>
          ))}
        </div>
      </SectionCard>

      <SectionCard
        bare
        title="More colors"
        description="Extra colors offered in the Image Editor."
        action={
          <Button
            variant="outline"
            size="sm"
            className="bg-surface-card"
            disabled={disabled || palette.length >= 12}
            onClick={() => set("palette")([...palette, { name: "", hex: EMAIL_FALLBACK.primary }])}
          >
            <Plus className="h-4 w-4" /> Add color
          </Button>
        }
      >
        {palette.length ? (
          <ul className="space-y-2">
            {palette.map((color, index) => (
              <li key={index} className="flex items-center gap-2">
                <div className="w-40 shrink-0">
                  <ColorInput label={color.name || `extra color ${index + 1}`} value={color.hex || ""} onChange={(hex) => setColor(index, { hex })} disabled={disabled} />
                </div>
                <Input
                  value={color.name || ""}
                  onChange={(e) => setColor(index, { name: e.target.value })}
                  placeholder="Name, e.g. Highlight"
                  aria-label={`Name of extra color ${index + 1}`}
                  maxLength={40}
                  disabled={disabled}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${color.name || "color"}`}
                  className="shrink-0 text-muted-foreground"
                  disabled={disabled}
                  onClick={() => set("palette")(palette.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-secondary">No extra colors yet.</p>
        )}
      </SectionCard>
    </>
  );
}

function FontSection({ form, set, disabled }) {
  const slots = [
    { key: "fontHeading", label: "Headings", sample: "A heading in your font", className: "text-2xl font-semibold tracking-tight" },
    { key: "fontBody", label: "Body text", sample: "The rest of your text, in emails and on pages.", className: "text-base" },
  ];
  return (
    <SectionCard>
      <div className="grid gap-6 sm:grid-cols-2">
        {slots.map(({ key, label, sample, className }) => (
          <div key={key} className="space-y-3">
            <Field label={label}>
              <Select value={form[key] || SYSTEM_FONT} onValueChange={(v) => set(key)(v === SYSTEM_FONT ? "" : v)} disabled={disabled}>
                <SelectTrigger className="w-full" aria-label={`${label} font`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FONT_OPTIONS.map((f) => (
                    <SelectItem key={f.value || SYSTEM_FONT} value={f.value || SYSTEM_FONT}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <p className={cn("text-foreground", className)} style={{ fontFamily: fontStack(form[key]) || undefined }}>
              {sample}
            </p>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

function VoiceSection({ form, set, disabled }) {
  return (
    <SectionCard>
      <Field label="Brand voice" htmlFor="brand-voice" hint="A few sentences are enough: who you talk to, the tone, words you use or avoid.">
        <Textarea
          id="brand-voice"
          rows={6}
          maxLength={2000}
          value={form.voice}
          onChange={(e) => set("voice")(e.target.value)}
          placeholder="Friendly and direct. We write short sentences and never use jargon."
          disabled={disabled}
        />
      </Field>
    </SectionCard>
  );
}

function FooterSection({ form, set, disabled }) {
  return (
    <SectionCard contentClassName="space-y-5">
      <Field
        label="Postal address"
        htmlFor="brand-address"
        hint="Required before you can send marketing email: the law asks for it in every one. A PO box is fine in most countries."
      >
        <Textarea id="brand-address" rows={2} maxLength={300} value={form.companyAddress} onChange={(e) => set("companyAddress")(e.target.value)} placeholder="Street, postcode, city, country" disabled={disabled} />
      </Field>
      <Field label="Footer text" htmlFor="brand-footer" hint="Optional. The unsubscribe link is added for you, so you don't need to write one.">
        <Textarea id="brand-footer" rows={3} maxLength={600} value={form.footerText} onChange={(e) => set("footerText")(e.target.value)} placeholder="You're getting this because you signed up on our site." disabled={disabled} />
      </Field>
    </SectionCard>
  );
}

function SocialSection({ form, set, disabled }) {
  const links = form.socialLinks || {};
  return (
    <SectionCard>
      <div className="grid gap-4 sm:grid-cols-2">
        {SOCIAL_KEYS.map(({ key, label, placeholder }) => (
          <Field key={key} label={label} htmlFor={`brand-social-${key}`}>
            <Input
              id={`brand-social-${key}`}
              type="url"
              inputMode="url"
              value={links[key] || ""}
              onChange={(e) => {
                const next = { ...links, [key]: e.target.value };
                if (!e.target.value) delete next[key];
                set("socialLinks")(next);
              }}
              placeholder={placeholder}
              disabled={disabled}
            />
          </Field>
        ))}
      </div>
    </SectionCard>
  );
}

function SenderSection({ form, set, disabled, projectId, name }) {
  const { setTab } = useWorkspaceUrl();
  const [channelSender, setChannelSender] = useState(null);

  // A default sender picked on the Email screen is used before the one set here, so say so when there is one.
  useEffect(() => {
    const db = schemaClient();
    if (!db || !projectId) return undefined;
    let alive = true;
    loadDefaultSender(db, projectId)
      .then((sender) => alive && setChannelSender(sender.fromName ? sender : null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [projectId]);

  return (
    <SectionCard contentClassName="space-y-5">
      <Field label="Brand name" htmlFor="brand-name" hint="Shown in the footer of emails and at the top of hosted pages without a logo. This is also the workspace name.">
        <Input id="brand-name" value={form.brandName} onChange={(e) => set("brandName")(e.target.value)} placeholder={name || "Your brand"} maxLength={80} disabled={disabled} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Sender name" htmlFor="brand-sender" hint="Empty uses the brand name.">
          <Input id="brand-sender" value={form.senderName} onChange={(e) => set("senderName")(e.target.value)} placeholder={name || "Your brand"} maxLength={64} disabled={disabled} />
        </Field>
        <Field label="Replies go to" htmlFor="brand-reply" hint="Your own address. Answers to your emails arrive there.">
          <Input id="brand-reply" type="email" value={form.replyTo} onChange={(e) => set("replyTo")(e.target.value)} placeholder="hello@yourdomain.com" disabled={disabled} />
        </Field>
      </div>
      <p className="border-t border-border pt-4 text-xs text-text-secondary">
        Email leaves from a shared Geiger address with your name on it, because sending from your own domain isn&apos;t available yet.
      </p>
      {channelSender ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-card px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>
            The Email screen has “{channelSender.fromName}” as its default sender. That name is used first.
          </span>
          <Button variant="outline" size="sm" className="shrink-0 self-start" onClick={() => setTab("Email")}>
            Open Email
          </Button>
        </div>
      ) : null}
    </SectionCard>
  );
}

// A small email drawn with the brand as it stands in the form. Inline colors: it shows the customer's, not the app's.
function EmailPreview({ form, name }) {
  const primary = normalizeHex(form.primaryColor) || EMAIL_FALLBACK.primary;
  const background = normalizeHex(form.backgroundColor) || EMAIL_FALLBACK.background;
  const text = normalizeHex(form.textColor) || EMAIL_FALLBACK.text;
  const heading = fontStack(form.fontHeading) || undefined;
  const body = fontStack(form.fontBody) || undefined;
  return (
    <SectionCard bare title="Preview">
      <div className="mx-auto max-w-md overflow-hidden rounded-xl border border-border p-6" style={{ backgroundColor: background, color: text, fontFamily: body }}>
        {form.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={form.logoUrl} alt="" className="h-8 w-auto max-w-[180px] object-contain" />
        ) : (
          <p className="text-sm font-semibold">{name || "Your brand"}</p>
        )}
        <p className="mt-5 text-xl font-semibold" style={{ fontFamily: heading }}>
          A headline in your brand
        </p>
        <p className="mt-2 text-sm leading-6">This is how an email or a hosted page looks with these settings.</p>
        <span
          className="mt-4 inline-block rounded-lg px-4 py-2 text-sm font-medium"
          style={{ backgroundColor: primary, color: readableOn(primary) }}
        >
          A button
        </span>
        <div className="mt-6 space-y-1 border-t pt-4 text-xs opacity-70" style={{ borderColor: "currentColor" }}>
          {form.footerText ? <p className="whitespace-pre-line">{form.footerText}</p> : null}
          <p className="whitespace-pre-line">{[name, form.companyAddress || "Your postal address"].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
    </SectionCard>
  );
}

export default BrandEditor;
