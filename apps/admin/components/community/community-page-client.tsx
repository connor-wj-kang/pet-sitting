"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import {
  Check,
  MessageSquareWarning,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import ReasonDialog from "@/components/shared/reason-dialog";
import StatusBadge from "@/components/shared/status-badge";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, getAdminErrorMessage } from "@/lib/formatters";

type CommunityPostItem = FunctionReturnType<
  typeof api.community.admin.listPosts
>["page"][number];

type CommunityStatusFilter =
  "ALL" | "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";

type PreviewImageState = {
  alt: string;
  index: number;
  total: number;
  url: string;
};

const PAGE_SIZE = 20;

const CommunityPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<CommunityStatusFilter>("PENDING");
  const [pendingApprovePost, setPendingApprovePost] =
    useState<CommunityPostItem | null>(null);
  const [isApproving, setIsApproving] = useState(false);
  const [pendingRejectPost, setPendingRejectPost] =
    useState<CommunityPostItem | null>(null);
  const [previewImage, setPreviewImage] = useState<null | PreviewImageState>(
    null,
  );

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: posts,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.community.admin.listPosts,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const approvePost = useMutation(api.community.admin.approvePost);
  const rejectPost = useMutation(api.community.admin.rejectPost);

  const handleConfirmApprove = async () => {
    if (!pendingApprovePost) {
      return;
    }

    setIsApproving(true);

    try {
      await approvePost({ id: pendingApprovePost._id });
      toast.add({
        description: `已放行「${pendingApprovePost.authorName || "匿名用户"}」发布的社区动态。`,
        title: "动态已审核通过",
        type: "success",
      });
      setPendingApprovePost(null);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "通过审核失败，请稍后重试"),
        title: "操作失败",
        type: "error",
      });
    } finally {
      setIsApproving(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!pendingRejectPost) {
      return;
    }

    await rejectPost({
      id: pendingRejectPost._id,
      reason,
    });
    toast.add({
      description: `已驳回「${pendingRejectPost.authorName || "匿名用户"}」发布的社区动态。`,
      title:
        pendingRejectPost.moderationStatus === "APPROVED"
          ? "已下架并驳回动态"
          : "已驳回社区动态",
      type: "success",
    });
    setPendingRejectPost(null);
  };

  const renderPostActions = (post: CommunityPostItem) => {
    switch (post.moderationStatus) {
      case "APPROVED": {
        return (
          <Button
            onClick={() => {
              setPendingRejectPost(post);
            }}
            size="sm"
            type="button"
            variant="destructive"
          >
            <X data-icon="inline-start" />
            下架驳回
          </Button>
        );
      }
      case "MACHINE_REVIEWING": {
        return (
          <Badge variant="secondary">
            <ShieldAlert aria-hidden="true" data-icon="inline-start" />
            机审处理中，暂不可人工操作
          </Badge>
        );
      }
      case "PENDING": {
        return (
          <>
            <Button
              onClick={() => {
                setPendingApprovePost(post);
              }}
              size="sm"
              type="button"
            >
              <Check data-icon="inline-start" />
              通过
            </Button>
            <Button
              onClick={() => {
                setPendingRejectPost(post);
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              <X data-icon="inline-start" />
              驳回
            </Button>
          </>
        );
      }
      case "REJECTED": {
        return (
          <Button
            onClick={() => {
              setPendingApprovePost(post);
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            <RotateCcw data-icon="inline-start" />
            重新通过
          </Button>
        );
      }
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="待审核队列按高风险优先、提交时间先到先审排序；机审中动态禁止人工提前放行。"
        title="社区动态审核"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>社区图文动态队列</CardTitle>
            <CardDescription>
              点击配图可放大核查；已通过动态支持人工下架驳回，已驳回动态支持复审重新通过。
            </CardDescription>
          </div>

          <Tabs
            onValueChange={(value: unknown) => {
              if (
                value === "PENDING" ||
                value === "MACHINE_REVIEWING" ||
                value === "APPROVED" ||
                value === "REJECTED" ||
                value === "ALL"
              ) {
                setStatusFilter(value);
              }
            }}
            value={statusFilter}
          >
            <TabsList>
              <TabsTrigger value="PENDING">待人工复核</TabsTrigger>
              <TabsTrigger value="MACHINE_REVIEWING">机审中</TabsTrigger>
              <TabsTrigger value="APPROVED">已通过</TabsTrigger>
              <TabsTrigger value="REJECTED">已驳回</TabsTrigger>
              <TabsTrigger value="ALL">全部</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {paginationStatus === "LoadingFirstPage" ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : posts.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MessageSquareWarning />
                </EmptyMedia>
                <EmptyTitle>当前筛选下暂无社区动态</EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "PENDING"
                    ? "所有待人工复核的社区动态均已处理完毕。"
                    : "可切换其他审核状态标签查看动态记录。"}
                </EmptyDescription>
              </EmptyHeader>
              {statusFilter !== "ALL" ? (
                <EmptyContent>
                  <Button
                    onClick={() => {
                      setStatusFilter("ALL");
                    }}
                    type="button"
                    variant="outline"
                  >
                    查看全部动态
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <div className="flex flex-col gap-4">
              {posts.map((post) => {
                const authorLabel = post.authorName || "匿名用户";
                const authorInitial = authorLabel.slice(0, 1);
                const petLabel = [post.petName, post.petBreed]
                  .filter((part) => part.trim().length > 0)
                  .join(" · ");

                return (
                  <article
                    className="flex flex-col gap-3 rounded-xl border p-4"
                    key={post._id}
                  >
                    <div
                      className="
                        flex flex-col gap-3
                        sm:flex-row sm:items-start sm:justify-between
                      "
                    >
                      <div className="flex items-center gap-3">
                        <Avatar>
                          {post.authorAvatarUrl ? (
                            <AvatarImage
                              alt={`${authorLabel}的头像`}
                              src={post.authorAvatarUrl}
                            />
                          ) : null}
                          <AvatarFallback>{authorInitial}</AvatarFallback>
                        </Avatar>
                        <div className="flex flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{authorLabel}</span>
                            <StatusBadge status={post.visibility} />
                          </div>
                          <span className="text-xs text-muted-foreground">
                            发布于 {formatDateTime(post._creationTime)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={post.moderationRisk} />
                        <StatusBadge status={post.moderationStatus} />
                      </div>
                    </div>

                    <p className="text-sm/relaxed whitespace-pre-wrap">
                      {post.content}
                    </p>

                    {petLabel ||
                    post.mood ||
                    post.milestoneText ||
                    post.hugCount > 0 ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {petLabel ? (
                          <Badge variant="outline">宠物：{petLabel}</Badge>
                        ) : null}
                        {post.mood ? (
                          <Badge variant="outline">心情：{post.mood}</Badge>
                        ) : null}
                        {post.milestoneText ? (
                          <Badge variant="secondary">
                            {post.milestoneText}
                          </Badge>
                        ) : null}
                        {post.hugCount > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            抱抱 {String(post.hugCount)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {post.resolvedImageUrls.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {post.resolvedImageUrls.map((url, index) => {
                          const imageAlt = `${authorLabel}发布的动态配图 ${String(index + 1)}`;

                          return (
                            <button
                              aria-label={`预览${imageAlt}`}
                              className="
                                overflow-hidden rounded-lg border
                                focus-visible:ring-2 focus-visible:ring-ring
                                focus-visible:outline-none
                              "
                              key={url}
                              onClick={() => {
                                setPreviewImage({
                                  alt: imageAlt,
                                  index,
                                  total: post.resolvedImageUrls.length,
                                  url,
                                });
                              }}
                              type="button"
                            >
                              <Image
                                alt={imageAlt}
                                className="
                                  size-20 object-cover transition
                                  hover:opacity-90
                                "
                                height={80}
                                src={url}
                                unoptimized
                                width={80}
                              />
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    {post.moderationReason ||
                    post.reviewNote ||
                    post.reviewedAt !== null ? (
                      <div
                        className="
                          flex flex-col gap-1 rounded-lg bg-muted/50 px-3 py-2
                          text-xs text-muted-foreground
                        "
                      >
                        {post.moderationReason ? (
                          <span>风控说明：{post.moderationReason}</span>
                        ) : null}
                        {post.reviewNote ? (
                          <span>审核备注：{post.reviewNote}</span>
                        ) : null}
                        {post.reviewedAt !== null ? (
                          <span>
                            最近审核：{post.reviewedBy || "管理员"} ·{" "}
                            {formatDateTime(post.reviewedAt)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    <div
                      className="
                        flex flex-wrap items-center justify-end gap-2 border-t
                        pt-3
                      "
                    >
                      {renderPostActions(post)}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <PaginationFooter
            count={posts.length}
            itemLabel="条社区动态"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setPreviewImage(null);
          }
        }}
        open={previewImage !== null}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>动态配图预览</DialogTitle>
            <DialogDescription>
              {previewImage
                ? `${previewImage.alt}（第 ${String(previewImage.index + 1)} / ${String(previewImage.total)} 张）`
                : "查看动态上传的原始配图。"}
            </DialogDescription>
          </DialogHeader>
          {previewImage ? (
            <div
              className="
                flex justify-center overflow-hidden rounded-lg bg-muted
              "
            >
              <Image
                alt={previewImage.alt}
                className="max-h-96 w-full object-contain"
                height={600}
                src={previewImage.url}
                unoptimized
                width={800}
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !isApproving) {
            setPendingApprovePost(null);
          }
        }}
        open={pendingApprovePost !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingApprovePost?.moderationStatus === "REJECTED"
                ? "确认重新通过该动态？"
                : "确认通过该社区动态？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingApprovePost
                ? `即将放行「${pendingApprovePost.authorName || "匿名用户"}」发布的社区动态，通过后符合公开可见性的动态将展示在社区广场。`
                : "确认放行该社区动态。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isApproving}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isApproving}
              onClick={() => {
                void handleConfirmApprove();
              }}
            >
              {isApproving ? <Spinner data-icon="inline-start" /> : null}
              {isApproving
                ? "提交中…"
                : pendingApprovePost?.moderationStatus === "REJECTED"
                  ? "确认重新通过"
                  : "确认通过"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ReasonDialog
        confirmLabel={
          pendingRejectPost?.moderationStatus === "APPROVED"
            ? "确认下架驳回"
            : "确认驳回"
        }
        description={
          pendingRejectPost
            ? pendingRejectPost.moderationStatus === "APPROVED"
              ? `请填写下架并驳回「${pendingRejectPost.authorName || "匿名用户"}」动态的原因，操作后动态将不再公开展示。`
              : `请填写驳回「${pendingRejectPost.authorName || "匿名用户"}」动态的原因（200 字以内）。`
            : "请填写驳回原因。"
        }
        maxLength={200}
        onConfirm={handleConfirmReject}
        onOpenChange={(open) => {
          if (!open) {
            setPendingRejectPost(null);
          }
        }}
        open={pendingRejectPost !== null}
        placeholder="请说明违规类型或需修改的具体内容（200 字以内）..."
        reasonLabel="驳回原因"
        required
        title={
          pendingRejectPost?.moderationStatus === "APPROVED"
            ? "下架并驳回社区动态"
            : "驳回社区动态"
        }
      />
    </div>
  );
};

export default CommunityPageClient;
