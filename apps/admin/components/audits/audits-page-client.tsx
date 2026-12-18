"use client";

import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { usePaginatedQuery } from "convex/react";
import { RotateCcw, ScrollText, Search, X } from "lucide-react";
import { useState } from "react";

import type { SemanticBadgeVariant } from "@/lib/formatters";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, getAuditActionLabel } from "@/lib/formatters";

type AuditAction = NonNullable<
  FunctionArgs<typeof api.audits.admin.list>["action"]
>;

type AuditActionFilter = "ALL" | AuditAction;

type AuditLogItem = FunctionReturnType<
  typeof api.audits.admin.list
>["page"][number];

const PAGE_SIZE = 30;

const ALL_AUDIT_ACTIONS: readonly AuditAction[] = [
  "ADMIN_ACCOUNT_CREATED",
  "ADMIN_ACCOUNT_STATUS_UPDATED",
  "COMMUNITY_POST_APPROVED",
  "COMMUNITY_POST_REJECTED",
  "DISPUTE_RESOLVED",
  "FEE_RULE_UPDATED",
  "IDENTITY_PII_VIEWED",
  "IDENTITY_VERIFICATION_APPROVED",
  "IDENTITY_VERIFICATION_REJECTED",
  "LEAD_CREATED",
  "LEAD_REMOVED",
  "LEAD_UPDATED",
  "LEGAL_DOCUMENT_UPDATED",
  "ORDER_CANCELLED_BY_ADMIN",
  "PET_PLACE_CREATED",
  "PET_PLACE_DELETED",
  "PET_PLACE_UPDATED",
  "PET_PLACES_AMAP_SYNCED",
  "PET_PLACES_OPEN_DATA_IMPORTED",
  "REFUND_APPROVED",
  "REFUND_COMPLETED",
  "REFUND_FAILED",
  "REFUND_REJECTED",
  "SETTLEMENT_COMPLETED",
  "SITE_SELECTION_CSV_IMPORTED",
  "SITE_SELECTION_OVERRIDE_UPDATED",
  "SITE_SELECTION_SYNCED",
  "SITTER_EARLY_BIRD_UPDATED",
  "STUDENT_PII_VIEWED",
  "STUDENT_VERIFICATION_APPROVED",
  "STUDENT_VERIFICATION_REJECTED",
  "USER_DISABLED",
  "USER_ENABLED",
  "USER_ROLE_UPDATED",
  "WITHDRAWAL_APPROVE",
  "WITHDRAWAL_CANCEL",
  "WITHDRAWAL_REJECT",
];

const AUDIT_ACTION_FILTER_ITEMS: readonly {
  label: string;
  value: AuditActionFilter;
}[] = [
  { label: "全部操作类型", value: "ALL" },
  ...ALL_AUDIT_ACTIONS.map((action) => ({
    label: getAuditActionLabel(action),
    value: action,
  })),
];

const isAuditActionFilter = (value: unknown): value is AuditActionFilter => {
  return AUDIT_ACTION_FILTER_ITEMS.some((item) => item.value === value);
};

const getAuditBadgeVariant = (
  action: AuditLogItem["action"],
): SemanticBadgeVariant => {
  switch (action) {
    case "ADMIN_ACCOUNT_CREATED":
    case "COMMUNITY_POST_APPROVED":
    case "IDENTITY_VERIFICATION_APPROVED":
    case "LEAD_CREATED":
    case "PET_PLACE_CREATED":
    case "PET_PLACES_AMAP_SYNCED":
    case "PET_PLACES_OPEN_DATA_IMPORTED":
    case "REFUND_APPROVED":
    case "REFUND_COMPLETED":
    case "SETTLEMENT_COMPLETED":
    case "SITE_SELECTION_SYNCED":
    case "STUDENT_VERIFICATION_APPROVED":
    case "USER_ENABLED":
    case "WITHDRAWAL_APPROVE": {
      return "default";
    }
    case "ADMIN_ACCOUNT_STATUS_UPDATED":
    case "DISPUTE_RESOLVED":
    case "FEE_RULE_UPDATED":
    case "LEAD_UPDATED":
    case "LEGAL_DOCUMENT_UPDATED":
    case "PET_PLACE_UPDATED":
    case "SITE_SELECTION_CSV_IMPORTED":
    case "SITE_SELECTION_OVERRIDE_UPDATED":
    case "SITTER_EARLY_BIRD_UPDATED":
    case "USER_ROLE_UPDATED": {
      return "secondary";
    }
    case "COMMUNITY_POST_REJECTED":
    case "IDENTITY_PII_VIEWED":
    case "IDENTITY_VERIFICATION_REJECTED":
    case "LEAD_REMOVED":
    case "ORDER_CANCELLED_BY_ADMIN":
    case "PET_PLACE_DELETED":
    case "REFUND_FAILED":
    case "REFUND_REJECTED":
    case "STUDENT_PII_VIEWED":
    case "STUDENT_VERIFICATION_REJECTED":
    case "USER_DISABLED":
    case "WITHDRAWAL_CANCEL":
    case "WITHDRAWAL_REJECT": {
      return "destructive";
    }
  }
};

const AuditsPageClient = () => {
  const [actionFilter, setActionFilter] = useState<AuditActionFilter>("ALL");
  const [searchText, setSearchText] = useState("");

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: audits,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.audits.admin.list,
    isHydrated
      ? {
          action: actionFilter === "ALL" ? undefined : actionFilter,
          search: searchText.trim() || undefined,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const hasActiveFilters =
    actionFilter !== "ALL" || searchText.trim().length > 0;

  const resetFilters = () => {
    setActionFilter("ALL");
    setSearchText("");
  };

  const renderContent = () => {
    if (paginationStatus === "LoadingFirstPage") {
      return (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      );
    }

    if (audits.length === 0) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText />
            </EmptyMedia>
            <EmptyTitle>
              {hasActiveFilters ? "没有匹配的审计日志" : "暂无管理操作审计日志"}
            </EmptyTitle>
            <EmptyDescription>
              {hasActiveFilters
                ? "请尝试更换操作类型筛选或搜索关键词。"
                : "管理员执行审核、放款、费率变更或查看实名敏感信息后将自动写入不可篡改审计记录。"}
            </EmptyDescription>
          </EmptyHeader>
          {hasActiveFilters ? (
            <EmptyContent>
              <Button onClick={resetFilters} type="button" variant="outline">
                清空筛选条件
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      );
    }

    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>操作类型</TableHead>
            <TableHead>操作人</TableHead>
            <TableHead>资源对象</TableHead>
            <TableHead>变更详情</TableHead>
            <TableHead>操作时间</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {audits.map((item) => (
            <TableRow key={item._id}>
              <TableCell>
                <Badge variant={getAuditBadgeVariant(item.action)}>
                  {getAuditActionLabel(item.action)}
                </Badge>
              </TableCell>
              <TableCell className="font-medium">{item.actor}</TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs text-muted-foreground">
                    {item.resourceType}
                  </span>
                  <span className="font-mono text-xs">{item.resourceId}</span>
                </div>
              </TableCell>
              <TableCell className="max-w-md whitespace-normal">
                <span className="text-sm wrap-break-word">
                  {item.detail || "—"}
                </span>
              </TableCell>
              <TableCell className="text-xs text-muted-foreground tabular-nums">
                {formatDateTime(item._creationTime)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="记录所有审核、资金结算、账号治理与敏感信息查阅行为，支持按操作类型与关键词检索。"
        title="管理操作审计日志"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>审计记录台账</CardTitle>
            <CardDescription>
              按时间倒序展示管理端操作轨迹，支持组合操作类型与关键词检索。
            </CardDescription>
          </div>
          <div
            className="
              flex flex-col gap-2
              sm:flex-row sm:items-center
            "
          >
            <InputGroup
              className="
                w-full
                sm:w-72
              "
            >
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="搜索审计日志"
                onChange={(event) => {
                  setSearchText(event.target.value);
                }}
                placeholder="搜索操作人、资源 ID 或变更详情…"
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

            <Select
              items={AUDIT_ACTION_FILTER_ITEMS}
              onValueChange={(value) => {
                if (isAuditActionFilter(value)) {
                  setActionFilter(value);
                }
              }}
              value={actionFilter}
            >
              <SelectTrigger
                aria-label="按操作类型筛选"
                className="
                  w-full
                  sm:w-52
                "
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {AUDIT_ACTION_FILTER_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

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
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {renderContent()}
          <PaginationFooter
            count={audits.length}
            itemLabel="条审计日志"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>
    </div>
  );
};

export default AuditsPageClient;
