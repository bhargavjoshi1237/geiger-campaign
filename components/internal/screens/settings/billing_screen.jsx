"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, Gauge } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useProject } from "@/context/project-context";
import { getUsageSummary } from "@/lib/supabase/workspace_settings";
import { Button, EmptyState, LoadingArea, ScreenHeader, SectionCard, StatGrid } from "@geiger/ui";
import { shown } from "@/lib/settings/current_locale";

// Plans for every Geiger app are sold on the Geiger Dash site, not here.
const PRICING_URL = "https://geiger.studio/pricing";
const DAY = 86_400_000;
const PERIODS = [
  { value: "month", label: "This month" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];
const MESSAGE_CHANNELS = [
  { key: "sms", label: "SMS sent" },
  { key: "whatsapp", label: "WhatsApp sent" },
  { key: "rcs", label: "RCS sent", optional: true },
];

const num = (n) => shown().number(Number(n || 0));
const money = (n, currency = "USD") => new Intl.NumberFormat(shown().locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 1 ? 4 : 2 }).format(Number(n) || 0);
const formatDate = (d) => shown().date(d);

function periodStart(period) {
  const now = new Date();
  return period === "month" ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getTime() - Number(period) * DAY);
}

export function BillingScreen() {
  const { projectId } = useProject();
  const [period, setPeriod] = useState("month");
  const [state, setState] = useState({ key: null, usage: null, since: null });
  const key = `${projectId}:${period}`;

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    const since = periodStart(period);
    getUsageSummary(projectId, { since: since.toISOString() }).then((usage) => {
      if (alive) setState({ key: `${projectId}:${period}`, usage, since });
    });
    return () => {
      alive = false;
    };
  }, [projectId, period]);

  const { usage, since } = state;
  const channels = MESSAGE_CHANNELS.filter((c) => !c.optional || usage?.messages[c.key]?.count);

  return (
    <MainScreenWrapper>
      <ScreenHeader title="Billing" description="What this workspace has really sent." />

      <SectionCard
        title="Usage"
        description={state.key === key && since ? `${formatDate(since)} to today. Test sends aren't counted.` : "Test sends aren't counted."}
        action={<FilterDropdown value={period} onValueChange={setPeriod} options={PERIODS} height="h-9" />}
      >
        {state.key !== key ? (
          <LoadingArea size={48} label="Loading usage" />
        ) : usage ? (
          <div className="space-y-4">
            <StatGrid
              columns={2}
              stats={[
                { label: "Emails sent", value: num(usage.emails) },
                { label: "Subscribed contacts", value: num(usage.contacts), hint: "Right now" },
                ...channels.map((c) => {
                  const m = usage.messages[c.key];
                  return { label: c.label, value: num(m.count), hint: m.cost ? `${money(m.cost, usage.currency)} charged by your provider` : undefined };
                }),
              ]}
            />
            {usage.capped ? <p className="text-xs text-text-tertiary">SMS and WhatsApp numbers cover the first 20,000 messages in this period.</p> : null}
          </div>
        ) : (
          <EmptyState icon={Gauge} title="Couldn't load usage" description="Refresh the page to try again." />
        )}
      </SectionCard>

      <SectionCard>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">Plans and payment</p>
            <p className="text-sm text-text-secondary">Plans for all Geiger apps are on Geiger Dash. Nothing is charged from this page. Your SMS and WhatsApp providers bill you directly.</p>
          </div>
          <Button asChild variant="outline" className="shrink-0 border-border bg-surface-card text-foreground hover:bg-surface-subtle">
            <a href={PRICING_URL} target="_blank" rel="noreferrer">
              See plans <ExternalLink className="h-4 w-4" />
            </a>
          </Button>
        </div>
      </SectionCard>
    </MainScreenWrapper>
  );
}

export default BillingScreen;
