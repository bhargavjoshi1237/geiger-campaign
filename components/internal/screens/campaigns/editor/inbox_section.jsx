"use client";

import React from "react";
import { Field, Input, SectionCard, Textarea } from "@geiger/ui";
import { applyMergeTags } from "@/lib/email/merge_tags";
import { MergeTextField } from "../builder/merge_tag_picker";
import { PREHEADER_LIMIT, SUBJECT_LIMIT } from "../constants";

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Sender, subject and preheader (email), plus the internal note every channel has.
export function InboxSection({ draft, set, groups, readOnly, noteReadOnly = readOnly, isEmail, inherited = null }) {
  const replyInvalid = draft.replyTo && !EMAIL_PATTERN.test(draft.replyTo);
  return (
    <div className="space-y-6">
      {isEmail ? (
        <>
          <SectionCard bare title="Sender" description="Emails leave from a shared Geiger address with your name on it. Replies go to your own address.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Sender name" htmlFor="cmp-from-name" hint={inherited?.name ? "Empty uses the name shown here." : "What people see next to the subject."}>
                <Input id="cmp-from-name" value={draft.fromName} onChange={(e) => set("fromName")(e.target.value)} placeholder={inherited?.name || "e.g. Halcyon Studio"} maxLength={64} disabled={readOnly} />
              </Field>
              <Field label="Reply-to address" htmlFor="cmp-reply-to" hint={replyInvalid ? "Enter a valid email address." : inherited?.replyTo ? "Empty uses the address shown here." : "Your own address. Without one, answers won't reach you."}>
                <Input id="cmp-reply-to" type="email" value={draft.replyTo} onChange={(e) => set("replyTo")(e.target.value.trim())} placeholder={inherited?.replyTo || "hello@yourcompany.com"} aria-invalid={replyInvalid || undefined} disabled={readOnly} />
              </Field>
            </div>
          </SectionCard>

          <SectionCard bare title="Subject and preheader" description="What recipients see in the inbox before they open.">
            <div className="grid gap-4">
              <MergeTextField
                id="cmp-subject"
                label="Subject"
                value={draft.subject}
                onChange={set("subject")}
                groups={groups}
                limit={SUBJECT_LIMIT}
                placeholder="e.g. {{first_name|Hi}}, the Aero is here"
                disabled={readOnly}
                hint={draft.subject.length > SUBJECT_LIMIT ? "Most inboxes cut subjects off around 60 characters." : undefined}
              />
              <MergeTextField
                id="cmp-preheader"
                label="Preheader"
                value={draft.preheader}
                onChange={set("preheader")}
                groups={groups}
                limit={PREHEADER_LIMIT}
                placeholder="The line shown after the subject"
                disabled={readOnly}
              />
              <div className="rounded-lg border border-border bg-surface-card px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">Inbox preview (no contact data)</p>
                <p className="mt-1.5 truncate text-sm font-medium text-foreground">{draft.fromName || inherited?.name || "Sender name"}</p>
                <p className="truncate text-sm text-foreground">{applyMergeTags(draft.subject, {}) || "No subject yet"}</p>
                <p className="truncate text-xs text-text-secondary">{applyMergeTags(draft.preheader, {}) || "No preheader"}</p>
              </div>
            </div>
          </SectionCard>
        </>
      ) : null}

      <SectionCard bare title="Internal note" description="Only your team sees this.">
        <Textarea rows={3} value={draft.description} onChange={(e) => set("description")(e.target.value)} placeholder="What this campaign is for, who asked for it, anything reviewers should know." disabled={noteReadOnly} aria-label="Internal note" />
      </SectionCard>
    </div>
  );
}

export default InboxSection;
