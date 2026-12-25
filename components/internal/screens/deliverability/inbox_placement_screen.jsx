"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Eye, Loader2, Plus, RotateCcw, Target, Trash2 } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { apiPost } from "@/lib/api/client";
import { listCampaigns } from "@/lib/supabase/campaigns";
import { createPlacementTest, getPlacementTest, listPlacementTests, normalizePlacementTest, softDeletePlacementTest, updatePlacementTest } from "@/lib/supabase/placement_tests";
import { DELIVERABILITY_MANAGE, DeleteDialog, OUTLINE_BUTTON, PRIMARY_BUTTON, formatDateTime, number } from "./deliverability_kit";
import { PlacementEditor, SetupFields, fromForm, toForm } from "./placement/placement_editor";
import { TEST_STATUS_MAP, recordPlacement, seedsText, summaryOf, testProblem } from "./placement/placement_model";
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
  StatusPill,
  Toolbar,
} from "@geiger/ui";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";

const STATUS_FILTER_OPTIONS = [{ value: "all", label: "All tests" }, ...Object.entries(TEST_STATUS_MAP).map(([value, m]) => ({ value, label: m.label }))];
const percent = (n) => (n === null ? "—" : `${n}%`);

function CreateTestDialog({ campaigns, seeds, onClose, onCreate }) {
  const [form, setForm] = useState(() => ({ ...toForm({ contentSource: campaigns.length ? "campaign" : "custom" }), seedText: seedsText(seeds) }));
  const [saving, setSaving] = useState(false);
  const problem = testProblem(form);

  const submit = async (e) => {
    e.preventDefault();
    if (problem || saving) return;
    setSaving(true);
    await onCreate(fromForm(form));
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>New placement test</DialogTitle>
            <DialogDescription>Send a real email to mailboxes you own, then record where it landed. Nothing is sent until you press Send test.</DialogDescription>
          </DialogHeader>
          <SetupFields form={form} set={(key) => (value) => setForm((f) => ({ ...f, [key]: value }))} campaigns={campaigns} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" className={PRIMARY_BUTTON} disabled={!!problem || saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create test
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function InboxPlacementScreen() {
  const { projectId } = useProject();
  const { can, userId } = useRbac();
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const [tests, setTests] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const canManage = can(DELIVERABILITY_MANAGE);

  useEffect(() => {
    let alive = true;
    Promise.all([listPlacementTests(projectId), listCampaigns(projectId)]).then(([rows, all]) => {
      if (!alive) return;
      setFailed(rows === null);
      setTests(rows ?? []);
      setCampaigns((all ?? []).filter((c) => c.channel === "email"));
      setLoadedFor(projectId);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tests.filter((t) => (statusFilter === "all" || t.status === statusFilter) && (!q || `${t.name} ${t.subject}`.toLowerCase().includes(q)));
  }, [tests, query, statusFilter]);

  const stats = useMemo(() => {
    const latest = tests.find((t) => t.sentAt && summaryOf(t).recorded);
    const summary = latest ? summaryOf(latest) : null;
    return [
      { label: "Tests", value: number(tests.length) },
      { label: "Need your results", value: number(tests.filter((t) => t.status === "awaiting_results").length) },
      { label: "Latest in the inbox", value: summary ? percent(summary.inboxRate) : "—" },
      { label: "Latest in spam", value: summary ? percent(summary.spamRate) : "—" },
    ];
  }, [tests]);

  const pager = usePagination(filtered, { resetKey: `${query}|${statusFilter}` });
  const replace = (saved) => setTests((p) => p.map((t) => (t.id === saved.id ? saved : t)));

  const handleCreate = async (input) => {
    const created = await createPlacementTest(projectId, { id: crypto.randomUUID(), status: "draft", createdBy: userId, ...input });
    if (!created) {
      toast.error("Couldn't create the test.");
      return;
    }
    setTests((p) => [created, ...p]);
    setCreateOpen(false);
    openRecord(created.id);
  };

  const handleSave = async (id, patch, { quiet = false } = {}) => {
    const saved = await updatePlacementTest(id, patch);
    if (!saved) {
      toast.error("Couldn't save the test.");
      return null;
    }
    replace(saved);
    if (!quiet) toast.success("Test saved.");
    return saved;
  };

  const handleSend = async (id) => {
    const res = await apiPost(`/api/projects/${projectId}/deliverability/placement/${id}/send`);
    if (!res.ok) {
      toast.error(res.error || "Couldn't send the test.");
      const fresh = await getPlacementTest(projectId, id);
      if (fresh) replace(fresh);
      return;
    }
    const sent = normalizePlacementTest(res.data.test);
    replace(sent);
    const { total } = summaryOf(sent);
    if (!total) toast.error("None of the copies could be sent. See Results for the reason.");
    else toast.success(`Sent to ${total} of ${sent.results.length} ${sent.results.length === 1 ? "mailbox" : "mailboxes"}. Now record where each copy landed.`);
  };

  const handleRecord = async (test, email, placement) => {
    const saved = await updatePlacementTest(test.id, recordPlacement(test, email, placement));
    if (saved) replace(saved);
    else toast.error("Couldn't save the result.");
  };

  const handleRepeat = (t) => handleCreate({ name: t.name, contentSource: t.contentSource, campaignId: t.campaignId, subject: t.contentSource === "campaign" ? "" : t.subject, html: t.html, seeds: t.seeds });

  const handleDelete = async (t) => {
    setDeleteTarget(null);
    if (!(await softDeletePlacementTest(t.id))) {
      toast.error("Couldn't delete the test.");
      return;
    }
    if (t.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    setTests((p) => p.filter((x) => x.id !== t.id));
    toast.success(`Deleted "${t.name}".`);
  };

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading placement tests" />
      </MainScreenWrapper>
    );
  }

  const deleteDialog = <DeleteDialog target={deleteTarget} label={deleteTarget?.name} noun="test" onCancel={() => setDeleteTarget(null)} onConfirm={handleDelete} />;

  const open = tests.find((t) => t.id === recordId);
  if (open) {
    return (
      <>
        <PlacementEditor
          key={open.id}
          record={open}
          campaigns={campaigns}
          canManage={canManage}
          onBack={closeRecord}
          onSave={handleSave}
          onSend={handleSend}
          onRecord={handleRecord}
          onRepeat={handleRepeat}
          onDelete={setDeleteTarget}
        />
        {deleteDialog}
      </>
    );
  }

  const filtersActive = query || statusFilter !== "all";
  const createButton = canManage ? (
    <Button className={PRIMARY_BUTTON} onClick={() => setCreateOpen(true)}>
      <Plus className="h-4 w-4" /> New test
    </Button>
  ) : null;

  const columns = [
    {
      key: "name",
      header: "Test",
      render: (t) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground">
            <Target className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="max-w-[260px] truncate font-medium text-foreground">{t.name}</span>
            <span className="max-w-[260px] truncate text-xs text-text-secondary">{t.subject || campaigns.find((c) => c.id === t.campaignId)?.name || "No subject yet"}</span>
          </div>
        </div>
      ),
    },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (t) => <StatusPill status={t.status} map={TEST_STATUS_MAP} /> },
    { key: "seeds", header: "Mailboxes", className: "tabular-nums text-muted-foreground", render: (t) => number(t.seeds.length) },
    { key: "inbox", header: "Inbox", className: "tabular-nums text-foreground", render: (t) => percent(summaryOf(t).inboxRate) },
    { key: "spam", header: "Spam", className: "tabular-nums text-muted-foreground", render: (t) => percent(summaryOf(t).spamRate) },
    { key: "sent", header: "Sent", className: "whitespace-nowrap text-muted-foreground", render: (t) => (t.sentAt ? formatDateTime(t.sentAt) : "Not yet") },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (t) => (
        <ActionMenu
          label={`Actions for ${t.name}`}
          items={[
            { label: "Open", icon: Eye, onSelect: () => openRecord(t.id) },
            canManage && t.sentAt && { label: "Test again", icon: RotateCcw, onSelect: () => handleRepeat(t) },
            canManage && { separator: true },
            canManage && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(t) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Inbox Placement" description="Send a test to mailboxes you own and record whether it reached the inbox." actions={createButton} />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={STATUS_FILTER_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search tests…" />
      </Toolbar>

      <div className="space-y-5">
        <DataTable
          columns={columns}
          data={pager.pageItems}
          getRowKey={(t) => t.id}
          onRowClick={(t) => openRecord(t.id)}
          empty={
            <div className="rounded-xl border border-border bg-surface-subtle">
              <EmptyState
                icon={Target}
                title={failed ? "Couldn't load tests" : filtersActive ? "No matches" : "No placement tests yet"}
                description={
                  failed ? "Refresh the page to try again." : filtersActive ? "Try a different search or filter." : "You need a few mailboxes you can sign in to, such as a Gmail and an Outlook address."
                }
                action={
                  failed ? null : filtersActive ? (
                    <Button
                      variant="outline"
                      className={OUTLINE_BUTTON}
                      onClick={() => {
                        setQuery("");
                        setStatusFilter("all");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    createButton
                  )
                }
              />
            </div>
          }
        />
        <ListPagination {...pager} itemLabel="tests" />
      </div>

      {createOpen ? <CreateTestDialog campaigns={campaigns} seeds={tests[0]?.seeds || []} onClose={() => setCreateOpen(false)} onCreate={handleCreate} /> : null}
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default InboxPlacementScreen;
