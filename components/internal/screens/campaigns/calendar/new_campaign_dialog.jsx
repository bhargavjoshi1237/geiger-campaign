"use client";

import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import { CHANNEL_MAP } from "../constants";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@geiger/ui";
import { shownZone } from "@/lib/settings/current_locale";

// Starts a draft with a planned date; the editor opens next for the audience and content.
export function NewCampaignDialog({ initialValue, onClose, onCreate }) {
  const [name, setName] = useState("");
  const [channel, setChannel] = useState("email");
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const ready = name.trim() && value;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    await onCreate({ name: name.trim(), channel, value });
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Plan a campaign</DialogTitle>
            <DialogDescription>Creates a draft on this date. You add the audience and content next, then schedule it.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Campaign name" htmlFor="cal-name">
              <Input id="cal-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. January newsletter" autoFocus />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date and time" htmlFor="cal-date" hint={`Time zone: ${shownZone()}.`}>
                <Input id="cal-date" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
              </Field>
              <Field label="Channel">
                <Select value={channel} onValueChange={setChannel}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(CHANNEL_MAP).map(([key, m]) => <SelectItem key={key} value={key}>{m.label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!ready || saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create draft
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default NewCampaignDialog;
