"use client";

import React from "react";
import {
  Button,
  SidebarMenuButton,
  SidebarMenuItem,
  cn,
  useSidebar,
} from "@geiger/ui";
import { ChevronDown, Hourglass } from "lucide-react";

// The "Later" group: tabs that aren't built yet, closed by default, captioned by the section each came from.
export function LaterGroup({ groups, activeTab, isExpanded, onToggle, onSelect }) {
  const { state, isMobile, setOpen } = useSidebar();
  const isCollapsed = state === "collapsed" && !isMobile;

  if (!groups.length) return null;

  // The icon rail has no room for captions, so opening Later there widens the sidebar first.
  const handleToggle = (event) => {
    // It sits at the bottom of a long menu, so opening it brings its tabs into view.
    const item = event.currentTarget.closest("li");
    if (!isExpanded || isCollapsed) requestAnimationFrame(() => item?.scrollIntoView({ block: "start", behavior: "smooth" }));
    if (isCollapsed) {
      setOpen(true);
      if (isExpanded) return;
    }
    onToggle();
  };

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        onClick={handleToggle}
        tooltip="Later"
        aria-expanded={isExpanded && !isCollapsed}
        className={cn(
          "h-9 text-sm transition-all group-data-[collapsible=icon]:justify-center",
          isExpanded ? "bg-sidebar-accent/40 text-sidebar-foreground" : "text-sidebar-foreground",
        )}
      >
        <Hourglass className="h-4 w-4 shrink-0 text-sidebar-foreground/70 transition-colors" />
        {!isCollapsed && <span>Later</span>}
        {!isCollapsed && (
          <ChevronDown
            className={cn("ml-auto h-4 w-4 transition-transform duration-200", isExpanded && "rotate-180")}
          />
        )}
      </SidebarMenuButton>

      {isExpanded && !isCollapsed ? (
        <div className="mb-1 ml-[1px] mt-1 space-y-2 pl-2">
          {groups.map(({ section, items }) => (
            <div key={section}>
              <p className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
                {section}
              </p>
              <ul className="flex flex-col gap-0.5">
                {items.map(({ title, icon: Icon }) => {
                  const active = activeTab === title;
                  return (
                    <li key={title}>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onSelect(title)}
                        className={cn(
                          "flex h-8 w-full items-center justify-start gap-2 rounded-md px-2 text-sm font-normal leading-none transition-colors",
                          active
                            ? "bg-sidebar-accent font-medium text-foreground"
                            : "text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-foreground",
                        )}
                      >
                        <Icon className={cn("h-4 w-4 shrink-0", active ? "text-foreground" : "text-sidebar-foreground/50")} />
                        <span className="truncate">{title}</span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </SidebarMenuItem>
  );
}
