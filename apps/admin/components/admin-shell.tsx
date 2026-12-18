"use client";

import type { Route } from "next";
import type { ReactNode } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useConvexAuth, useQuery } from "convex/react";
import {
  ChevronsUpDown,
  Compass,
  FileText,
  GitCompareArrows,
  GraduationCap,
  IdCard,
  Inbox,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquareWarning,
  PawPrint,
  RotateCcw,
  Scale,
  ScrollText,
  ShoppingBag,
  SlidersHorizontal,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { useAdminAuth } from "@/components/auth/admin-auth-context";
import ChangePasswordDialog from "@/components/auth/change-password-dialog";
import ModeToggle from "@/components/mode-toggle";
import { useAppStore } from "@/components/store-provider";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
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
import { getStatusLabel, getTodayStartMs } from "@/lib/formatters";

type AdminShellProps = {
  children: ReactNode;
};

type BadgeKey =
  | "eligibleSettlements"
  | "openDisputes"
  | "pendingCommunity"
  | "pendingIdentities"
  | "pendingLeads"
  | "pendingRefunds"
  | "pendingVerifications"
  | "pendingWithdrawals";

type NavGroup = {
  items: readonly NavItem[];
  label: string;
};

type NavItem = {
  badgeKey?: BadgeKey;
  href: Route;
  icon: typeof Inbox;
  label: string;
};

const NAV_GROUPS: readonly NavGroup[] = [
  {
    items: [
      {
        href: "/",
        icon: LayoutDashboard,
        label: "运营概览",
      },
      {
        badgeKey: "pendingLeads",
        href: "/leads",
        icon: Inbox,
        label: "试点留资",
      },
      {
        href: "/dispatch",
        icon: GitCompareArrows,
        label: "5km 派单对比",
      },
      {
        href: "/site-selection",
        icon: MapPin,
        label: "北京选址热力",
      },
      {
        href: "/pet-places",
        icon: Compass,
        label: "北京宠物点位",
      },
    ],
    label: "运营总览",
  },
  {
    items: [
      {
        badgeKey: "pendingIdentities",
        href: "/verifications/identities",
        icon: IdCard,
        label: "实名审核",
      },
      {
        badgeKey: "pendingVerifications",
        href: "/verifications/students",
        icon: GraduationCap,
        label: "学籍审核",
      },
      {
        badgeKey: "pendingCommunity",
        href: "/community",
        icon: MessageSquareWarning,
        label: "动态审核",
      },
    ],
    label: "审核中心",
  },
  {
    items: [
      {
        href: "/orders",
        icon: ShoppingBag,
        label: "订单管理",
      },
      {
        badgeKey: "pendingRefunds",
        href: "/refunds",
        icon: RotateCcw,
        label: "退款审核",
      },
      {
        badgeKey: "openDisputes",
        href: "/disputes",
        icon: Scale,
        label: "争议裁决",
      },
      {
        badgeKey: "eligibleSettlements",
        href: "/settlements",
        icon: Landmark,
        label: "托管结算",
      },
      {
        badgeKey: "pendingWithdrawals",
        href: "/withdrawals",
        icon: Wallet,
        label: "提现审核",
      },
      {
        href: "/fee-rules",
        icon: SlidersHorizontal,
        label: "费率配置",
      },
    ],
    label: "交易与资金",
  },
  {
    items: [
      {
        href: "/users",
        icon: Users,
        label: "用户管理",
      },
      {
        href: "/user-agreement",
        icon: FileText,
        label: "用户协议",
      },
      {
        href: "/audits",
        icon: ScrollText,
        label: "审计日志",
      },
    ],
    label: "用户与治理",
  },
];

const ALL_NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap(
  (group) => group.items,
);

const resolvePageTitle = (pathname: string): string => {
  for (const item of ALL_NAV_ITEMS) {
    if (item.href !== "/" && pathname.startsWith(item.href)) {
      return item.label;
    }
  }

  return "运营概览";
};

const AdminShell = ({ children }: AdminShellProps) => {
  const pathname = usePathname();
  const router = useRouter();
  const isHydrated = useHydrated();
  const { isAuthenticated } = useConvexAuth();
  const isSidebarOpen = useAppStore((state) => state.isSidebarOpen);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const { signOut } = useAdminAuth();
  const [isPasswordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [isSigningOut, setSigningOut] = useState(false);

  const dayStartMs = useMemo(
    () => (isHydrated ? getTodayStartMs() : 0),
    [isHydrated],
  );
  const canQuery = isHydrated && isAuthenticated && !isSigningOut;
  const overview = useQuery(
    api.overview.admin.get,
    canQuery ? { dayStartMs } : "skip",
  );
  const currentAdmin = useQuery(api.adminAuth.admin.me, canQuery ? {} : "skip");

  const pageTitle = resolvePageTitle(pathname);

  const resolveBadgeCount = (badgeKey: BadgeKey | undefined): number => {
    if (!badgeKey) {
      return 0;
    }

    switch (badgeKey) {
      case "eligibleSettlements": {
        return overview?.eligibleSettlements ?? 0;
      }
      case "openDisputes": {
        return overview?.openDisputes ?? 0;
      }
      case "pendingCommunity": {
        return overview?.pendingCommunity ?? 0;
      }
      case "pendingIdentities": {
        return overview?.pendingIdentities ?? 0;
      }
      case "pendingLeads": {
        return overview?.leads.new ?? 0;
      }
      case "pendingRefunds": {
        return overview?.pendingRefunds ?? 0;
      }
      case "pendingVerifications": {
        return overview?.pendingVerifications ?? 0;
      }
      case "pendingWithdrawals": {
        return overview?.pendingWithdrawals ?? 0;
      }
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOut();
    router.replace("/signin");
  };

  const operatorInitials = (currentAdmin?.displayName ?? "管").slice(0, 1);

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
          {NAV_GROUPS.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive =
                      item.href === "/"
                        ? pathname === "/"
                        : pathname.startsWith(item.href);
                    const badgeCount = resolveBadgeCount(item.badgeKey);

                    return (
                      <SidebarMenuItem key={item.href}>
                        <SidebarMenuButton
                          isActive={isActive}
                          render={<Link href={item.href} />}
                        >
                          <Icon />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                        {badgeCount > 0 ? (
                          <SidebarMenuBadge>{badgeCount}</SidebarMenuBadge>
                        ) : null}
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<SidebarMenuButton size="lg" tooltip="管理员账号" />}
                >
                  <Avatar className="size-8 rounded-lg">
                    <AvatarFallback className="rounded-lg">
                      {operatorInitials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col text-left">
                    <span className="truncate text-sm font-medium">
                      {currentAdmin?.displayName ?? "运营管理员"}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {currentAdmin
                        ? `${currentAdmin.username} · ${getStatusLabel(currentAdmin.role)}`
                        : "已登录会话"}
                    </span>
                  </div>
                  <ChevronsUpDown
                    aria-hidden="true"
                    className="ml-auto size-4 text-muted-foreground"
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {currentAdmin?.username ?? "管理员会话"}
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => {
                        setPasswordDialogOpen(true);
                      }}
                    >
                      <KeyRound />
                      <span>修改密码</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        void handleSignOut();
                      }}
                      variant="destructive"
                    >
                      <LogOut />
                      <span>退出登录</span>
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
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
          {isSigningOut ? null : children}
        </main>
      </SidebarInset>
      <ChangePasswordDialog
        onOpenChange={setPasswordDialogOpen}
        open={isPasswordDialogOpen}
      />
    </SidebarProvider>
  );
};

export default AdminShell;
