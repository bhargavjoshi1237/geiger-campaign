"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BarChart3, Link2, Trophy } from "lucide-react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  Badge,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  DataTable,
  EmptyState,
  LoadingArea,
  SectionCard,
  StatGrid,
} from "@geiger/ui";
import { pickLeader, variantRates } from "@/lib/campaigns/ab";
import { continueCampaign, getCampaignReport, retryCampaign } from "@/lib/campaigns/api";
import { SendStatus, isLiveSend } from "./send_status";
import { formatNumber, formatRate, rate } from "../constants";
import { shown } from "@/lib/settings/current_locale";
import { statValue } from "@/components/internal/shared/stat_value";

const REFRESH_MS = 10_000;
// A send picked up by hand starts right after the server answers.
const START_MS = 2_500;

const money = (n, currency) => (Number(n) ? shown().money(n, { cents: false, ...(currency ? { currency } : {}) }) : "—");

// A newer `version` loads in the background, so the numbers on screen don't blink.
export function useCampaignReport(projectId, campaignId, version) {
  const [state, setState] = useState({ id: null, report: null, error: null });
  const id = `${projectId}:${campaignId}`;
  useEffect(() => {
    if (!projectId || !campaignId) return undefined;
    let alive = true;
    getCampaignReport(projectId, campaignId).then((res) => {
      if (!alive) return;
      setState((s) => (res.ok ? { id, report: res.data, error: null } : { id, report: s.id === id ? s.report : null, error: res.error }));
    });
    return () => {
      alive = false;
    };
  }, [projectId, campaignId, id, version]);
  return { loading: state.id !== id, report: state.id === id ? state.report : null, error: state.error };
}

export function reportStats(metrics = {}) {
  const delivered = Number(metrics.delivered) || 0;
  const base = delivered || Number(metrics.recipients) || 0;
  const uniqueOpens = metrics.uniqueOpens ?? metrics.opens;
  const uniqueClicks = metrics.uniqueClicks ?? metrics.clicks;
  return [
    { label: "Recipients", value: formatNumber(metrics.recipients) },
    { label: "Delivered", value: formatNumber(delivered), hint: base ? `${formatRate(rate(delivered, metrics.recipients))} of recipients` : undefined },
    { label: "Open rate", value: statValue(formatRate(rate(uniqueOpens, base))), hint: `${formatNumber(uniqueOpens)} opened` },
    { label: "Click rate", value: statValue(formatRate(rate(uniqueClicks, base))), hint: `${formatNumber(uniqueClicks)} clicked` },
    { label: "Bounces", value: formatNumber(metrics.bounces), hint: formatRate(rate(metrics.bounces, metrics.recipients)) },
    { label: "Unsubscribes", value: formatNumber(metrics.unsubscribes), hint: formatRate(rate(metrics.unsubscribes, base)) },
    { label: "Conversions", value: formatNumber(metrics.conversions), hint: formatRate(rate(metrics.conversions, base)) },
    { label: "Revenue", value: money(metrics.revenue, metrics.currency), hint: metrics.otherRevenue?.length ? `And ${metrics.otherRevenue.map((o) => money(o.total, o.currency)).join(", ")}` : "After refunds" },
  ];
}

function TimelineChart({ timeline }) {
  const data = useMemo(
    () =>
      (timeline || []).map((t) => ({
        label: shown().date(t.at, { month: "short", day: "numeric", hour: "numeric" }),
        opens: Number(t.opens) || 0,
        clicks: Number(t.clicks) || 0,
      })),
    [timeline],
  );
  if (!data.length) return <p className="text-sm text-text-secondary">No opens or clicks recorded yet.</p>;
  return (
    <ChartContainer
      config={{ opens: { label: "Opens", color: "var(--foreground)" }, clicks: { label: "Clicks", color: "var(--text-tertiary)" } }}
      className="h-56 w-full"
    >
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tick={{ fill: "var(--text-tertiary)", fontSize: 11 }} />
        <YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} tick={{ fill: "var(--text-tertiary)", fontSize: 11 }} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
        <Area dataKey="opens" type="monotone" stroke="var(--foreground)" fill="var(--foreground)" fillOpacity={0.08} strokeWidth={2} />
        <Area dataKey="clicks" type="monotone" stroke="var(--text-tertiary)" fill="var(--text-tertiary)" fillOpacity={0.08} strokeWidth={2} />
      </AreaChart>
    </ChartContainer>
  );
}

// Per-variant performance with the leader on the winner metric.
export function VariantTable({ variants, metric = "opens", winner, className }) {
  const leader = pickLeader(variants, metric);
  const columns = [
    {
      key: "key",
      header: "Variant",
      render: (v) => (
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          {v.key}
          {winner === v.key ? (
            <Badge variant="success"><Trophy className="h-3 w-3" /> Winner</Badge>
          ) : !winner && leader?.key === v.key && !leader.tied ? (
            <Badge variant="warning">Leading</Badge>
          ) : null}
        </span>
      ),
    },
    { key: "sent", header: "Sent", align: "right", className: "tabular-nums text-muted-foreground", render: (v) => formatNumber(v.sent) },
    { key: "opens", header: "Open rate", align: "right", className: "tabular-nums text-muted-foreground", render: (v) => formatRate(variantRates(v).openRate) },
    { key: "clicks", header: "Click rate", align: "right", className: "tabular-nums text-muted-foreground", render: (v) => formatRate(variantRates(v).clickRate) },
    { key: "conversions", header: "Conversion rate", align: "right", className: "tabular-nums text-muted-foreground", render: (v) => formatRate(variantRates(v).conversionRate) },
  ];
  return <DataTable className={className} columns={columns} data={variants || []} getRowKey={(v) => v.key} />;
}

// `onChanged` reloads the campaign once its send has moved on.
export function ResultsSection({ projectId, campaign, canSend = false, onChanged }) {
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(null);
  const { loading, report, error } = useCampaignReport(projectId, campaign.id, `${campaign.updatedAt}:${tick}`);
  const send = report?.send || null;
  const sending = campaign.status === "sending";

  useEffect(() => {
    if (!sending) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [sending]);

  // The send finished or stopped while this was open, so the status above has to catch up.
  const settled = sending && send && !isLiveSend(send) ? `${send.id}:${send.status}` : null;
  useEffect(() => {
    if (settled) onChanged?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per change of the send, not per render of the parent
  }, [settled]);

  const act = async (key, call, done) => {
    setBusy(key);
    const res = await call(projectId, campaign.id);
    if (!res.ok) {
      setBusy(null);
      toast.error(res.error || "That didn't work. Try again.");
      return;
    }
    toast.success(done(res.data));
    await new Promise((resolve) => setTimeout(resolve, START_MS));
    await onChanged?.();
    setTick((t) => t + 1);
    setBusy(null);
  };

  if (loading) return <LoadingArea size={48} label="Loading the report" panel />;
  if (!report) {
    return (
      <div className="space-y-4">
        <StatGrid stats={reportStats(campaign.metrics)} columns={4} />
        <div className="rounded-xl border border-border bg-surface-subtle">
          <EmptyState icon={BarChart3} title="Detailed report unavailable" description={`Showing the cached totals. ${error || ""}`.trim()} />
        </div>
      </div>
    );
  }

  const wasSent = Number(report.metrics?.recipients) > 0;
  const links = [...(report.links || [])].sort((a, b) => (b.clicks || 0) - (a.clicks || 0));
  return (
    <div className="space-y-4">
      {send ? (
        <SendStatus
          send={send}
          canSend={canSend}
          busy={busy}
          onContinue={() => act("continue", continueCampaign, () => "Sending again.")}
          onRetry={() => act("retry", retryCampaign, (d) => `Trying ${formatNumber(d?.retrying)} failed ${Number(d?.retrying) === 1 ? "message" : "messages"} again.`)}
        />
      ) : campaign.sendError ? (
        <SectionCard title="This campaign didn't go out">
          <p className="text-sm text-text-secondary">{campaign.sendError}</p>
        </SectionCard>
      ) : null}
      {wasSent || !send ? <Results campaign={campaign} report={report} links={links} /> : null}
    </div>
  );
}

function Results({ campaign, report, links }) {
  return (
    <>
      <StatGrid stats={reportStats(report.metrics || campaign.metrics)} columns={4} />
      <SectionCard title="Opens and clicks over time">
        <TimelineChart timeline={report.timeline} />
      </SectionCard>
      {report.variants?.length ? (
        <SectionCard title="Variants" description="Rates are per recipient sent that variant." bodyPadding={false}>
          <VariantTable className="rounded-none border-0" variants={report.variants} metric={campaign.ab?.winnerMetric} winner={campaign.ab?.winner} />
        </SectionCard>
      ) : null}
      <SectionCard title="Links" bodyPadding={false}>
        {links.length ? (
          <DataTable
            className="rounded-none border-0"
            columns={[
              { key: "url", header: "URL", render: (l) => <span className="line-clamp-1 break-all text-sm text-foreground">{l.url}</span> },
              { key: "clicks", header: "Clicks", align: "right", className: "tabular-nums text-muted-foreground", render: (l) => formatNumber(l.clicks) },
              { key: "unique", header: "Unique", align: "right", className: "tabular-nums text-muted-foreground", render: (l) => formatNumber(l.uniqueClicks) },
            ]}
            data={links}
            getRowKey={(l) => l.url}
          />
        ) : (
          <EmptyState icon={Link2} title="No link clicks yet" description="Clicks on tracked links appear here." />
        )}
      </SectionCard>
    </>
  );
}

export default ResultsSection;
