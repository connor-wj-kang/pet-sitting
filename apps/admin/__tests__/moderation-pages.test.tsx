import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import CommunityPage from "@/app/(console)/community/page";
import IdentitiesPage from "@/app/(console)/verifications/identities/page";
import StudentsPage from "@/app/(console)/verifications/students/page";
import CommunityPageClient from "@/components/community/community-page-client";
import IdentitiesPageClient from "@/components/verifications/identities-page-client";
import StudentsPageClient from "@/components/verifications/students-page-client";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { getDefaultValidUntilDate } from "@/lib/formatters";
import { renderWithProviders } from "@/test-utils/render";

type CommunityPostItem = FunctionReturnType<
  typeof api.community.admin.listPosts
>["page"][number];

describe("IdentitiesPageClient", () => {
  test("masks identity PII by default, reveals on audited action, and supports hiding", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<IdentitiesPage />, { convexClient });

    expect(
      screen.getByRole("heading", { level: 1, name: "实名认证审核" }),
    ).toBeVisible();
    expect(screen.getByText("林*芸")).toBeVisible();
    expect(screen.getByText("110***********002X")).toBeVisible();
    expect(screen.queryByText("11010519491231002X")).not.toBeInTheDocument();
    expect(screen.queryByText("林晓芸")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "查看明文" }));

    expect(
      convexClient.getMutationCalls(api.verifications.admin.revealIdentityPii),
    ).toEqual([{ id: "iver_mock_01" }]);
    expect(await screen.findByText("11010519491231002X")).toBeVisible();
    expect(screen.getByText("林晓芸")).toBeVisible();
    expect(
      await screen.findByText("已记录实名敏感信息查阅审计日志"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "隐藏" }));

    expect(screen.queryByText("11010519491231002X")).not.toBeInTheDocument();
    expect(screen.getByText("110***********002X")).toBeVisible();
  });

  test("approves a pending identity verification after confirmation", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<IdentitiesPageClient />, {
      convexClient,
    });

    await user.click(screen.getByRole("button", { name: "通过" }));

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "确认通过实名认证？",
    });
    expect(within(confirmDialog).getByText("确认通过实名认证？")).toBeVisible();

    await user.click(
      within(confirmDialog).getByRole("button", { name: "确认通过" }),
    );

    expect(
      convexClient.getMutationCalls(
        api.verifications.admin.approveIdentityVerification,
      ),
    ).toEqual([{ id: "iver_mock_01" }]);
    expect(await screen.findByText("当前筛选下暂无实名认证记录")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "已认证" }));
    expect(screen.getByText("林*芸")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "通过" }),
    ).not.toBeInTheDocument();
  });

  test("rejects a pending identity verification with required reason", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<IdentitiesPageClient />, {
      convexClient,
    });

    await user.click(screen.getByRole("button", { name: "驳回" }));

    const dialog = await screen.findByRole("dialog", {
      name: "驳回实名认证申请",
    });
    await user.type(
      within(dialog).getByLabelText("驳回原因"),
      "身份证照片边角模糊，请重新拍摄上传",
    );
    await user.click(within(dialog).getByRole("button", { name: "确认驳回" }));

    expect(
      convexClient.getMutationCalls(
        api.verifications.admin.rejectIdentityVerification,
      ),
    ).toEqual([
      {
        id: "iver_mock_01",
        reason: "身份证照片边角模糊，请重新拍摄上传",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已驳回" }));
    expect(
      screen.getByText("身份证照片边角模糊，请重新拍摄上传"),
    ).toBeVisible();
  });

  test("surfaces error toast when reveal or approve fails and supports empty state reset", async () => {
    const convexClient = createDefaultMockConvexClient();
    convexClient.setMutation(api.verifications.admin.revealIdentityPii, () => {
      throw new ConvexError({ message: "暂无权限查看敏感信息" });
    });
    convexClient.setMutation(
      api.verifications.admin.approveIdentityVerification,
      () => {
        throw new ConvexError({ message: "该实名认证申请已处理" });
      },
    );

    const { user } = renderWithProviders(<IdentitiesPageClient />, {
      convexClient,
    });

    await user.click(screen.getByRole("button", { name: "查看明文" }));
    expect(await screen.findByText("暂无权限查看敏感信息")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "通过" }));
    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "确认通过实名认证？",
    });
    await user.click(
      within(confirmDialog).getByRole("button", { name: "确认通过" }),
    );
    expect(await screen.findByText("该实名认证申请已处理")).toBeVisible();
    await user.click(
      within(confirmDialog).getByRole("button", { name: "取消" }),
    );

    await user.click(screen.getByRole("tab", { name: "已认证" }));
    expect(screen.getByText("当前筛选下暂无实名认证记录")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "查看全部记录" }));
    expect(screen.getByText("林*芸")).toBeVisible();
  });
});

describe("StudentsPageClient", () => {
  test("masks student PII by default, reveals on audited action, and approves with custom validity date", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<StudentsPage />, { convexClient });

    expect(
      screen.getByRole("heading", { level: 1, name: "学籍认证审核" }),
    ).toBeVisible();
    expect(screen.getByText("中国农业大学")).toBeVisible();
    expect(screen.getByText("陈*雅")).toBeVisible();
    expect(screen.getByText("******0899")).toBeVisible();
    expect(screen.getByText("学信网：AB******EF56")).toBeVisible();
    expect(screen.queryByText("陈小雅")).not.toBeInTheDocument();
    expect(screen.queryByText("2024010899")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "查看明文" }));
    expect(
      convexClient.getMutationCalls(api.verifications.admin.revealStudentPii),
    ).toEqual([{ id: "sver_mock_01" }]);
    expect(await screen.findByText("陈小雅")).toBeVisible();
    expect(screen.getByText("2024010899")).toBeVisible();
    expect(screen.getByText("学信网：AB12CD34EF56")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "隐藏" }));
    expect(screen.queryByText("陈小雅")).not.toBeInTheDocument();
    expect(screen.getByText("陈*雅")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "通过" }));

    const dialog = await screen.findByRole("dialog", {
      name: "通过学籍认证申请",
    });
    const dateInput = within(dialog).getByLabelText("认证有效期至");
    expect(dateInput).toHaveValue(getDefaultValidUntilDate());

    await user.clear(dateInput);
    await user.type(dateInput, "2027-06-30");
    await user.click(within(dialog).getByRole("button", { name: "确认通过" }));

    expect(
      convexClient.getMutationCalls(
        api.verifications.admin.approveStudentVerification,
      ),
    ).toEqual([
      {
        id: "sver_mock_01",
        validUntilDate: "2027-06-30",
      },
    ]);

    expect(await screen.findByText("当前筛选下暂无学籍认证记录")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "已认证" }));
    expect(screen.getByText("中国农业大学")).toBeVisible();
    expect(screen.getByText("已处理")).toBeVisible();
  });

  test("approves with blank validity date using default one-year expiry", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<StudentsPageClient />, {
      convexClient,
    });

    await user.click(screen.getByRole("button", { name: "通过" }));

    const dialog = await screen.findByRole("dialog", {
      name: "通过学籍认证申请",
    });
    const dateInput = within(dialog).getByLabelText("认证有效期至");
    await user.clear(dateInput);
    await user.click(within(dialog).getByRole("button", { name: "确认通过" }));

    expect(
      convexClient.getMutationCalls(
        api.verifications.admin.approveStudentVerification,
      ),
    ).toEqual([
      {
        id: "sver_mock_01",
        validUntilDate: undefined,
      },
    ]);
  });

  test("rejects a pending student verification with required reason and handles approval errors", async () => {
    const convexClient = createDefaultMockConvexClient();
    convexClient.setMutation(
      api.verifications.admin.approveStudentVerification,
      () => {
        throw new ConvexError({ message: "认证有效期必须在未来 5 年内" });
      },
    );

    const { user } = renderWithProviders(<StudentsPageClient />, {
      convexClient,
    });

    await user.click(screen.getByRole("button", { name: "通过" }));
    const approveDialog = await screen.findByRole("dialog", {
      name: "通过学籍认证申请",
    });
    await user.click(
      within(approveDialog).getByRole("button", { name: "确认通过" }),
    );
    expect(
      await within(approveDialog).findByText("认证有效期必须在未来 5 年内"),
    ).toBeVisible();
    await user.click(
      within(approveDialog).getByRole("button", { name: "取消" }),
    );

    await user.click(screen.getByRole("button", { name: "驳回" }));
    const rejectDialog = await screen.findByRole("dialog", {
      name: "驳回学籍认证申请",
    });
    await user.type(
      within(rejectDialog).getByLabelText("驳回原因"),
      "学信网在线验证码已失效，请重新生成",
    );
    await user.click(
      within(rejectDialog).getByRole("button", { name: "确认驳回" }),
    );

    expect(
      convexClient.getMutationCalls(
        api.verifications.admin.rejectStudentVerification,
      ),
    ).toEqual([
      {
        id: "sver_mock_01",
        reason: "学信网在线验证码已失效，请重新生成",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已驳回" }));
    expect(
      screen.getByText("学信网在线验证码已失效，请重新生成"),
    ).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "已过期" }));
    expect(screen.getByText("当前筛选下暂无学籍认证记录")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "查看全部记录" }));
    expect(screen.getByText("中国农业大学")).toBeVisible();
  });
});

describe("CommunityPageClient", () => {
  test("approves pending post, supports takedown reject on approved post, and locks MACHINE_REVIEWING posts", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<CommunityPage />, { convexClient });

    expect(
      screen.getByRole("heading", { level: 1, name: "社区动态审核" }),
    ).toBeVisible();
    expect(
      screen.getByText("糯米今天吃得很开心，感谢宠托师细致换水和清理猫砂！"),
    ).toBeVisible();
    expect(screen.getByText("高风险")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "机审中" }));
    expect(screen.getByText("正在等待微信图片安全回调审核中...")).toBeVisible();
    expect(screen.getByText("机审处理中，暂不可人工操作")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "通过" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "驳回" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "待人工复核" }));
    await user.click(screen.getByRole("button", { name: "通过" }));

    const approveDialog = await screen.findByRole("alertdialog", {
      name: "确认通过该社区动态？",
    });
    await user.click(
      within(approveDialog).getByRole("button", { name: "确认通过" }),
    );

    expect(
      convexClient.getMutationCalls(api.community.admin.approvePost),
    ).toEqual([{ id: "post_mock_01" }]);
    expect(await screen.findByText("当前筛选下暂无社区动态")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "查看全部动态" }));
    expect(
      screen.getByText("糯米今天吃得很开心，感谢宠托师细致换水和清理猫砂！"),
    ).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "已通过" }));
    await user.click(screen.getByRole("button", { name: "下架驳回" }));

    const takedownDialog = await screen.findByRole("dialog", {
      name: "下架并驳回社区动态",
    });
    await user.type(
      within(takedownDialog).getByLabelText("驳回原因"),
      "二次巡检发现站外引流联系方式",
    );
    await user.click(
      within(takedownDialog).getByRole("button", { name: "确认下架驳回" }),
    );

    expect(
      convexClient.getMutationCalls(api.community.admin.rejectPost),
    ).toEqual([
      {
        id: "post_mock_01",
        reason: "二次巡检发现站外引流联系方式",
      },
    ]);
  });

  test("rejects pending post, supports re-approving rejected post, and previews media images", async () => {
    const convexClient = createDefaultMockConvexClient();
    const mediaPost: CommunityPostItem = {
      _creationTime: Date.UTC(2026, 11, 7, 7, 0, 0),
      _id: "post_mock_media" as CommunityPostItem["_id"],
      authorAvatarUrl: "https://example.com/avatar.png",
      authorId: "user_mock_owner_01" as CommunityPostItem["authorId"],
      authorName: "林宠主",
      content: "分享今天主子的高清照片！",
      hugCount: 3,
      milestoneText: "",
      moderationReason: "包含多图待复核",
      moderationRisk: "LOW",
      moderationStatus: "PENDING",
      mood: "惬意",
      petBreed: "布偶猫",
      petName: "泡芙",
      resolvedImageUrls: ["https://example.com/cat-photo-1.jpg"],
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: "",
      riskPriority: 2,
      visibility: "PUBLIC",
    };

    let currentPost: CommunityPostItem = mediaPost;

    convexClient.setQueryResolver(api.community.admin.listPosts, (args) => ({
      continueCursor: "",
      isDone: true,
      page:
        args.status === undefined ||
        currentPost.moderationStatus === args.status
          ? [currentPost]
          : [],
    }));
    convexClient.setMutation(api.community.admin.rejectPost, (args) => {
      currentPost = {
        ...currentPost,
        moderationStatus: "REJECTED",
        reviewedAt: Date.UTC(2026, 11, 7, 8, 0, 0),
        reviewedBy: "admin",
        reviewNote: args.reason,
      };
      convexClient.invalidateQueries();
      return currentPost;
    });
    convexClient.setMutation(api.community.admin.approvePost, () => {
      currentPost = {
        ...currentPost,
        moderationStatus: "APPROVED",
        reviewedAt: Date.UTC(2026, 11, 7, 9, 0, 0),
        reviewedBy: "admin",
        reviewNote: "",
      };
      convexClient.invalidateQueries();
      return currentPost;
    });

    const { user } = renderWithProviders(<CommunityPageClient />, {
      convexClient,
    });

    await user.click(
      screen.getByRole("button", { name: "预览林宠主发布的动态配图 1" }),
    );
    const previewDialog = await screen.findByRole("dialog", {
      name: "动态配图预览",
    });
    expect(within(previewDialog).getByText("动态配图预览")).toBeVisible();
    expect(
      within(previewDialog).getByRole("img", {
        name: "林宠主发布的动态配图 1",
      }),
    ).toBeVisible();
    await user.click(
      within(previewDialog).getByRole("button", { name: "Close" }),
    );

    await user.click(screen.getByRole("button", { name: "驳回" }));
    const rejectDialog = await screen.findByRole("dialog", {
      name: "驳回社区动态",
    });
    await user.type(
      within(rejectDialog).getByLabelText("驳回原因"),
      "图片模糊需要重新上传",
    );
    await user.click(
      within(rejectDialog).getByRole("button", { name: "确认驳回" }),
    );

    expect(
      convexClient.getMutationCalls(api.community.admin.rejectPost),
    ).toEqual([
      {
        id: "post_mock_media",
        reason: "图片模糊需要重新上传",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已驳回" }));
    expect(screen.getByText("审核备注：图片模糊需要重新上传")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "重新通过" }));
    const reapproveDialog = await screen.findByRole("alertdialog", {
      name: "确认重新通过该动态？",
    });
    await user.click(
      within(reapproveDialog).getByRole("button", { name: "确认重新通过" }),
    );

    expect(
      convexClient.getMutationCalls(api.community.admin.approvePost),
    ).toEqual([{ id: "post_mock_media" }]);
  });
});
