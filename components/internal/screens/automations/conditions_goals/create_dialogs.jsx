"use client";

import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import { EventNameInput } from "../property_filters";
import { RuleBuilder, newRule } from "../rule_builder";
import { useEventNames } from "./library_editors";
import { conditionProblem, goalProblem } from "./library_usage";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input } from "@geiger/ui";

function CreateDialog({ title, description, submitLabel, problem, onClose, onSubmit, wide = false, children }) {
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (problem || saving) return;
    setSaving(true);
    await onSubmit();
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={wide ? "sm:max-w-2xl" : undefined}>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">{children}</div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!!problem || saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateConditionDialog({ fields, onClose, onCreate }) {
  const [name, setName] = useState("");
  const [rules, setRules] = useState(() => ({ match: "all", conditions: [newRule(fields)] }));
  const draft = { name, ...rules };
  return (
    <CreateDialog
      wide
      title="New condition"
      description="Save a set of rules once and use it in any workflow or journey."
      submitLabel="Create condition"
      problem={conditionProblem(draft)}
      onClose={onClose}
      onSubmit={() => onCreate(draft)}
    >
      <Field label="Name" htmlFor="cond-name">
        <Input id="cond-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. High lead score" autoFocus />
      </Field>
      <RuleBuilder value={rules} onChange={setRules} fields={fields} />
    </CreateDialog>
  );
}

export function CreateGoalDialog({ projectId, onClose, onCreate }) {
  const [name, setName] = useState("");
  const [event, setEvent] = useState("");
  const eventNames = useEventNames(projectId);
  const draft = { name, event, filters: [], windowDays: null };
  return (
    <CreateDialog
      title="New goal"
      description="Save what success looks like once and use it in any workflow or journey."
      submitLabel="Create goal"
      problem={goalProblem(draft)}
      onClose={onClose}
      onSubmit={() => onCreate(draft)}
    >
      <Field label="Name" htmlFor="goal-name">
        <Input id="goal-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Placed an order" autoFocus />
      </Field>
      <Field label="Reached when the contact does" htmlFor="goal-new-event" hint="Pick a known event or type your own. You can narrow it down next.">
        <EventNameInput id="goal-new-event" value={event} onChange={setEvent} suggestions={eventNames} />
      </Field>
    </CreateDialog>
  );
}
