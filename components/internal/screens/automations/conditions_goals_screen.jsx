"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, GitFork, Loader2, Pencil, Plus, Target, Trash2 } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import {
  countGoalConversions,
  createConditionSet,
  createGoal,
  listConditionSets,
  listGoals,
  softDeleteConditionSet,
  softDeleteGoal,
  updateConditionSet,
  updateGoal,
} from "@/lib/supabase/automation_library";
import { listAutomations } from "@/lib/supabase/automations";
import { listCustomFields } from "@/lib/supabase/custom_fields";
import { listLists } from "@/lib/supabase/lists";
import { listTags } from "@/lib/supabase/tags";
import { KIND_COPY, OUTLINE_BUTTON, formatDate, formatNumber } from "./constants";
import { ruleText, useRuleFields } from "./rule_builder";
import { CreateConditionDialog, CreateGoalDialog } from "./conditions_goals/create_dialogs";
import { ConditionEditor, GoalEditor } from "./conditions_goals/library_editors";
import { goalText, libraryUsage } from "./conditions_goals/library_usage";
import {
  ActionMenu,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  LoadingArea,
  ScreenHeader,
  SearchInput,
  StatsBar,
  Toolbar,
} from "@geiger/ui";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";

const VIEW_OPTIONS = [
  { value: "conditions", label: "Conditions" },
  { value: "goals", label: "Goals" },
];
const USE_OPTIONS = [
  { value: "all", label: "Used or not" },
  { value: "used", label: "In use" },
  { value: "unused", label: "Not used" },
];

// The two saved kinds share one list, one URL record param and one delete dialog.
const KINDS = {
  conditions: { noun: "condition", icon: GitFork, create: createConditionSet, update: updateConditionSet, remove: softDeleteConditionSet, empty: "Save a set of contact rules here, then pick it in any workflow or journey." },
  goals: { noun: "goal", icon: Target, create: createGoal, update: updateGoal, remove: softDeleteGoal, empty: "Save what success looks like, then track it in any workflow or journey." },
};

const EMPTY = { conditions: [], goals: [], automations: [], conversions: null, lists: [], customFields: [], tags: [], failed: false, usageFailed: false };
const capital = (s) => s[0].toUpperCase() + s.slice(1);
const inAutomations = (n) => `${formatNumber(n)} ${n === 1 ? "automation" : "automations"}`;

function DeleteDialog({ target, usedIn, usageFailed, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const { noun } = KINDS[target.kind];
  const names = `${usedIn.slice(0, 3).map((a) => a.name).join(", ")}${usedIn.length > 3 ? ` and ${usedIn.length - 3} more` : ""}`;
  const effect = noun === "goal" ? "They stop counting contacts who reach it" : "Contacts at that step take the No path";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {noun}</DialogTitle>
          <DialogDescription>
            Delete <span className="font-medium text-foreground">{target.record.name}</span>?{" "}
            {usedIn.length ? `It is used in ${names}. ${effect} until you pick another one.` : usageFailed ? "We couldn't check whether an automation uses it." : "No automation uses it."} This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            className="bg-red-500/90 text-white hover:bg-red-500"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm(target);
              setBusy(false);
            }}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConditionsGoalsScreen() {
  const { projectId } = useProject();
  const { can, userId } = useRbac();
  const { recordId, openRecord, openRecordInTab, closeRecord } = useWorkspaceUrl();
  const [data, setData] = useState(EMPTY);
  const [loadedFor, setLoadedFor] = useState(null);
  const [view, setView] = useState("conditions");
  const [query, setQuery] = useState("");
  const [useFilter, setUseFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const canEdit = can("campaign.automation.edit");

  useEffect(() => {
    let alive = true;
    Promise.all([
      listConditionSets(projectId),
      listGoals(projectId),
      listAutomations(projectId),
      countGoalConversions(projectId),
      listLists(projectId),
      listCustomFields(projectId),
      listTags(projectId),
    ]).then(([conditions, goals, automations, conversions, lists, customFields, tags]) => {
      if (!alive) return;
      setData({
        conditions: conditions ?? [],
        goals: goals ?? [],
        automations: automations ?? [],
        conversions,
        lists: lists ?? [],
        customFields: customFields ?? [],
        tags: tags ?? [],
        failed: conditions === null || goals === null,
        usageFailed: automations === null,
      });
      setLoadedFor(projectId);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const fields = useRuleFields({ lists: data.lists, customFields: data.customFields, tags: data.tags });
  const usage = useMemo(() => libraryUsage(data.automations), [data.automations]);
  const usedIn = (id) => usage.get(id) || [];
  const conversionsOf = (id) => (data.conversions === null ? null : data.conversions[id] || 0);
  const logicOf = (key, r) => {
    if (key === "goals") return goalText(r);
    return r.conditions.map((c) => ruleText(c, fields)).join(r.match === "any" ? " or " : " and ") || "No rules yet, so every contact matches";
  };

  // A record opened from the URL decides the view, so Back lands on its list.
  const openCondition = data.conditions.find((c) => c.id === recordId);
  const openGoal = data.goals.find((g) => g.id === recordId);
  const shownView = openCondition ? "conditions" : openGoal ? "goals" : view;
  if (shownView !== view) setView(shownView);
  const kind = KINDS[view];

  const q = query.trim().toLowerCase();
  const filtered = data[view].filter((r) => {
    if (useFilter !== "all" && usage.has(r.id) !== (useFilter === "used")) return false;
    return !q || `${r.name} ${r.description} ${logicOf(view, r)}`.toLowerCase().includes(q);
  });
  const pager = usePagination(filtered, { resetKey: `${view}|${query}|${useFilter}` });

  const setRows = (key, fn) => setData((d) => ({ ...d, [key]: fn(d[key]) }));

  const handleCreate = async (input) => {
    const created = await kind.create(projectId, { id: crypto.randomUUID(), createdBy: userId, ...input });
    if (!created) {
      toast.error(`Couldn't create the ${kind.noun}.`);
      return;
    }
    setRows(view, (rows) => [created, ...rows]);
    setCreateOpen(false);
    openRecord(created.id);
  };

  const handleDuplicate = async (r) => {
    const { name, description, match, conditions, event, filters, windowDays } = r;
    const content = view === "goals" ? { event, filters, windowDays } : { match, conditions };
    const created = await kind.create(projectId, { id: crypto.randomUUID(), createdBy: userId, name: `${name} (copy)`, description, ...content });
    if (!created) {
      toast.error(`Couldn't duplicate the ${kind.noun}.`);
      return;
    }
    setRows(view, (rows) => [created, ...rows]);
    toast.success(`${capital(kind.noun)} duplicated.`);
  };

  const saveAs = (key) => async (id, patch) => {
    const saved = await KINDS[key].update(id, patch);
    if (!saved) {
      toast.error(`Couldn't save the ${KINDS[key].noun}.`);
      return null;
    }
    setRows(key, (rows) => rows.map((r) => (r.id === id ? saved : r)));
    toast.success(`${capital(KINDS[key].noun)} saved.`);
    return saved;
  };

  const handleDelete = async ({ kind: key, record }) => {
    if (!(await KINDS[key].remove(record.id))) {
      toast.error(`Couldn't delete the ${KINDS[key].noun}.`);
      return;
    }
    setDeleteTarget(null);
    if (record.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    setRows(key, (rows) => rows.filter((r) => r.id !== record.id));
    toast.success(`Deleted "${record.name}".`);
  };

  const openAutomation = (a) => openRecordInTab(a.id, KIND_COPY[a.kind]?.title || "Workflows");

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading conditions and goals" />
      </MainScreenWrapper>
    );
  }

  const deleteDialog = deleteTarget ? (
    <DeleteDialog target={deleteTarget} usedIn={usedIn(deleteTarget.record.id)} usageFailed={data.usageFailed} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} />
  ) : null;
  const editorProps = (key, record) => ({
    record,
    usedIn: usedIn(record.id),
    usageFailed: data.usageFailed,
    canEdit,
    onBack: closeRecord,
    onSave: saveAs(key),
    onDelete: (r) => setDeleteTarget({ kind: key, record: r }),
    onOpenAutomation: openAutomation,
  });

  if (openCondition) {
    return (
      <>
        <ConditionEditor key={openCondition.id} {...editorProps("conditions", openCondition)} fields={fields} />
        {deleteDialog}
      </>
    );
  }
  if (openGoal) {
    return (
      <>
        <GoalEditor key={openGoal.id} {...editorProps("goals", openGoal)} projectId={projectId} conversions={conversionsOf(openGoal.id)} />
        {deleteDialog}
      </>
    );
  }

  const isGoals = view === "goals";
  const filtersActive = query || useFilter !== "all";
  const createButton = canEdit ? (
    <Button onClick={() => setCreateOpen(true)}>
      <Plus className="h-4 w-4" /> New {kind.noun}
    </Button>
  ) : null;
  const clearFilters = () => {
    setQuery("");
    setUseFilter("all");
  };

  const stats = [
    { label: "Conditions", value: formatNumber(data.conditions.length) },
    { label: "Goals", value: formatNumber(data.goals.length) },
    { label: "In use", value: data.usageFailed ? "—" : formatNumber([...data.conditions, ...data.goals].filter((r) => usage.has(r.id)).length) },
    { label: "Reached a saved goal", value: data.conversions === null ? "—" : formatNumber(Object.values(data.conversions).reduce((s, n) => s + n, 0)) },
  ];

  const columns = [
    { key: "name", header: capital(kind.noun), className: "font-medium text-foreground", render: (r) => <span className="line-clamp-1 max-w-[260px]">{r.name}</span> },
    { key: "logic", header: isGoals ? "Reached when" : "Rules", className: "text-sm text-muted-foreground", render: (r) => <span className="line-clamp-2 max-w-[420px]">{logicOf(view, r)}</span> },
    {
      key: "usedIn",
      header: "Used in",
      className: "whitespace-nowrap tabular-nums text-muted-foreground",
      render: (r) => (data.usageFailed ? "—" : usage.has(r.id) ? inAutomations(usedIn(r.id).length) : "Not used"),
    },
    isGoals
      ? { key: "conversions", header: "Reached by", className: "tabular-nums text-foreground", render: (r) => (conversionsOf(r.id) === null ? "—" : formatNumber(conversionsOf(r.id))) }
      : { key: "updated", header: "Updated", className: "whitespace-nowrap text-muted-foreground", render: (r) => formatDate(r.updatedAt || r.createdAt) },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (r) => (
        <ActionMenu
          label={`Actions for ${r.name}`}
          items={[
            { label: canEdit ? "Edit" : "View", icon: Pencil, onSelect: () => openRecord(r.id) },
            canEdit && { label: "Duplicate", icon: Copy, onSelect: () => handleDuplicate(r) },
            canEdit && { separator: true },
            canEdit && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget({ kind: view, record: r }) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Conditions & Goals" description="Rules and goals you set up once and reuse across workflows and journeys." actions={createButton} />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={view} onValueChange={setView} options={VIEW_OPTIONS} height="h-9" />
          <FilterDropdown value={useFilter} onValueChange={setUseFilter} options={USE_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder={`Search ${view}…`} />
      </Toolbar>

      <div className="space-y-5">
        <DataTable
          columns={columns}
          data={pager.pageItems}
          getRowKey={(r) => r.id}
          onRowClick={(r) => openRecord(r.id)}
          empty={
            <div className="rounded-xl border border-border bg-surface-subtle">
              <EmptyState
                icon={kind.icon}
                title={data.failed ? `Couldn't load ${view}` : filtersActive ? "No matches" : `No saved ${view} yet`}
                description={data.failed ? "Refresh the page to try again." : filtersActive ? "Try a different search or filter." : kind.empty}
                action={data.failed ? null : filtersActive ? <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button> : createButton}
              />
            </div>
          }
        />
        <ListPagination {...pager} itemLabel={view} />
      </div>

      {createOpen && !isGoals ? <CreateConditionDialog fields={fields} onClose={() => setCreateOpen(false)} onCreate={handleCreate} /> : null}
      {createOpen && isGoals ? <CreateGoalDialog projectId={projectId} onClose={() => setCreateOpen(false)} onCreate={handleCreate} /> : null}
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default ConditionsGoalsScreen;
