"use client";

import React from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { Button } from "@geiger/ui";
import { copyText } from "./format";

// Readable field names next to the tag that puts each one in a message. rows: [{ key, label, sample }].
export function TagList({ rows }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {rows.map((row) => {
        const tag = `{{${row.key}}}`;
        return (
          <li key={row.key} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{row.label}</p>
              {row.sample ? <p className="truncate text-xs text-text-secondary">{row.sample}</p> : null}
            </div>
            <code className="min-w-0 max-w-[60%] truncate font-mono text-xs text-muted-foreground" title={tag}>{tag}</code>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Copy the tag for ${row.label}`}
              onClick={() => copyText(tag, toast, "Tag copied.")}
              className="shrink-0 text-muted-foreground hover:bg-surface-active hover:text-foreground"
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export default TagList;
