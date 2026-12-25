"use client";

import { apiGet, apiPost } from "@/lib/api/client";

// Browser wrappers for the campaign send routes (implemented by the delivery engine under
// app/api/projects/[projectId]/campaigns/[campaignId]/…). Each returns { ok, data, error, status }.

const path = (projectId, campaignId, action) => `/api/projects/${projectId}/campaigns/${campaignId}/${action}`;

// body: { mode: "now" | "schedule", scheduledAt?, strategy?: { mode: "now" | "scheduled" | "timezone" | "optimized", ... } }
export const sendCampaign = (projectId, campaignId, body) => apiPost(path(projectId, campaignId, "send"), body);

export const sendCampaignTest = (projectId, campaignId, to) => apiPost(path(projectId, campaignId, "test"), { to });

export const pauseCampaign = (projectId, campaignId) => apiPost(path(projectId, campaignId, "pause"), {});
export const resumeCampaign = (projectId, campaignId) => apiPost(path(projectId, campaignId, "resume"), {});
// Keeps a send going that ran out of time, without waiting for the scheduler.
export const continueCampaign = (projectId, campaignId) => apiPost(path(projectId, campaignId, "continue"), {});
// Sends again to the recipients whose message failed -> { status, retrying }
export const retryCampaign = (projectId, campaignId) => apiPost(path(projectId, campaignId, "retry"), {});

export const cancelCampaign = (projectId, campaignId) => apiPost(path(projectId, campaignId, "cancel"), {});

// { recipients, excluded: { unsubscribed, suppressed, noAddress, noConsent }, dailyCap, missingAddress, sender: { name, replyTo, inherited }, templateProblem, warnings } for the saved audience.
export const estimateCampaign = (projectId, campaignId, opts) => apiGet(path(projectId, campaignId, "estimate"), opts);

// { metrics, links, timeline, variants, send: { status, counts, progress, … } }
export const getCampaignReport = (projectId, campaignId, opts) => apiGet(path(projectId, campaignId, "report"), opts);
