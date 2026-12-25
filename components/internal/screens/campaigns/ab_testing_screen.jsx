"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BarChart3, ExternalLink, FlaskConical, Loader2, Plus, Trophy } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { AB_METRICS, AB_TEST_ON, defaultAb, normalizeAb } from "@/lib/campaigns/ab";
import { emptyDocument } from "@/lib/email/blocks";
import { createCampaign, listCampaigns } from "@/lib/supabase/campaigns";
import { OUTLINE_BUTTON, campaignDate, formatDate, formatNumber } from "./constants";
import { TestDetail } from "./ab_testing/test_detail";
import { TEST_STATUS_MAP, hasResults, isAbTest, testStatus } from "./ab_testing/test_status";
import { useOpenCampaign } from "./ab_testing/use_open_campaign";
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
  Field,
  Input,
  LoadingArea,
  ScreenHeader,
  SearchInput,
  SegmentedTabs,
  StatsBar,
  StatusPill,
  Toolbar,
} from "@geiger/ui";

const STATUS_FILTER_OPTIONS = [{ value: "all", label: "All statuses" }, ...Object.entries(TEST_STATUS_MAP).map(([value, m]) => ({ value, label: m.label }))];
const TEST_FILTER_OPTIONS = [{ value: "all", label: "All test types" }, ...AB_TEST_ON];

const labelIn = (options, value) => options.find((o) => o.value === value)?.label || options[0].label;

function CreateTestDialog({ onClose, onCreate }) {
  const [name, setName] = useState("");
  const [testOn, setTestOn] = useState("subject");
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    await onCreate({ name: name.trim(), testOn });
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Create A/B test</DialogTitle>
            <DialogDescription>Starts an email campaign with A/B testing on. You write both versions and choose the audience next.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Campaign name" htmlFor="ab-name">
              <Input id="ab-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. January newsletter" autoFocus />
            </Field>
            <Field label="What to test" hint={testOn === "subject" ? "Two subject lines, same email." : "Two versions of the email, same subject."}>
              <SegmentedTabs tabs={AB_TEST_ON} value={testOn} onChange={setTestOn} fullWidth />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create test
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Every A/B test is a campaign with testing on; this screen gathers them and reads their results.
export function ABTestingScreen() {
  const { projectId } = useProject();
  const { can, userId } = useRbac();
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const openCampaign = useOpenCampaign();
  const [campaigns, setCampaigns] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [testFilter, setTestFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const canEdit = can("campaign.campaign.edit");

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

  const tests = useMemo(() => campaigns.filter(isAbTest).map((c) => ({ ...c, test: normalizeAb(c.ab), testState: testStatus(c) })), [campaigns]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tests.filter((t) => {
      if (statusFilter !== "all" && t.testState !== statusFilter) return false;
      if (testFilter !== "all" && t.test.testOn !== testFilter) return false;
      return !q || `${t.name} ${t.subject}`.toLowerCase().includes(q);
    });
  }, [tests, query, statusFilter, testFilter]);

  const stats = useMemo(() => {
    const count = (s) => formatNumber(tests.filter((t) => t.testState === s).length);
    return [
      { label: "Tests", value: formatNumber(tests.length) },
      { label: "Running", value: count("running") },
      { label: "Finished", value: count("finished") },
      { label: "Winner picked", value: formatNumber(tests.filter((t) => t.test.winner).length) },
    ];
  }, [tests]);

  const pager = usePagination(filtered, { resetKey: `${query}|${statusFilter}|${testFilter}` });

  const handleCreate = async ({ name, testOn }) => {
    const created = await createCampaign(projectId, {
      id: crypto.randomUUID(),
      name,
      channel: "email",
      type: "ab_test",
      status: "draft",
      content: emptyDocument(),
      audience: {},
      // Empty follows the workspace's send-time defaults until someone picks a timing.
      sendStrategy: {},
      ab: { ...defaultAb(), enabled: true, testOn },
      createdBy: userId,
    });
    if (!created) {
      toast.error("Couldn't create the test.");
      return;
    }
    setCreateOpen(false);
    openCampaign(created.id, "ab");
  };

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading tests" />
      </MainScreenWrapper>
    );
  }

  const open = tests.find((t) => t.id === recordId);
  if (open) return <TestDetail key={open.id} campaign={open} projectId={projectId} canEdit={canEdit} onBack={closeRecord} onOpenCampaign={openCampaign} />;

  const filtersActive = query || statusFilter !== "all" || testFilter !== "all";
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setTestFilter("all");
  };
  const createButton = canEdit ? (
    <Button onClick={() => setCreateOpen(true)}>
      <Plus className="h-4 w-4" /> Create test
    </Button>
  ) : null;

  const columns = [
    {
      key: "test",
      header: "Test",
      render: (t) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground">
            <FlaskConical className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="max-w-[280px] truncate font-medium text-foreground">{t.name}</span>
            <span className="max-w-[280px] truncate text-xs text-text-secondary">{t.subject || "No subject yet"}</span>
          </div>
        </div>
      ),
    },
    { key: "testing", header: "Testing", className: "text-muted-foreground", render: (t) => labelIn(AB_TEST_ON, t.test.testOn) },
    { key: "metric", header: "Winner by", className: "text-muted-foreground", render: (t) => labelIn(AB_METRICS, t.test.winnerMetric) },
    { key: "date", header: "Send date", className: "whitespace-nowrap text-muted-foreground", render: (t) => formatDate(campaignDate(t)) },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (t) => <StatusPill status={t.testState} map={TEST_STATUS_MAP} /> },
    {
      key: "result",
      header: "Winner",
      className: "whitespace-nowrap",
      render: (t) =>
        t.test.winner ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Trophy className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" /> Version {t.test.winner}
          </span>
        ) : (
          <span className="text-text-secondary">—</span>
        ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (t) => (
        <ActionMenu
          label={`Actions for ${t.name}`}
          items={[
            { label: hasResults(t) ? "View results" : "View setup", icon: BarChart3, onSelect: () => openRecord(t.id) },
            { label: canEdit && t.testState === "setup" ? "Edit in campaign" : "Open campaign", icon: ExternalLink, onSelect: () => openCampaign(t.id, "ab") },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="A/B Testing" description="Send two versions to some people, then the better one to everyone else." actions={createButton} />

      <StatsBar stats={stats} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={STATUS_FILTER_OPTIONS} height="h-9" />
          <FilterDropdown value={testFilter} onValueChange={setTestFilter} options={TEST_FILTER_OPTIONS} height="h-9" />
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
                icon={FlaskConical}
                title={failed ? "Couldn't load tests" : filtersActive ? "No matches" : "No A/B tests yet"}
                description={
                  failed ? "Refresh the page to try again." : filtersActive ? "Try a different search or filter." : "Create one here, or turn on A/B testing in any draft email campaign."
                }
                action={failed ? null : filtersActive ? <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button> : createButton}
              />
            </div>
          }
        />
        <ListPagination {...pager} itemLabel="tests" />
      </div>

      {createOpen ? <CreateTestDialog onClose={() => setCreateOpen(false)} onCreate={handleCreate} /> : null}
    </MainScreenWrapper>
  );
}

export default ABTestingScreen;
