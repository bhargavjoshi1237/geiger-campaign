"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown, CircleAlert, Gauge, Megaphone, ShieldCheck, UserCheck, Users } from "lucide-react";
import { CAMPAIGN_CHANNELS, CHANNEL_MAP, OUTLINE_BUTTON } from "@/components/internal/screens/campaigns/constants";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Label,
  SectionCard,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  SettingsList,
  Switch,
} from "@geiger/ui";

export const DECIDE = "campaign.approval.decide";

const MODES = [
  { value: "anyone", label: "Anyone allowed" },
  { value: "roles", label: "Roles" },
  { value: "people", label: "People" },
];

const holdsDecide = (role) => (role?.permissions || []).some((p) => p === "*" || p === "campaign.*" || p === DECIDE);
const memberName = (m) => m.name || m.email || "A teammate";
const joined = (names) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

export const policyMode = (policy) => (policy.approverIds.length ? "people" : policy.approverRoles.length ? "roles" : "anyone");

// Members who can approve under the policy: their role holds the approve permission and the policy lets them.
export function eligibleApprovers({ policy, members, roles }) {
  const roleById = new Map(roles.map((r) => [r.id, r]));
  return members.filter((m) => {
    if (m.status !== "active" || !holdsDecide(roleById.get(m.roleId))) return false;
    if (!policy.approverIds.length && !policy.approverRoles.length) return true;
    return policy.approverIds.includes(m.userId) || policy.approverRoles.includes(m.roleKey);
  });
}

function PickRow({ id, checked, onCheckedChange, title, detail }) {
  return (
    <Label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 font-normal">
      <Checkbox id={id} checked={checked} onCheckedChange={(c) => onCheckedChange(c === true)} className="mt-0.5" />
      <span className="min-w-0">
        <span className="block truncate text-sm text-foreground">{title}</span>
        {detail ? <span className="block truncate text-xs text-text-secondary">{detail}</span> : null}
      </span>
    </Label>
  );
}

function ApproversDialog({ onClose, policy, members, roles, onSave }) {
  const [mode, setMode] = useState(policyMode(policy));
  const [roleKeys, setRoleKeys] = useState(policy.approverRoles);
  const [people, setPeople] = useState(policy.approverIds);
  const [saving, setSaving] = useState(false);
  const roleOptions = roles.filter(holdsDecide);
  const peopleOptions = eligibleApprovers({ policy: { approverIds: [], approverRoles: [] }, members, roles });
  const toggle = (setter) => (value) => (on) => setter((p) => (on ? [...p, value] : p.filter((v) => v !== value)));
  const empty = (mode === "roles" && !roleKeys.length) || (mode === "people" && !people.length);

  const submit = async () => {
    setSaving(true);
    const ok = await onSave({ approverRoles: mode === "roles" ? roleKeys : [], approverIds: mode === "people" ? people : [] });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Who can approve</DialogTitle>
          <DialogDescription>Only people whose role includes “Approve or reject campaigns” are listed. Change roles under Team &amp; Roles.</DialogDescription>
        </DialogHeader>
        <SegmentedTabs tabs={MODES} value={mode} onChange={setMode} fullWidth />
        {mode === "anyone" ? (
          <p className="text-sm text-text-secondary">Everyone whose role allows it: {joined(peopleOptions.map(memberName)) || "nobody yet"}.</p>
        ) : (
          <div className="space-y-3 rounded-lg border border-border bg-surface-card p-3">
            {mode === "roles"
              ? roleOptions.map((r) => <PickRow key={r.id} id={`ap-role-${r.id}`} checked={roleKeys.includes(r.key)} onCheckedChange={toggle(setRoleKeys)(r.key)} title={r.name} detail={r.description} />)
              : peopleOptions.map((m) => <PickRow key={m.userId} id={`ap-person-${m.userId}`} checked={people.includes(m.userId)} onCheckedChange={toggle(setPeople)(m.userId)} title={memberName(m)} detail={m.roleName} />)}
            {mode === "people" && !peopleOptions.length ? <p className="text-sm text-text-secondary">Nobody in this project can approve yet.</p> : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={empty || saving}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChannelPicker({ value, onChange, disabled }) {
  const chosen = value.length ? value : CAMPAIGN_CHANNELS;
  const toggle = (channel, on) => {
    const next = CAMPAIGN_CHANNELS.filter((c) => (c === channel ? on : chosen.includes(c)));
    // An empty list means every channel, so the last one can't be turned off here.
    if (next.length) onChange(next.length === CAMPAIGN_CHANNELS.length ? [] : next);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={disabled}>
          {value.length ? value.map((c) => CHANNEL_MAP[c]?.label || c).join(", ") : "All channels"} <ChevronDown className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {CAMPAIGN_CHANNELS.map((c) => (
          <DropdownMenuCheckboxItem key={c} checked={chosen.includes(c)} onCheckedChange={(on) => toggle(c, on)} onSelect={(e) => e.preventDefault()}>
            {CHANNEL_MAP[c].label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The project's sign-off rules. Every change saves right away; `onChange` gets only the changed fields.
export function PolicyCard({ policy, members, roles, canManage, saving, onChange }) {
  const [choosing, setChoosing] = useState(false);
  const mode = policyMode(policy);
  const eligible = useMemo(() => eligibleApprovers({ policy, members, roles }), [policy, members, roles]);
  const locked = !canManage || saving;

  const who =
    mode === "anyone"
      ? "Everyone whose role allows it."
      : mode === "roles"
        ? `Role: ${joined(policy.approverRoles.map((k) => roles.find((r) => r.key === k)?.name || k))}.`
        : `${joined(policy.approverIds.map((id) => memberName(members.find((m) => m.userId === id) || {})))}.`;

  const people = `${eligible.length} ${eligible.length === 1 ? "person" : "people"}`;
  const warning = !policy.required
    ? null
    : eligible.length < policy.minApprovals
      ? `Only ${people} can approve, and ${policy.minApprovals} ${policy.minApprovals === 1 ? "is" : "are"} needed. Campaigns can't be sent until you add someone or lower the number.`
      : !policy.allowSelfApproval && eligible.length === policy.minApprovals
        ? `Exactly ${people} can approve. When one of them submits a campaign it can't be approved, because nobody can approve their own.`
        : null;

  return (
    <SectionCard title="Approval policy" description={canManage ? undefined : "Only people who manage settings can change this."}>
      <SettingsList>
        <SettingRow
          icon={ShieldCheck}
          title="Require approval before sending"
          description="Campaigns can't be sent or scheduled until someone approves them."
          control={<Switch checked={policy.required} disabled={locked} onCheckedChange={(required) => onChange({ required })} aria-label="Require approval before sending" />}
        />
        <SettingRow
          icon={Users}
          title="Who can approve"
          description={who}
          control={
            <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={locked} onClick={() => setChoosing(true)}>
              Change
            </Button>
          }
        />
        <SettingRow
          icon={Gauge}
          title="Approvals needed"
          description="How many different people have to say yes."
          control={
            <Select value={String(policy.minApprovals)} onValueChange={(v) => onChange({ minApprovals: Number(v) })} disabled={locked}>
              <SelectTrigger className="w-20" aria-label="Approvals needed"><SelectValue /></SelectTrigger>
              <SelectContent>{[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
            </Select>
          }
        />
        <SettingRow icon={Megaphone} title="Applies to" description="Which campaigns need approval." control={<ChannelPicker value={policy.channels} disabled={locked} onChange={(channels) => onChange({ channels })} />} />
        <SettingRow
          icon={UserCheck}
          title="Allow approving your own campaign"
          description="Off means someone else always has to look at it."
          control={<Switch checked={policy.allowSelfApproval} disabled={locked} onCheckedChange={(allowSelfApproval) => onChange({ allowSelfApproval })} aria-label="Allow approving your own campaign" />}
        />
      </SettingsList>
      {warning ? (
        <p className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-foreground">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" /> {warning}
        </p>
      ) : null}
      {choosing ? <ApproversDialog onClose={() => setChoosing(false)} policy={policy} members={members} roles={roles} onSave={onChange} /> : null}
    </SectionCard>
  );
}

export default PolicyCard;
