"use client";

import React from "react";
import { cn } from "@geiger/ui";

// An app's initial in the neutral icon square lists use.
export function AppTile({ app, className }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active font-semibold text-foreground", className)} aria-hidden="true">
      {app.name.charAt(0)}
    </span>
  );
}

export default AppTile;
