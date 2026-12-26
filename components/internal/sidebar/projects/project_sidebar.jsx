"use client";

import React, { useMemo, useState } from "react";
import {
  Button,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarRail,
  useSidebar,
} from "@geiger/ui";
import { PanelLeft } from "lucide-react";
import { SidebarOption } from "../sidebar_option";
import { LaterGroup } from "./later_group";
import { useRbac } from "@/context/rbac-context";
import { visibleLater, visibleNav } from "@/lib/workspace/nav";

const LATER = "Later";
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || "";

function MobileSidebarHeader() {
  const { isMobile } = useSidebar();

  if (!isMobile) {
    return null;
  }

  return (
    <SidebarHeader className="p-0 border-b border-sidebar-border">
      <div className="flex items-center justify-between px-4 h-14">
        <div className="flex min-w-0 items-center gap-2">
          <div className="w-8 h-8 rounded flex items-center justify-center shrink-0">
            <img
              src={`${BASE_PATH}/logo1.svg`}
              alt=""
              className="geiger-logo w-5 h-5"
              onError={(e) => {
                e.currentTarget.style.display = "none";
                e.currentTarget.parentElement.innerHTML =
                  '<div class="w-2 h-2 bg-foreground rounded-full"></div>';
              }}
            />
          </div>
          <span className="text-foreground font-semibold text-sm truncate max-w-full">
            Campaign
          </span>
        </div>
      </div>
    </SidebarHeader>
  );
}

export function ProjectSidebar({ activeTab = "Overview", onTabChange = () => {} }) {
  const { toggleSidebar, setOpenMobile } = useSidebar();

  // The frame stays mounted between tabs, so the phone menu has to be closed here.
  const openTab = (title) => {
    setOpenMobile(false);
    onTabChange(title);
  };
  const { can } = useRbac();
  const [expandedItems, setExpandedItems] = useState({});

  // Only the tabs the signed-in user's role may open.
  const nav = useMemo(() => visibleNav(can), [can]);
  const later = useMemo(() => visibleLater(can), [can]);

  // A section is open once the person opens it, or while it holds the current tab.
  const holdsActive = (items) => Boolean(items?.some((s) => s.title === activeTab));
  const isExpanded = (title, items) => expandedItems[title] ?? holdsActive(items);
  const laterItems = later.flatMap((group) => group.items);

  const toggleExpand = (title, items) => {
    const next = !isExpanded(title, items);
    setExpandedItems((prev) => ({ ...prev, [title]: next }));
  };

  return (
    <Sidebar
      collapsible="icon"
      className="bg-sidebar border-r border-sidebar-border text-sidebar-foreground"
    >
      <MobileSidebarHeader />
      <SidebarContent className="space-y-2 relative flex-1 overflow-hidden bg-sidebar">
        <div className="absolute inset-0 w-full h-full bg-sidebar translate-x-0">
          <div className="h-full overflow-y-auto overflow-x-hidden py-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {nav.map((item) => (
                    <SidebarOption
                      key={item.title}
                      title={item.title}
                      icon={item.icon}
                      isActive={activeTab === item.title}
                      subItems={item.subItems || null}
                      isExpanded={isExpanded(item.title, item.subItems)}
                      onToggle={() => toggleExpand(item.title, item.subItems)}
                      activeSubTab={activeTab}
                      onClick={(tabTitle) => {
                        if (typeof tabTitle === "string") {
                          openTab(tabTitle);
                        } else {
                          setExpandedItems({});
                          openTab(item.title);
                        }
                      }}
                      badge={item.badge}
                    />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            {later.length ? (
              <SidebarGroup className="mt-2 border-t border-sidebar-border pt-3">
                <SidebarGroupContent>
                  <SidebarMenu>
                    <LaterGroup
                      groups={later}
                      activeTab={activeTab}
                      isExpanded={isExpanded(LATER, laterItems)}
                      onToggle={() => toggleExpand(LATER, laterItems)}
                      onSelect={openTab}
                    />
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ) : null}
          </div>
        </div>
      </SidebarContent>
      <SidebarFooter className="p-2 border-t border-sidebar-border mt-auto z-10 bg-sidebar">
        <Button
          type="button"
          variant="ghost"
          onClick={toggleSidebar}
          aria-label="Toggle sidebar"
          className="flex items-center gap-3 p-2 w-full rounded-lg hover:bg-sidebar-accent transition-all text-sidebar-foreground hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
        >
          <PanelLeft className="w-5 h-5 shrink-0" />
        </Button>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
