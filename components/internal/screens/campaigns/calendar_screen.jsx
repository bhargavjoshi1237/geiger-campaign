"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { emptyDocument } from "@/lib/email/blocks";
import { createCampaign, listCampaigns } from "@/lib/supabase/campaigns";
import { CAMPAIGN_STATUS_MAP, CHANNEL_FILTER_OPTIONS, CHANNEL_MAP, OUTLINE_BUTTON, formatNumber } from "./constants";
import { MOVABLE_STATUSES, campaignSlot, campaignsByDay, dayKey, monthWeeks, movedSchedule, startValue, timeOf } from "./calendar/calendar_dates";
import { NewCampaignDialog } from "./calendar/new_campaign_dialog";
import { ScheduleDialog } from "./calendar/schedule_dialog";
import { Button, EmptyState, LoadingArea, ScreenHeader, SectionCard, StatusPill, cn } from "@geiger/ui";
import { shown, shownDay, shownZone } from "@/lib/settings/current_locale";
import { monthOf, shiftDate } from "@/lib/workspace/zoned_days";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_CHIPS = 3;
const MAX_UNDATED = 8;
const PLANNED = new Set(["draft", "in_review", "approved"]);

const firstOf = (month) => `${month.year}-${String(month.index + 1).padStart(2, "0")}-01`;
const monthTitle = (month) => shownDay(firstOf(month), { month: "long", year: "numeric" });
const longDay = (day) => shownDay(day, { weekday: "long", month: "long", day: "numeric" });
const todayKey = () => shown().dayKey(new Date());
const thisMonth = () => monthOf(todayKey());

// Planned (not yet scheduled) campaigns get a dashed outline; the dot carries the status.
function CampaignChip({ entry, movable, onOpen }) {
  const { campaign, date } = entry;
  const Icon = (CHANNEL_MAP[campaign.channel] || CHANNEL_MAP.email).icon;
  const status = CAMPAIGN_STATUS_MAP[campaign.status] || CAMPAIGN_STATUS_MAP.draft;
  const label = `${timeOf(date, shown().timezone)} ${campaign.name}`;
  return (
    <button
      type="button"
      title={`${label} · ${status.label}`}
      aria-label={`${label}, ${status.label}`}
      draggable={movable}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", campaign.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onOpen(campaign)}
      className={cn(
        "flex w-full cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface-active px-1.5 py-0.5 text-left text-[11px] text-foreground outline-none transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/40",
        PLANNED.has(campaign.status) && "border-dashed bg-transparent text-muted-foreground",
      )}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", status.dotClass)} />
      <Icon className="h-3 w-3 shrink-0 text-text-tertiary" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function DayCell({ day, entries, isToday, isPast, canPlan, canMove, expanded, onExpand, onOpen, onPlan, onDropCampaign }) {
  const [over, setOver] = useState(false);
  const shown = expanded ? entries : entries.slice(0, MAX_CHIPS);
  const accepts = day && !isPast;
  return (
    <div
      onDragOver={(e) => {
        if (!accepts) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!accepts) return;
        e.preventDefault();
        onDropCampaign(e.dataTransfer.getData("text/plain"), day);
      }}
      className={cn("group min-h-[112px] min-w-0 border-b border-r border-surface-active p-1.5 [&:nth-child(7n)]:border-r-0", !day && "bg-surface-card", over && "bg-surface-hover")}
    >
      {day ? (
        <>
          <div className="flex h-5 items-center justify-between">
            <span className={cn("px-1 text-xs text-text-secondary", isToday && "flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground font-medium text-background")} aria-current={isToday ? "date" : undefined}>
              {Number(day.slice(8))}
            </span>
            {canPlan && !isPast ? (
              <Button variant="ghost" size="icon-sm" className="h-5 w-5 text-text-tertiary opacity-0 focus-visible:opacity-100 group-hover:opacity-100" aria-label={`Plan a campaign on ${longDay(day)}`} onClick={() => onPlan(day)}>
                <Plus className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
          <div className="mt-1 space-y-1">
            {shown.map((entry) => <CampaignChip key={entry.campaign.id} entry={entry} movable={canMove(entry.campaign)} onOpen={onOpen} />)}
            {entries.length > shown.length ? (
              <button type="button" onClick={() => onExpand(day)} className="px-1.5 text-[11px] text-text-secondary hover:text-foreground">
                +{entries.length - shown.length} more
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

export function CalendarScreen() {
  const { projectId } = useProject();
  const { can, userId } = useRbac();
  const { openRecordInTab } = useWorkspaceUrl();
  const [campaigns, setCampaigns] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [month, setMonth] = useState(thisMonth);
  const [channel, setChannel] = useState("all");
  const [expandedDay, setExpandedDay] = useState(null);
  const [moving, setMoving] = useState(null);
  const [planDay, setPlanDay] = useState(null);

  const canEdit = can("campaign.campaign.edit");
  const canSend = can("campaign.campaign.send");

  useEffect(() => {
    let alive = true;
    listCampaigns(projectId).then((rows) => {
      if (!alive) return;
      setFailed(rows === null);
      setCampaigns(rows ?? []);
      setLoadedFor(projectId);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const visible = useMemo(() => campaigns.filter((c) => channel === "all" || c.channel === channel), [campaigns, channel]);
  const zone = shown().timezone;
  const byDay = useMemo(() => campaignsByDay(visible, zone), [visible, zone]);
  const weeks = useMemo(() => monthWeeks(month.year, month.index), [month]);
  const days = weeks.flat().filter(Boolean);
  const listed = days.filter((d) => byDay.has(d));
  const undated = visible.filter((c) => PLANNED.has(c.status) && !campaignSlot(c, zone));
  const today = todayKey();

  const canMove = (c) => MOVABLE_STATUSES.has(c.status) && (c.status === "scheduled" ? canSend : canEdit || canSend);
  const openEditor = (c) => openRecordInTab(c.id, "All Campaigns");
  const openCampaign = (c) => (canMove(c) ? setMoving({ campaign: c, value: startValue(c, null, zone) }) : openEditor(c));

  const shift = (delta) => {
    setMonth(monthOf(firstOf(month), delta));
    setExpandedDay(null);
  };

  const dropCampaign = (id, day) => {
    const c = campaigns.find((x) => x.id === id);
    if (!c || !canMove(c)) return;
    const value = startValue(c, day, zone);
    if (value !== startValue(c, null, zone)) setMoving({ campaign: c, value });
  };

  const replace = (updated) => {
    setCampaigns((p) => p.map((c) => (c.id === updated.id ? updated : c)));
    const slot = campaignSlot(updated, zone);
    if (slot) setMonth(monthOf(dayKey(slot, zone)));
  };

  const handleCreate = async ({ name, channel: chosen, value }) => {
    const created = await createCampaign(projectId, {
      id: crypto.randomUUID(),
      name,
      channel: chosen,
      type: "regular",
      status: "draft",
      content: chosen === "email" ? emptyDocument() : { body: "" },
      audience: {},
      ab: {},
      createdBy: userId,
      ...movedSchedule({}, value, zone),
    });
    if (!created) {
      toast.error("Couldn't create the campaign.");
      return;
    }
    setPlanDay(null);
    openEditor(created);
  };

  // A new plan starts tomorrow, or on the first of a later month being looked at.
  const defaultDay = () => {
    const tomorrow = shiftDate(today, 1);
    return days[0] > tomorrow ? days[0] : tomorrow;
  };

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading the calendar" />
      </MainScreenWrapper>
    );
  }

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Calendar"
        description="Every sent, scheduled and planned campaign by date."
        actions={
          canEdit ? (
            <Button onClick={() => setPlanDay(defaultDay())}>
              <Plus className="h-4 w-4" /> Plan a campaign
            </Button>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold text-foreground">{monthTitle(month)}</h2>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon-sm" onClick={() => shift(-1)} className="bg-surface-card" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
            <Button variant="outline" size="icon-sm" onClick={() => shift(1)} className="bg-surface-card" aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setMonth(thisMonth())} className="text-muted-foreground">Today</Button>
        </div>
        <FilterDropdown value={channel} onValueChange={setChannel} options={CHANNEL_FILTER_OPTIONS} height="h-9" />
      </div>

      {failed ? (
        <EmptyState icon={CalendarDays} title="Couldn't load campaigns" description="Refresh the page to try again." className="rounded-xl border border-border bg-surface-subtle" />
      ) : (
        <>
          <SectionCard bodyPadding={false} className="hidden sm:block">
            <div className="grid grid-cols-7 border-b border-border bg-surface-subtle">
              {WEEKDAYS.map((w) => <div key={w} className="px-3 py-2 text-center text-[11px] font-medium uppercase tracking-wider text-text-secondary">{w}</div>)}
            </div>
            <div className="grid grid-cols-7">
              {weeks.flat().map((day, i) => (
                <DayCell
                  key={day || `pad-${i}`}
                  day={day}
                  entries={byDay.get(day) || []}
                  isToday={day === today}
                  isPast={!!day && day < today}
                  canPlan={canEdit}
                  canMove={canMove}
                  expanded={expandedDay === day}
                  onExpand={setExpandedDay}
                  onOpen={openCampaign}
                  onPlan={setPlanDay}
                  onDropCampaign={dropCampaign}
                />
              ))}
            </div>
          </SectionCard>

          <div className="space-y-4 sm:hidden">
            {listed.length ? (
              listed.map((day) => (
                <div key={day} className="space-y-1.5">
                  <p className="text-xs font-medium text-text-secondary">{longDay(day)}</p>
                  {byDay.get(day).map((entry) => <CampaignChip key={entry.campaign.id} entry={entry} movable={false} onOpen={openCampaign} />)}
                </div>
              ))
            ) : (
              <EmptyState icon={CalendarDays} title="Nothing this month" description="Campaigns with a date show up here." className="rounded-xl border border-border bg-surface-subtle" />
            )}
          </div>

          <p className="text-xs text-text-tertiary">
            Times are in the workspace time zone ({shownZone()}). A dashed outline means it is planned but not scheduled.
            {canEdit || canSend ? " Drag a campaign to another day, or open it, to move it." : ""}
          </p>
        </>
      )}

      {undated.length ? (
        <SectionCard title="No date yet" description="Drafts and approved campaigns without a planned date." bodyPadding={false}>
          <ul className="divide-y divide-border">
            {undated.slice(0, MAX_UNDATED).map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <button type="button" onClick={() => openEditor(c)} className="min-w-0 truncate text-left text-sm font-medium text-foreground hover:underline">{c.name}</button>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusPill status={c.status} map={CAMPAIGN_STATUS_MAP} />
                  {canMove(c) ? (
                    <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={() => setMoving({ campaign: c, value: startValue(c, defaultDay(), zone) })}>
                      <CalendarPlus className="h-3.5 w-3.5" /> Pick a date
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {undated.length > MAX_UNDATED ? <p className="border-t border-border px-5 py-2.5 text-xs text-text-tertiary">And {formatNumber(undated.length - MAX_UNDATED)} more under All Campaigns.</p> : null}
        </SectionCard>
      ) : null}

      {moving ? (
        <ScheduleDialog
          key={moving.campaign.id}
          campaign={moving.campaign}
          projectId={projectId}
          initialValue={moving.value}
          canEdit={canEdit}
          canSend={canSend}
          onClose={() => setMoving(null)}
          onSaved={replace}
          onOpenEditor={openEditor}
        />
      ) : null}
      {planDay ? <NewCampaignDialog key={planDay} initialValue={`${planDay}T09:00`} onClose={() => setPlanDay(null)} onCreate={handleCreate} /> : null}
    </MainScreenWrapper>
  );
}

export default CalendarScreen;
