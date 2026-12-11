"use client";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  CheckCircle2,
  Clock,
  Download,
  Inbox,
  PhoneCall,
  Plus,
  RotateCcw,
  Search,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";

import type {
  LeadDocument,
  LeadId,
  LeadRoleFilter,
  LeadStatus,
  LeadStatusFilter,
} from "@/lib/leads";

import CreateLeadDialog from "@/components/leads/create-lead-dialog";
import LeadDetailSheet from "@/components/leads/lead-detail-sheet";
import LeadTableRow from "@/components/leads/lead-table-row";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import {
  downloadLeadsCsv,
  getConvexErrorMessage,
  LEAD_ROLE_FILTER_ITEMS,
  LEAD_STATUS_LABELS,
} from "@/lib/leads";

const LEADS_PAGE_SIZE = 50;

const LeadsPageClient = () => {
  const [statusFilter, setStatusFilter] = useState<LeadStatusFilter>("ALL");
  const [roleFilter, setRoleFilter] = useState<LeadRoleFilter>("ALL");
  const [searchText, setSearchText] = useState("");
  const [selectedLeadId, setSelectedLeadId] = useState<LeadId | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [pendingDeleteLead, setPendingDeleteLead] =
    useState<LeadDocument | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const isHydrated = useHydrated();
  const stats = useQuery(api.leads.admin.stats, isHydrated ? {} : "skip");
  const {
    loadMore,
    results: leads,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.leads.admin.list,
    isHydrated
      ? {
          role: roleFilter === "ALL" ? undefined : roleFilter,
          search: searchText.trim() || undefined,
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: LEADS_PAGE_SIZE },
  );

  const updateLead = useMutation(api.leads.admin.update);
  const removeLead = useMutation(api.leads.admin.remove);

  const selectedLead =
    selectedLeadId === null
      ? null
      : (leads.find((item) => item._id === selectedLeadId) ?? null);

  const hasActiveFilters =
    statusFilter !== "ALL" ||
    roleFilter !== "ALL" ||
    searchText.trim().length > 0;

  const resetFilters = () => {
    setStatusFilter("ALL");
    setRoleFilter("ALL");
    setSearchText("");
  };

  const handleQuickStatusChange = async (
    lead: LeadDocument,
    nextStatus: LeadStatus,
  ) => {
    try {
      await updateLead({
        id: lead._id,
        status: nextStatus,
      });

      toast.add({
        description: `「${lead.name}」已更新为${LEAD_STATUS_LABELS[nextStatus]}。`,
        title: "状态已更新",
        type: "success",
      });
    } catch (error) {
      toast.add({
        description: getConvexErrorMessage(error, "更新状态失败，请稍后重试"),
        title: "操作失败",
        type: "error",
      });
    }
  };

  const handleCopyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      toast.add({
        description: phone,
        title: "已复制手机号",
        type: "success",
      });
    } catch {
      toast.add({
        description: "请手动选择手机号进行复制。",
        title: "复制失败",
        type: "error",
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteLead) {
      return;
    }

    setIsDeleting(true);

    try {
      await removeLead({ id: pendingDeleteLead._id });

      if (selectedLeadId === pendingDeleteLead._id) {
        setSelectedLeadId(null);
      }

      toast.add({
        description: `已删除「${pendingDeleteLead.name}」的留资记录。`,
        title: "线索已删除",
        type: "success",
      });
      setPendingDeleteLead(null);
    } catch (error) {
      toast.add({
        description: getConvexErrorMessage(error, "删除失败，请稍后重试"),
        title: "删除失败",
        type: "error",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportCsv = () => {
    if (leads.length === 0) {
      return;
    }

    downloadLeadsCsv(leads);
    toast.add({
      description: `已导出当前列表中的 ${String(leads.length)} 条线索。`,
      title: "CSV 导出成功",
      type: "success",
    });
  };

  const summaryCards: readonly {
    description: string;
    filterValue: LeadStatusFilter;
    icon: typeof Clock;
    label: string;
    value: number | undefined;
  }[] = [
    {
      description: "点击快速筛选待回访",
      filterValue: "NEW",
      icon: Clock,
      label: "待跟进",
      value: stats?.new,
    },
    {
      description: "已完成首次联系沟通",
      filterValue: "CONTACTED",
      icon: PhoneCall,
      label: "已联系",
      value: stats?.contacted,
    },
    {
      description: "已完成开通或归档",
      filterValue: "CLOSED",
      icon: CheckCircle2,
      label: "已关闭",
      value: stats?.closed,
    },
    {
      description: stats
        ? `宠物主人 ${String(stats.owner)} · 宠护师 ${String(stats.student)}`
        : "全部身份汇总",
      filterValue: "ALL",
      icon: Users,
      label: "全部留资",
      value: stats?.total,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div
        className="
          flex flex-col gap-4
          sm:flex-row sm:items-center sm:justify-between
        "
      >
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">试点留资</h1>
          <p className="text-sm text-muted-foreground">
            官网申请开通试点的宠物主人与宠护师线索，支持实时筛选、跟进备注与导出。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={leads.length === 0}
            onClick={handleExportCsv}
            type="button"
            variant="outline"
          >
            <Download data-icon="inline-start" />
            导出 CSV
          </Button>
          <Button
            onClick={() => {
              setIsCreateOpen(true);
            }}
            type="button"
          >
            <Plus data-icon="inline-start" />
            新建线索
          </Button>
        </div>
      </div>

      <div
        className="
          grid gap-4
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        {summaryCards.map((card) => {
          const Icon = card.icon;
          const isSelected = statusFilter === card.filterValue;

          return (
            <button
              aria-pressed={isSelected}
              className="
                rounded-xl text-left transition
                focus-visible:ring-2 focus-visible:ring-ring
                focus-visible:outline-none
              "
              key={card.label}
              onClick={() => {
                setStatusFilter(card.filterValue);
              }}
              type="button"
            >
              <Card
                className={
                  isSelected
                    ? "border-primary bg-muted/30"
                    : "hover:border-primary/40"
                }
              >
                <CardHeader className="pb-2">
                  <CardDescription>{card.label}</CardDescription>
                  <CardAction>
                    <Icon
                      aria-hidden="true"
                      className="size-4 text-muted-foreground"
                    />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  {card.value === undefined ? (
                    <Skeleton className="h-8 w-14" />
                  ) : (
                    <div className="text-2xl font-semibold tabular-nums">
                      {card.value}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {card.description}
                  </p>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>线索列表</CardTitle>
            <CardDescription>
              按提交时间倒序展示，点击任意联系人可展开详情并填写跟进备注。
            </CardDescription>
          </div>
          <div
            className="
              flex flex-col gap-3
              lg:flex-row lg:items-center lg:justify-between
            "
          >
            <Tabs
              onValueChange={(value: unknown) => {
                if (
                  value === "ALL" ||
                  value === "NEW" ||
                  value === "CONTACTED" ||
                  value === "CLOSED"
                ) {
                  setStatusFilter(value);
                }
              }}
              value={statusFilter}
            >
              <TabsList>
                <TabsTrigger value="ALL">
                  全部{stats ? ` (${String(stats.total)})` : ""}
                </TabsTrigger>
                <TabsTrigger value="NEW">
                  待跟进{stats ? ` (${String(stats.new)})` : ""}
                </TabsTrigger>
                <TabsTrigger value="CONTACTED">
                  已联系{stats ? ` (${String(stats.contacted)})` : ""}
                </TabsTrigger>
                <TabsTrigger value="CLOSED">
                  已关闭{stats ? ` (${String(stats.closed)})` : ""}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div
              className="
                flex flex-col gap-2
                sm:flex-row sm:items-center
              "
            >
              <Select
                items={LEAD_ROLE_FILTER_ITEMS}
                onValueChange={(value) => {
                  if (
                    value === "ALL" ||
                    value === "owner" ||
                    value === "student"
                  ) {
                    setRoleFilter(value);
                  }
                }}
                value={roleFilter}
              >
                <SelectTrigger
                  aria-label="按身份筛选"
                  className="
                    w-full
                    sm:w-36
                  "
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {LEAD_ROLE_FILTER_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <InputGroup
                className="
                  w-full
                  sm:w-64
                "
              >
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="搜索线索"
                  onChange={(event) => {
                    setSearchText(event.target.value);
                  }}
                  placeholder="搜索姓名、手机号、小区或备注…"
                  value={searchText}
                />
                {searchText ? (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      aria-label="清空搜索"
                      onClick={() => {
                        setSearchText("");
                      }}
                      size="icon-xs"
                    >
                      <X />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>

              {hasActiveFilters ? (
                <Button
                  onClick={resetFilters}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <RotateCcw data-icon="inline-start" />
                  重置
                </Button>
              ) : null}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {paginationStatus === "LoadingFirstPage" ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : leads.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox />
                </EmptyMedia>
                <EmptyTitle>
                  {hasActiveFilters ? "没有匹配的留资线索" : "暂无试点留资"}
                </EmptyTitle>
                <EmptyDescription>
                  {hasActiveFilters
                    ? "请尝试调整状态、身份或关键词筛选条件。"
                    : "官网「申请试点开通」提交的线索会实时出现在这里。"}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                {hasActiveFilters ? (
                  <Button
                    onClick={resetFilters}
                    type="button"
                    variant="outline"
                  >
                    清空筛选条件
                  </Button>
                ) : (
                  <Button
                    onClick={() => {
                      setIsCreateOpen(true);
                    }}
                    type="button"
                  >
                    <Plus data-icon="inline-start" />
                    手动录入线索
                  </Button>
                )}
              </EmptyContent>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>联系人</TableHead>
                  <TableHead>身份</TableHead>
                  <TableHead>手机号</TableHead>
                  <TableHead>小区 / 区域</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>跟进备注</TableHead>
                  <TableHead>来源</TableHead>
                  <TableHead>提交时间</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leads.map((lead) => (
                  <LeadTableRow
                    key={lead._id}
                    lead={lead}
                    onCopyPhone={(phone) => {
                      void handleCopyPhone(phone);
                    }}
                    onQuickStatusChange={(item, nextStatus) => {
                      void handleQuickStatusChange(item, nextStatus);
                    }}
                    onRequestDelete={setPendingDeleteLead}
                    onSelect={setSelectedLeadId}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>

        <CardFooter
          className="
            flex flex-col gap-3 border-t
            sm:flex-row sm:items-center sm:justify-between
          "
        >
          <span className="text-xs text-muted-foreground">
            共显示 {leads.length} 条线索
          </span>
          <div className="flex items-center gap-3">
            {paginationStatus === "CanLoadMore" ||
            paginationStatus === "LoadingMore" ? (
              <Button
                disabled={paginationStatus === "LoadingMore"}
                onClick={() => {
                  loadMore(LEADS_PAGE_SIZE);
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                {paginationStatus === "LoadingMore" ? (
                  <Spinner data-icon="inline-start" />
                ) : null}
                {paginationStatus === "LoadingMore" ? "加载中…" : "加载更多"}
              </Button>
            ) : null}
            <span className="text-xs text-muted-foreground">
              实时连接 Convex 数据源
            </span>
          </div>
        </CardFooter>
      </Card>

      <LeadDetailSheet
        lead={selectedLead}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedLeadId(null);
          }
        }}
        onRequestDelete={(lead) => {
          setPendingDeleteLead(lead);
        }}
      />

      <CreateLeadDialog onOpenChange={setIsCreateOpen} open={isCreateOpen} />

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setPendingDeleteLead(null);
          }
        }}
        open={pendingDeleteLead !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除这条留资线索？</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDeleteLead
                ? `即将永久删除「${pendingDeleteLead.name}（${pendingDeleteLead.phone}）」的留资记录与跟进备注，该操作无法撤销。`
                : "删除后将无法恢复。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              onClick={() => {
                void handleConfirmDelete();
              }}
              variant="destructive"
            >
              {isDeleting ? <Spinner data-icon="inline-start" /> : null}
              {isDeleting ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default LeadsPageClient;
