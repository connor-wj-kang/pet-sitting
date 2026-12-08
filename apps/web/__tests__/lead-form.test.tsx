import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LeadForm } from "@/components/marketing/lead-form";
import { dispatchLeadRole, renderWithProviders } from "@/test-utils/render";

describe("LeadForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("switches role via toggle button and custom event", async () => {
    const { user } = renderWithProviders(<LeadForm />);

    const ownerButton = screen.getByRole("button", { name: "宠物主人" });
    const studentButton = screen.getByRole("button", {
      name: "宠护师（需实名）",
    });

    expect(ownerButton).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "申请试点开通" }),
    ).toBeInTheDocument();

    await user.click(studentButton);

    expect(studentButton).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "申请成为宠护师" }),
    ).toBeInTheDocument();

    dispatchLeadRole("owner");

    expect(ownerButton).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "申请试点开通" }),
    ).toBeInTheDocument();
  });

  it("submits lead payload via Convex and renders confirmation state", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "success",
          value: {
            id: "lead_101",
            message: "已收到您的试点申请",
            status: "NEW",
          },
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { user } = renderWithProviders(<LeadForm />);

    await user.type(screen.getByLabelText("姓名"), "王小明");
    await user.type(screen.getByLabelText("手机号"), "13800138000");
    await user.type(screen.getByLabelText("小区名称"), "朗润园");
    await user.click(screen.getByRole("button", { name: "申请试点开通" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "提交成功" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("已收到您的试点申请")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "再提交一条" }));

    await waitFor(() => {
      expect(screen.getByLabelText("姓名")).toHaveValue("");
    });
  });

  it("displays an accessible alert when Convex rejects submission", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          errorData: {
            code: "VALIDATION_ERROR",
            message: "请填写有效的中国大陆手机号",
          },
          errorMessage: "Uncaught ConvexError",
          status: "error",
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { user } = renderWithProviders(<LeadForm />);

    await user.type(screen.getByLabelText("姓名"), "王小明");
    await user.type(screen.getByLabelText("手机号"), "123");
    await user.click(screen.getByRole("button", { name: "申请试点开通" }));

    const alert = await screen.findByRole("alert");

    expect(alert).toHaveTextContent("请填写有效的中国大陆手机号");
  });
});
