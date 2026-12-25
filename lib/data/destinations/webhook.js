import { signatureHeader, SIGNATURE_HEADER } from "@/lib/webhooks/signing";
import { requestUrlError } from "../net";
import { DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE } from "../sync_catalog";
import { DestinationError } from "./shared";

// The customer's own endpoint (server-only): signed JSON batches, one POST each.
export const webhook = {
  config(input) {
    const url = String(input?.url || "").trim();
    const error = requestUrlError(url);
    if (error) throw new DestinationError(error);
    return { url, batchSize: Math.min(MAX_BATCH_SIZE, Math.max(1, Math.floor(Number(input?.batchSize)) || DEFAULT_BATCH_SIZE)) };
  },
  open({ config, credentials, source, request }) {
    return {
      async send({ rows, syncId, runId, batch, cursorFrom, cursorTo, timeoutMs }) {
        const body = JSON.stringify({ sync_id: syncId, run_id: runId, source, batch, cursor_from: cursorFrom, cursor_to: cursorTo, sent_at: new Date().toISOString(), rows });
        const headers = {
          "Content-Type": "application/json",
          "User-Agent": "GeigerCampaign-Sync/1.0",
          "X-Geiger-Sync": syncId,
          "X-Geiger-Sync-Run": runId,
          [SIGNATURE_HEADER]: signatureHeader(credentials, body),
        };
        const res = await request(config.url, { method: "POST", headers, body, timeoutMs });
        if (!res.ok) throw new DestinationError(`HTTP ${res.status}${res.text ? `: ${res.text.slice(0, 500)}` : ""}`);
      },
    };
  },
};
