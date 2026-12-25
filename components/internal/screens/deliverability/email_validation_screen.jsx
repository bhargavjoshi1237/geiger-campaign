"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, Eye, ListChecks, RefreshCw, Trash2, Users } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { apiPost } from "@/lib/api/client";
import { REASON_LABELS, RESULT_LABELS } from "@/lib/deliverability/email_check";
import { listEmailValidations, normalizeEmailValidation, softDeleteEmailValidation, VALIDATION_ROW_LIMIT } from "@/lib/supabase/email_validations";
import { createSuppressions, listSuppressions, updateSuppression } from "@/lib/supabase/suppressions";
import { DELIVERABILITY_MANAGE, DeleteDialog, OUTLINE_BUTTON, PRIMARY_BUTTON, formatDateTime, number, plural } from "./deliverability_kit";
import { CheckAddressesDialog, CheckContactsDialog, SuppressDialog } from "./validation/check_dialogs";
import {
  ActionMenu,
  Badge,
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
  SettingRow,
  SettingsList,
  StatsBar,
  StatusPill,
  Toolbar,
} from "@geiger/ui";

const RESULT_MAP = {
  valid: { label: RESULT_LABELS.valid, variant: "success" },
  risky: { label: RESULT_LABELS.risky, variant: "warning" },
  invalid: { label: RESULT_LABELS.invalid, variant: "danger" },
  unknown: { label: RESULT_LABELS.unknown, variant: "neutral" },
};
const RESULT_MEANING = {
  valid: "The domain accepts email. We can't see whether the mailbox itself exists.",
  risky: "Email may arrive, but this kind of address bounces or complains more often.",
  invalid: "Email to this address can't arrive.",
  unknown: "The domain couldn't be looked up. Check it again later.",
};
const RESULT_FILTER_OPTIONS = [{ value: "all", label: "All results" }, ...Object.entries(RESULT_LABELS).map(([value, label]) => ({ value, label }))];

// Sends ignore a suppression once its end date has passed.
const isActive = (s) => !s.expiresAt || Date.parse(s.expiresAt) > Date.now();
const reasonText = (r) => r.problem || r.reasons.map((key) => REASON_LABELS[key] || key).join(", ") || "Domain accepts email";

function ResultDialog({ record, suppressed, onClose, actions }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-all pr-6">{record.email}</DialogTitle>
          <DialogDescription>{RESULT_MEANING[record.result]}</DialogDescription>
        </DialogHeader>
        <SettingsList>
          <SettingRow title="Result" control={<StatusPill status={record.result} map={RESULT_MAP} />} />
          <SettingRow title="Why" control={<span className="text-right text-sm text-muted-foreground">{reasonText(record)}</span>} />
          {record.suggestion ? <SettingRow title="Did they mean" control={<span className="break-all text-right font-mono text-xs text-foreground">{record.suggestion}</span>} /> : null}
          <SettingRow title="Mail server" control={<span className="break-all text-right font-mono text-xs text-muted-foreground">{record.mx[0]?.exchange || "None found"}</span>} />
          <SettingRow title="One of your contacts" control={<span className="text-sm text-muted-foreground">{record.contactId ? "Yes" : "No"}</span>} />
          <SettingRow title="Suppressed" control={<span className="text-sm text-muted-foreground">{suppressed ? "Yes, sends skip it" : "No"}</span>} />
          <SettingRow title="Last checked" control={<span className="text-sm text-muted-foreground">{formatDateTime(record.checkedAt)}</span>} />
        </SettingsList>
        {actions ? <DialogFooter>{actions}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}

export function EmailValidationScreen() {
  const { projectId } = useProject();
  const { can, userId } = useRbac();
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();
  const [results, setResults] = useState([]);
  const [suppressions, setSuppressions] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [resultFilter, setResultFilter] = useState("all");
  // "addresses" | "contacts"
  const [checking, setChecking] = useState(null);
  const [suppressing, setSuppressing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const canCheck = can(DELIVERABILITY_MANAGE);
  const canSuppress = can("campaign.contact.edit");

  useEffect(() => {
    let alive = true;
    Promise.all([listEmailValidations(projectId), listSuppressions(projectId)]).then(([rows, blocked]) => {
      if (!alive) return;
      const ok = rows !== null && blocked !== null;
      setFailed(!ok);
      setResults(ok ? rows : []);
      setSuppressions((blocked ?? []).filter(isActive));
      setLoadedFor(projectId);
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const suppressedSet = useMemo(() => new Set(suppressions.filter((s) => s.kind !== "phone").map((s) => s.value)), [suppressions]);
  const isSuppressed = (r) => suppressedSet.has(r.email) || suppressedSet.has(r.domain);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return results.filter((r) => (resultFilter === "all" || r.result === resultFilter) && (!q || `${r.email} ${reasonText(r)}`.toLowerCase().includes(q)));
  }, [results, query, resultFilter]);

  const stats = useMemo(() => {
    const count = (result) => number(results.filter((r) => r.result === result).length);
    return [
      { label: "Checked", value: `${number(results.length)}${results.length >= VALIDATION_ROW_LIMIT ? "+" : ""}` },
      { label: "Valid", value: count("valid") },
      { label: "Risky", value: count("risky") },
      { label: "Invalid", value: count("invalid") },
    ];
  }, [results]);

  const pager = usePagination(filtered, { resetKey: `${query}|${resultFilter}` });

  // New results replace the earlier row for the same address.
  const mergeRows = (rows) => {
    const fresh = rows.map(normalizeEmailValidation);
    const ids = new Set(fresh.map((r) => r.id));
    setResults((p) => [...fresh, ...p.filter((r) => !ids.has(r.id))]);
  };

  const checkAgain = async (r) => {
    setBusyId(r.id);
    const res = await apiPost(`/api/projects/${projectId}/deliverability/validations`, { emails: [r.email] });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "Couldn't check the address.");
      return;
    }
    mergeRows(res.data.rows);
    toast.success(`${r.email} is ${(RESULT_LABELS[res.data.rows[0]?.result] || "checked").toLowerCase()}.`);
  };

  const suppress = async (rows) => {
    // Read the list again first: one address that is already on it would make the whole insert fail.
    const current = await listSuppressions(projectId);
    const onList = new Map((current ?? []).filter((s) => s.kind === "email").map((s) => [s.value, s]));
    const lapsed = rows.map((r) => onList.get(r.email)).filter((s) => s && !isActive(s));
    const created =
      current &&
      (await createSuppressions(
        projectId,
        rows.filter((r) => !onList.has(r.email)).map((r) => ({ kind: "email", value: r.email, reason: "invalid", source: "email_validation", note: reasonText(r), createdBy: userId })),
      ));
    // An entry whose end date has passed is made permanent instead of added twice.
    const renewed = created ? await Promise.all(lapsed.map((s) => updateSuppression(s.id, { expiresAt: null, reason: "invalid", source: "email_validation" }))) : [];
    if (!created || renewed.includes(null)) {
      toast.error("Couldn't add them to the suppression list.");
      return;
    }
    setSuppressions([...created, ...renewed, ...current.filter(isActive)]);
    setSuppressing(null);
    toast.success(`${plural(rows.length, "address is", "addresses are")} on the suppression list.`);
  };

  const handleDelete = async (r) => {
    setDeleteTarget(null);
    if (!(await softDeleteEmailValidation(r.id))) {
      toast.error("Couldn't delete the result.");
      return;
    }
    if (r.id === recordId) closeRecord();
    setResults((p) => p.filter((x) => x.id !== r.id));
    toast.success(`Deleted the result for ${r.email}.`);
  };

  if (loadedFor !== projectId) {
    return (
      <MainScreenWrapper>
        <LoadingArea size={88} label="Loading results" />
      </MainScreenWrapper>
    );
  }

  const open = results.find((r) => r.id === recordId);
  const toSuppress = results.filter((r) => r.result === "invalid" && !isSuppressed(r));
  const filtersActive = query || resultFilter !== "all";
  const checkButton = canCheck ? (
    <Button className={PRIMARY_BUTTON} onClick={() => setChecking("addresses")}>
      <ListChecks className="h-4 w-4" /> Check addresses
    </Button>
  ) : null;

  const columns = [
    {
      key: "email",
      header: "Email",
      render: (r) => (
        <div className="flex min-w-0 flex-col">
          <span className="max-w-[320px] truncate font-mono text-xs text-foreground">{r.email}</span>
          {r.suggestion ? <span className="max-w-[320px] truncate text-xs text-text-secondary">Did they mean {r.suggestion}?</span> : null}
        </div>
      ),
    },
    { key: "result", header: "Result", className: "whitespace-nowrap", render: (r) => <StatusPill status={r.result} map={RESULT_MAP} /> },
    { key: "reason", header: "Why", className: "text-muted-foreground", render: (r) => <span className="line-clamp-2 max-w-[320px]">{reasonText(r)}</span> },
    { key: "suppressed", header: "Sending", className: "whitespace-nowrap", render: (r) => (isSuppressed(r) ? <Badge variant="neutral">Suppressed</Badge> : <span className="text-text-secondary">Allowed</span>) },
    { key: "checked", header: "Checked", className: "whitespace-nowrap text-muted-foreground", render: (r) => formatDateTime(r.checkedAt) },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (r) => (
        <ActionMenu
          label={`Actions for ${r.email}`}
          items={[
            { label: "Details", icon: Eye, onSelect: () => openRecord(r.id) },
            canCheck && { label: "Check again", icon: RefreshCw, disabled: busyId === r.id, onSelect: () => checkAgain(r) },
            canSuppress && !isSuppressed(r) && { label: "Stop sending to it", icon: Ban, onSelect: () => setSuppressing([r]) },
            canCheck && { separator: true },
            canCheck && { label: "Delete result", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(r) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Email Validation"
        description="Find addresses that can't receive email before you send to them."
        actions={
          canCheck ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => setChecking("contacts")}>
                <Users className="h-4 w-4" /> Check contacts
              </Button>
              {checkButton}
            </div>
          ) : null
        }
      />

      <StatsBar stats={stats} />

      {canSuppress && toSuppress.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle px-5 py-3">
          <p className="text-sm text-foreground">
            {plural(toSuppress.length, "invalid address is", "invalid addresses are")} still allowed in sends.
          </p>
          <Button variant="outline" size="sm" className={OUTLINE_BUTTON} onClick={() => setSuppressing(toSuppress)}>
            <Ban className="h-3.5 w-3.5" /> Suppress {toSuppress.length === 1 ? "it" : "them"}
          </Button>
        </div>
      ) : null}

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={resultFilter} onValueChange={setResultFilter} options={RESULT_FILTER_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search addresses…" />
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
                icon={ListChecks}
                title={failed ? "Couldn't load results" : filtersActive ? "No matches" : "Nothing checked yet"}
                description={failed ? "Refresh the page to try again." : filtersActive ? "Try a different search or filter." : "Paste some addresses, or check the contacts you already have."}
                action={
                  failed ? null : filtersActive ? (
                    <Button
                      variant="outline"
                      className={OUTLINE_BUTTON}
                      onClick={() => {
                        setQuery("");
                        setResultFilter("all");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    checkButton
                  )
                }
              />
            </div>
          }
        />
        <ListPagination {...pager} itemLabel="results" />
        <p className="text-xs text-text-tertiary">
          {results.length >= VALIDATION_ROW_LIMIT ? `Showing the latest ${number(VALIDATION_ROW_LIMIT)} results. ` : ""}Valid means the domain accepts email. Whether the mailbox itself exists only shows when you send.
        </p>
      </div>

      {checking === "addresses" ? <CheckAddressesDialog projectId={projectId} onClose={() => setChecking(null)} onRows={mergeRows} /> : null}
      {checking === "contacts" ? <CheckContactsDialog projectId={projectId} onClose={() => setChecking(null)} onRows={mergeRows} /> : null}
      {suppressing ? <SuppressDialog rows={suppressing} onClose={() => setSuppressing(null)} onConfirm={suppress} /> : null}
      {open && !suppressing && !deleteTarget ? (
        <ResultDialog
          record={open}
          suppressed={isSuppressed(open)}
          onClose={closeRecord}
          actions={
            <>
              {canSuppress && !isSuppressed(open) ? (
                <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => setSuppressing([open])}>
                  <Ban className="h-4 w-4" /> Stop sending to it
                </Button>
              ) : null}
              {canCheck ? (
                <Button variant="outline" className={OUTLINE_BUTTON} disabled={busyId === open.id} onClick={() => checkAgain(open)}>
                  <RefreshCw className={busyId === open.id ? "h-4 w-4 animate-spin" : "h-4 w-4"} /> Check again
                </Button>
              ) : null}
            </>
          }
        />
      ) : null}
      <DeleteDialog
        target={deleteTarget}
        label={deleteTarget?.email}
        noun="result"
        description="Only the saved result goes. The contact and the suppression list stay as they are."
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </MainScreenWrapper>
  );
}

export default EmailValidationScreen;
