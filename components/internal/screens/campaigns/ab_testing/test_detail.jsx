"use client";

import React from "react";
import { BarChart3, ExternalLink, FlaskConical, Settings2 } from "lucide-react";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { AB_METRICS, AB_TEST_ON, normalizeAb, resolveVariant } from "@/lib/campaigns/ab";
import { renderEmailDocument } from "@/lib/email/blocks";
import { EmailThumbnail } from "../builder/email_preview";
import { abProblems, abSummary } from "../editor/ab_section";
import { VariantTable, useCampaignReport } from "../editor/results_section";
import { OUTLINE_BUTTON, formatDateTime } from "../constants";
import { TEST_STATUS_MAP, hasResults, testStatus } from "./test_status";
import { Badge, Button, EmptyState, LoadingArea, SectionCard, SettingRow, SettingsList } from "@geiger/ui";

const TEST_NAV = [
  { key: "results", label: "Results", icon: BarChart3, desc: "How each version is doing, from real opens and clicks." },
  { key: "setup", label: "Setup", icon: Settings2, desc: "What differs between the versions and how the winner is picked." },
];

const metricLabel = (value) => AB_METRICS.find((m) => m.value === value)?.label || "Open rate";
const testOnLabel = (value) => AB_TEST_ON.find((t) => t.value === value)?.label || "Subject line";
const ReadOut = ({ children }) => <span className="text-sm font-medium text-foreground">{children}</span>;

function VariantCard({ campaign, ab, variant }) {
  const shown = resolveVariant(campaign, variant.key);
  return (
    <div className="min-w-0 rounded-lg border border-border bg-surface-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold text-foreground">Version {variant.key}</span>
        {variant.key === "A" ? <Badge variant="neutral">The campaign</Badge> : null}
      </div>
      <p className="truncate text-sm text-foreground">{(ab.testOn === "subject" && variant.key !== "A" ? variant.subject : shown.subject) || "No subject yet"}</p>
      {shown.preheader ? <p className="truncate text-xs text-text-secondary">{shown.preheader}</p> : null}
      {ab.testOn === "content" ? (
        <EmailThumbnail
          className="mt-3 rounded-lg border border-border"
          html={renderEmailDocument(variant.key === "A" ? campaign.content : variant.content || {}, { subject: shown.subject, placeholders: true, showAllBlocks: true }).html}
        />
      ) : null}
    </div>
  );
}

function Results({ projectId, campaign, ab }) {
  const { loading, report, error } = useCampaignReport(projectId, campaign.id, campaign.updatedAt);
  if (loading) return <LoadingArea size={48} panel label="Loading results" />;
  if (error) return <EmptyState icon={BarChart3} title="Couldn't load results" description={error} className="rounded-xl border border-border bg-surface-subtle" />;
  const winner = ab.winner || report?.winner || null;
  const straightSplit = ab.testPercent >= 100;
  return (
    <div className="space-y-6">
      <SectionCard bare title="Versions" description={`The winner is picked on ${metricLabel(ab.winnerMetric).toLowerCase()}.`}>
        <VariantTable variants={report?.variants} metric={ab.winnerMetric} winner={winner} />
      </SectionCard>
      <SectionCard bare title="Outcome">
        <SettingsList>
          <SettingRow
            title="Winner"
            description={
              winner
                ? "This version went to everyone who wasn't in the test."
                : straightSplit
                  ? "Everyone was in the test, so no version was sent afterwards."
                  : `Picked ${ab.durationHours} ${ab.durationHours === 1 ? "hour" : "hours"} after sending starts.`
            }
            control={<ReadOut>{winner ? `Version ${winner}` : straightSplit ? "None" : "Not yet"}</ReadOut>}
          />
          {ab.decidedAt ? <SettingRow title="Decided" control={<ReadOut>{formatDateTime(ab.decidedAt)}</ReadOut>} /> : null}
        </SettingsList>
      </SectionCard>
      <p className="text-xs text-text-tertiary">With few recipients a small difference can be chance. Some mail apps open every email on their own, so clicks say more than opens.</p>
    </div>
  );
}

// One test, read from its campaign. Everything is edited in the campaign editor, so there is a single place to change it.
export function TestDetail({ campaign, projectId, canEdit, onBack, onOpenCampaign }) {
  const ab = normalizeAb(campaign.ab);
  const status = testStatus(campaign);
  const problems = status === "setup" ? abProblems(ab) : [];

  return (
    <EditorShell
      back={{ label: "Back", onClick: onBack }}
      title={campaign.name}
      status={status}
      statusMap={TEST_STATUS_MAP}
      badges={<span className="text-xs text-text-tertiary">{testOnLabel(ab.testOn)} · {ab.variants.length} versions</span>}
      actions={
        <Button variant="outline" className={OUTLINE_BUTTON} onClick={() => onOpenCampaign(campaign.id, hasResults(campaign) ? "results" : "ab")}>
          <ExternalLink className="h-4 w-4" /> {canEdit && status === "setup" ? "Edit in campaign" : "Open campaign"}
        </Button>
      }
      nav={TEST_NAV}
      defaultSection={hasResults(campaign) ? "results" : "setup"}
    >
      {({ active }) => (
        <>
          {active === "results" ? (
            hasResults(campaign) ? (
              <Results projectId={projectId} campaign={campaign} ab={ab} />
            ) : (
              <EmptyState icon={FlaskConical} title="Not sent yet" description="Results show up here once the campaign starts sending." className="rounded-xl border border-border bg-surface-subtle" />
            )
          ) : null}

          {active === "setup" ? (
            <div className="space-y-6">
              <SectionCard bare title="Versions" description={problems[0] || `What differs is the ${testOnLabel(ab.testOn).toLowerCase()}.`}>
                <div className="grid gap-4 lg:grid-cols-2">
                  {ab.variants.map((v) => <VariantCard key={v.key} campaign={campaign} ab={ab} variant={v} />)}
                </div>
              </SectionCard>
              <SectionCard bare title="How it runs" description={abSummary(ab)}>
                <SettingsList>
                  <SettingRow title="People in the test" control={<ReadOut>{ab.testPercent}%</ReadOut>} />
                  <SettingRow title="Winner picked on" control={<ReadOut>{metricLabel(ab.winnerMetric)}</ReadOut>} />
                  {ab.testPercent < 100 ? <SettingRow title="Test runs for" control={<ReadOut>{ab.durationHours} {ab.durationHours === 1 ? "hour" : "hours"}</ReadOut>} /> : null}
                </SettingsList>
              </SectionCard>
            </div>
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export default TestDetail;
