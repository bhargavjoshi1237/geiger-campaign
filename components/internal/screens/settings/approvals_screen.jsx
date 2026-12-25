"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Eye, Pencil, ShieldCheck } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { APPROVAL_STATUS_MAP, CHANNEL_MAP, OUTLINE_BUTTON, formatDate, formatNumber } from "@/components/internal/screens/campaigns/constants";
import { useMemberNames } from "@/components/internal/screens/campaigns/editor/use_campaign_support";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { getApprovalPolicy, listApprovalRequests, saveApprovalPolicy, updateApprovalRequest } from "@/lib/supabase/approvals";
import { updateCampaign } from "@/lib/supabase/campaigns";
import { applyDecision, campaignStatusAfter, canDecide, policyShape } from "@/lib/campaigns/approval_rules";
import { DECIDE, PolicyCard } from "./approvals/policy_card";
import { RequestEditor } from "./approvals/request_editor";
import { ActionMenu, Button, DataTable, EmptyState, LoadingArea, ScreenHeader, SearchInput, StatsBar, StatusPill, Toolbar } from "@geiger/ui";

const STATUS_FILTER_OPTIONS = [{ value: "all", label: "All statuses" }, ...Object.entries(APPROVAL_STATUS_MAP).map(([value, m]) => ({ value, label: m.label }))];

const DECISION_DONE = { approved: "Approved", rejected: "Rejected", changes_requested: "Asked for changes to" };

const nameOfRequest = (r) => r.campaignName || "Untitled campaign";

export function ApprovalsScreen() {
  const { projectId } = useProject();
  const { can, userId, roles, grants } = useRbac();
  const { recordId, openRecord, closeRecord, openRecordInTab } = useWorkspaceUrl();
  const { members, nameOf } = useMemberNames(projectId);
  const [requests, setRequests] = useState([]);
  const [policy, setPolicy] = useState(() => policyShape(null));
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const canDecideKey = can(DECIDE);
  const canManage = can("campaign.settings.manage");
  const roleKeys = useMemo(() => {
    const held = new Set(grants.filter((g) => g.status === "active").map((g) => g.roleId));
    return roles.filter((r) => held.has(r.id)).map((r) => r.key);
  }, [roles, grants]);

  const load = useCallback(() => Promise.all([getApprovalPolicy(projectId), listApprovalRequests(projectId)]), [projectId]);

  const apply = useCallback(
    ([savedPolicy, rows]) => {
      setPolicy(policyShape(savedPolicy));
      setFailed(rows === null);
      setRequests(rows ?? []);
      setLoadedFor(projectId);
    },
    [projectId],
  );

  useEffect(() => {
    let alive = true;
    load().then((result) => {
      if (alive) apply(result);
    });
    return () => {
      alive = false;
    };
  }, [load, apply]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      return !q || `${nameOfRequest(r)} ${nameOf(r.requestedBy)}`.toLowerCase().includes(q);
    });
  }, [requests, query, statusFilter, nameOf]);

  const stats = useMemo(() => {
    const count = (s) => formatNumber(requests.filter((r) => r.status === s).length);
    const forYou = canDecideKey ? requests.filter((r) => r.status === "pending" && canDecide({ policy, request: r, userId, roleKeys }).allowed).length : 0;
    return [
      { label: "Pending", value: count("pending") },
      { label: "Waiting for you", value: formatNumber(forYou) },
      { label: "Approved", value: count("approved") },
      { label: "Rejected", value: count("rejected") },
    ];
  }, [requests, policy, userId, roleKeys, canDecideKey]);

  const pager = usePagination(filtered, { resetKey: `${query}|${statusFilter}` });

  const changePolicy = async (patch) => {
    const previous = policy;
    setPolicy((p) => ({ ...p, ...patch }));
    setSavingPolicy(true);
    const saved = await saveApprovalPolicy(projectId, patch);
    setSavingPolicy(false);
    if (!saved) {
      setPolicy(previous);
      toast.error("Couldn't save the policy.");
      return false;
    }
    setPolicy(policyShape(saved));
    toast.success("Approval policy saved.");
    return true;
  };

  // A decision moves the campaign out of "In review". Sending only depends on the request, so a failure here is harmless.
  const moveCampaign = async (campaign, status) => {
    if (status && campaign?.status === "in_review" && can("campaign.campaign.edit")) await updateCampaign(campaign.id, { status });
  };

  const saveRequest = async (request, patch) => {
    setBusyId(request.id);
    const saved = await updateApprovalRequest(request.id, patch);
    if (!saved) {
      apply(await load());
      toast.error("Couldn't save. The request may have changed, so it was loaded again.");
    } else {
      setRequests((p) => p.map((r) => (r.id === saved.id ? saved : r)));
    }
    setBusyId(null);
    return saved;
  };

  const handleDecide = async (request, decision, note, campaign) => {
    const saved = await saveRequest(request, applyDecision(request, { decision, userId, note, minApprovals: policy.minApprovals }));
    if (!saved) return;
    await moveCampaign(campaign, campaignStatusAfter(saved.status));
    toast.success(saved.status === "pending" ? "Your approval is saved. More approvals are needed." : `${DECISION_DONE[saved.status]} “${nameOfRequest(request)}”.`);
  };

  const handleWithdraw = async (request, campaign) => {
    const saved = await saveRequest(request, { status: "withdrawn", decidedBy: userId, decidedAt: new Date().toISOString() });
    if (!saved) return;
    await moveCampaign(campaign, "draft");
    toast.success(`Withdrew “${nameOfRequest(request)}”.`);
  };

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading approvals" />
      </MainScreenWrapper>
    );
  }

  const openCampaign = (id) => openRecordInTab(id, "All Campaigns");

  const open = requests.find((r) => r.id === recordId);
  if (open) {
    return (
      <RequestEditor
        key={open.id}
        request={open}
        policy={policy}
        projectId={projectId}
        userId={userId}
        roleKeys={roleKeys}
        canDecideKey={canDecideKey}
        busy={busyId === open.id}
        nameOf={nameOf}
        onBack={closeRecord}
        onDecide={handleDecide}
        onWithdraw={handleWithdraw}
        onOpenCampaign={openCampaign}
      />
    );
  }

  const filtersActive = query || statusFilter !== "all";
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
  };

  const columns = [
    {
      key: "campaign",
      header: "Campaign",
      render: (r) => (
        <div className="flex min-w-0 flex-col">
          <span className="max-w-[300px] truncate font-medium text-foreground">{nameOfRequest(r)}</span>
          <span className="max-w-[300px] truncate text-xs text-text-secondary">{[CHANNEL_MAP[r.channel]?.label, r.subject].filter(Boolean).join(" · ")}</span>
        </div>
      ),
    },
    { key: "requestedBy", header: "Submitted by", className: "text-muted-foreground", render: (r) => nameOf(r.requestedBy) },
    { key: "recipients", header: "Recipients", align: "right", className: "tabular-nums text-muted-foreground", render: (r) => (r.recipients == null ? "—" : formatNumber(r.recipients)) },
    { key: "createdAt", header: "Submitted", className: "whitespace-nowrap text-muted-foreground", render: (r) => formatDate(r.createdAt) },
    { key: "status", header: "Status", className: "whitespace-nowrap", render: (r) => <StatusPill status={r.status} map={APPROVAL_STATUS_MAP} /> },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (r) => (
        <ActionMenu
          label={`Actions for ${nameOfRequest(r)}`}
          items={[
            { label: r.status === "pending" ? "Review" : "View request", icon: Pencil, onSelect: () => openRecord(r.id) },
            { label: "Open campaign", icon: Eye, onSelect: () => openCampaign(r.campaignId) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Approvals" description="Have someone check campaigns before they go out." />

      <StatsBar stats={stats} columns={4} />

      <div className="space-y-8">
        <PolicyCard policy={policy} members={members} roles={roles} canManage={canManage} saving={savingPolicy} onChange={changePolicy} />

        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Requests</h2>

          <Toolbar>
            <FilterDropdown value={statusFilter} onValueChange={setStatusFilter} options={STATUS_FILTER_OPTIONS} height="h-9" />
            <SearchInput value={query} onChange={setQuery} placeholder="Search by campaign or person…" />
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
                    icon={ShieldCheck}
                    title={failed ? "Couldn't load requests" : filtersActive ? "No matches" : "No requests yet"}
                    description={
                      failed
                        ? "Refresh the page to try again."
                        : filtersActive
                          ? "Try a different search or filter."
                          : policy.required
                            ? "A campaign shows up here once someone submits it for review."
                            : "Turn on “Require approval before sending” to start."
                    }
                    action={!failed && filtersActive ? <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button> : null}
                  />
                </div>
              }
            />
            <ListPagination {...pager} itemLabel="requests" />
          </div>
        </div>
      </div>
    </MainScreenWrapper>
  );
}

export default ApprovalsScreen;
