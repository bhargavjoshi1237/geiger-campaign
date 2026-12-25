"use client";

import React, { useEffect, useState } from "react";
import { CircleCheck, ExternalLink, GitFork, Loader2, Target, Trash2, Workflow } from "lucide-react";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { CATALOG_EVENT_NAMES } from "@/lib/automations/triggers";
import { listTrackedEvents } from "@/lib/supabase/tracked_events";
import { AUTOMATION_STATUS_MAP, DESTRUCTIVE_ICON_BUTTON, KIND_COPY, OUTLINE_BUTTON, formatNumber } from "../constants";
import { EventNameInput, PropertyFilters } from "../property_filters";
import { RuleBuilder } from "../rule_builder";
import { conditionProblem, goalProblem } from "./library_usage";
import { Button, EmptyState, Field, InlineTitleInput, Input, SectionCard, StatGrid, StatusPill, Textarea } from "@geiger/ui";

const CONDITION_NAV = [
  { key: "rule", label: "Rules", icon: GitFork, desc: "What a contact has to match to take the Yes path." },
  { key: "usage", label: "Used in", icon: Workflow, desc: "Automations with a step on this condition." },
];
const GOAL_NAV = [
  { key: "details", label: "Goal", icon: Target, desc: "The event that counts as reaching the goal." },
  { key: "usage", label: "Used in", icon: Workflow, desc: "Automations with a step on this goal, and how many contacts reached it." },
];

// Event names from the catalog plus the ones this project really received lately.
export function useEventNames(projectId) {
  const [names, setNames] = useState(() => [...CATALOG_EVENT_NAMES]);
  useEffect(() => {
    let alive = true;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    listTrackedEvents(projectId, { since }).then((rows) => {
      if (alive && rows) setNames([...new Set([...CATALOG_EVENT_NAMES, ...rows.map((r) => r.name)])].filter(Boolean));
    });
    return () => {
      alive = false;
    };
  }, [projectId]);
  return names;
}

function UsageList({ automations, failed, onOpen, noun }) {
  if (failed) return <EmptyState icon={Workflow} title="Couldn't load automations" description="Refresh the page to see where this is used." className="rounded-xl border border-border bg-surface-subtle" />;
  if (!automations.length) {
    return <EmptyState icon={Workflow} title="Not used yet" description={`Pick this ${noun} in a workflow or journey step to use it.`} className="rounded-xl border border-border bg-surface-subtle" />;
  }
  return (
    <SectionCard bodyPadding={false}>
      <ul className="divide-y divide-border">
        {automations.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{a.name}</p>
              <p className="text-xs capitalize text-text-secondary">{KIND_COPY[a.kind]?.singular || "workflow"}</p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <StatusPill status={a.status} map={AUTOMATION_STATUS_MAP} />
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onOpen(a)}>
                <ExternalLink className="h-3.5 w-3.5" /> Open
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

// Holds the draft, its problem and the saving state for either editor.
function useDraft(record, pick, problemOf, onSave) {
  const [draft, setDraft] = useState(() => pick(record));
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(record));
  const problem = problemOf(draft);
  const save = async () => {
    setSaving(true);
    const saved = await onSave(record.id, draft);
    setSaving(false);
    if (saved) setDraft(pick(saved));
  };
  return { draft, set: (key) => (value) => setDraft((d) => ({ ...d, [key]: value })), setDraft, dirty, problem, saving, save };
}

function EditorFrame({ record, form, noun, nav, usedIn, canEdit, onBack, onDelete, children }) {
  const count = usedIn.length;
  return (
    <EditorShell
      dirty={form.dirty}
      back={{ label: "Back", onClick: onBack }}
      title={
        <InlineTitleInput
          value={form.draft.name}
          onChange={(e) => form.set("name")(e.target.value)}
          readOnly={!canEdit}
          aria-label={`${noun} name`}
          placeholder={`Untitled ${noun}`}
          className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
        />
      }
      badges={<span className="text-xs text-text-tertiary">{count ? `Used in ${count} ${count === 1 ? "automation" : "automations"}` : "Not used yet"}</span>}
      actions={
        canEdit ? (
          <>
            <Button variant="ghost" size="icon" aria-label={`Delete ${noun}`} className={DESTRUCTIVE_ICON_BUTTON} onClick={() => onDelete(record)}>
              <Trash2 className="h-4 w-4" />
            </Button>
            <Button variant="outline" className={OUTLINE_BUTTON} disabled={!form.dirty || !!form.problem || form.saving} onClick={form.save}>
              {form.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
            </Button>
          </>
        ) : null
      }
      nav={nav}
      defaultSection={nav[0].key}
    >
      {children}
    </EditorShell>
  );
}

const Problem = ({ form }) => (form.dirty && form.problem ? <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">{form.problem}</p> : null);
const LiveNote = ({ usedIn }) =>
  usedIn.some((a) => a.status === "active") ? <p className="text-xs text-text-tertiary">Active automations use your change as soon as you save it.</p> : null;

const pickCondition = (c) => ({ name: c.name, description: c.description, match: c.match, conditions: c.conditions });

export function ConditionEditor({ record, fields, usedIn, usageFailed, canEdit, onBack, onSave, onDelete, onOpenAutomation }) {
  const form = useDraft(record, pickCondition, conditionProblem, onSave);
  const { draft, set, setDraft } = form;
  return (
    <EditorFrame record={record} form={form} noun="condition" nav={CONDITION_NAV} usedIn={usedIn} canEdit={canEdit} onBack={onBack} onDelete={onDelete}>
      {({ active }) =>
        active === "usage" ? (
          <UsageList automations={usedIn} failed={usageFailed} onOpen={onOpenAutomation} noun="condition" />
        ) : (
          <div className="space-y-6">
            <SectionCard bare title="Rules" description="Contacts who match take the Yes path. Everyone else takes No.">
              <RuleBuilder value={{ match: draft.match, conditions: draft.conditions }} onChange={(next) => setDraft((d) => ({ ...d, ...next }))} fields={fields} disabled={!canEdit} />
              <Problem form={form} />
            </SectionCard>
            <Field label="Notes for your team" htmlFor="cond-notes">
              <Textarea id="cond-notes" rows={2} value={draft.description} readOnly={!canEdit} onChange={(e) => set("description")(e.target.value)} placeholder="Optional" />
            </Field>
            <LiveNote usedIn={usedIn} />
          </div>
        )
      }
    </EditorFrame>
  );
}

const pickGoal = (g) => ({ name: g.name, description: g.description, event: g.event, filters: g.filters, windowDays: g.windowDays });

export function GoalEditor({ record, projectId, usedIn, usageFailed, conversions, canEdit, onBack, onSave, onDelete, onOpenAutomation }) {
  const form = useDraft(record, pickGoal, goalProblem, onSave);
  const { draft, set } = form;
  const eventNames = useEventNames(projectId);
  return (
    <EditorFrame record={record} form={form} noun="goal" nav={GOAL_NAV} usedIn={usedIn} canEdit={canEdit} onBack={onBack} onDelete={onDelete}>
      {({ active }) =>
        active === "usage" ? (
          <div className="space-y-6">
            <StatGrid
              columns={2}
              stats={[
                { label: "Contacts who reached it", value: conversions === null ? "—" : formatNumber(conversions), icon: CircleCheck, hint: conversions === null ? "Couldn't load" : "Inside automations using this goal" },
                { label: "Automations", value: usageFailed ? "—" : formatNumber(usedIn.length), icon: Workflow },
              ]}
            />
            <UsageList automations={usedIn} failed={usageFailed} onOpen={onOpenAutomation} noun="goal" />
          </div>
        ) : (
          <div className="space-y-6">
            <SectionCard bare title="Reached when" description="Counted from the moment a contact enters the automation.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="The contact does this" htmlFor="goal-event" hint="Pick a known event or type your own event name.">
                  <EventNameInput id="goal-event" value={draft.event} onChange={set("event")} suggestions={eventNames} disabled={!canEdit} />
                </Field>
                <Field label="Within (days)" htmlFor="goal-window" hint="Leave empty for no time limit.">
                  <Input id="goal-window" type="number" min={1} value={draft.windowDays ?? ""} disabled={!canEdit} onChange={(e) => set("windowDays")(e.target.value === "" ? null : Number(e.target.value))} />
                </Field>
              </div>
              <div className="mt-4">
                <PropertyFilters value={draft.filters} onChange={set("filters")} disabled={!canEdit} />
              </div>
              <Problem form={form} />
            </SectionCard>
            <Field label="Notes for your team" htmlFor="goal-notes">
              <Textarea id="goal-notes" rows={2} value={draft.description} readOnly={!canEdit} onChange={(e) => set("description")(e.target.value)} placeholder="Optional" />
            </Field>
            <LiveNote usedIn={usedIn} />
          </div>
        )
      }
    </EditorFrame>
  );
}
