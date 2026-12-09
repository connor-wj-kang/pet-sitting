"use client";

import type { Route } from "next";
import type { ReactNode } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useQuery } from "convex/react";
import { Inbox, LayoutDashboard, PawPrint } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import ModeToggle from "@/components/mode-toggle";
import { useAppStore } from "@/components/store-provider";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { useHydrated } from "@/hooks/use-hydrated";

type AdminShellProps = {
  children: ReactNode;
};

type NavItem = {
  href: Route;
  icon: typeof Inbox;
  label: string;
  showPendingBadge?: boolean;
};

const NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/",
    icon: LayoutDashboard,
    label: "运营概览",
  },
  {
    href: "/leads",
    icon: Inbox,
    label: "试点留资",
    showPendingBadge: true,
  },
];

const resolvePageTitle = (pathname: string): string => {
  if (pathname.startsWith("/leads")) {
    return "试点留资";
  }

  return "运营概览";
};

const AdminShell = ({ children }: AdminShellProps) => {
  const pathname = usePathname();
  const isHydrated = useHydrated();
  const isSidebarOpen = useAppStore((state) => state.isSidebarOpen);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const leadStats = useQuery(api.leads.admin.stats, isHydrated ? {} : "skip");
  const pageTitle = resolvePageTitle(pathname);

  return (
    <SidebarProvider onOpenChange={setSidebarOpen} open={isSidebarOpen}>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton render={<Link href="/" />} size="lg">
                <div
                  className="
                    flex size-8 shrink-0 items-center justify-center rounded-lg
                    bg-sidebar-primary text-sidebar-primary-foreground
                  "
                >
                  <PawPrint className="size-4" />
                </div>
                <div className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate font-semibold">喂宠到家</span>
                  <span className="truncate text-xs text-muted-foreground">
                    运营管理后台
                  </span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>增长与运营</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive =
                    item.href === "/"
                      ? pathname === "/"
                      : pathname.startsWith(item.href);

                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        isActive={isActive}
                        render={<Link href={item.href} />}
                      >
                        <Icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                      {item.showPendingBadge &&
                      leadStats !== undefined &&
                      leadStats.new > 0 ? (
                        <SidebarMenuBadge>{leadStats.new}</SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header
          className="
            sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between
            gap-2 border-b bg-background/95 px-4 backdrop-blur-sm
            md:px-6
          "
        >
          <div className="flex items-center gap-2">
            <SidebarTrigger aria-label="切换侧边栏" />
            <Separator className="h-4" orientation="vertical" />
            <span className="text-sm font-medium text-foreground">
              {pageTitle}
            </span>
          </div>
          <ModeToggle />
        </header>
        <main
          className="
            flex min-w-0 flex-1 flex-col gap-6 p-4
            md:p-6
          "
        >
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
};

export default AdminShell;
