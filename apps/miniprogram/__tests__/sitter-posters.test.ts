import type {
  Canvas2DContextLike,
  CanvasImageLike,
  CanvasLike,
} from "@miniprogram/utils/sitter-posters.js";

import {
  formatFenYuan,
  formatPersonaLabel,
  renderSitterCardPoster,
  renderVisitReportPoster,
  SITTER_PERSONA_OPTIONS,
  SITTER_TAG_PRESETS,
  VISIT_CHECK_ITEM_PRESETS,
} from "@miniprogram/utils/sitter-posters.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createMockCanvas = (failImageSrc = ""): CanvasLike => {
  const ctx: Canvas2DContextLike = {
    arc: vi.fn(),
    arcTo: vi.fn(),
    beginPath: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    drawImage: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: "",
    fillText: vi.fn(),
    font: "",
    globalAlpha: 1,
    lineTo: vi.fn(),
    lineWidth: 1,
    measureText: (text: string) => ({ width: text.length * 16 }),
    moveTo: vi.fn(),
    restore: vi.fn(),
    save: vi.fn(),
    setLineDash: vi.fn(),
    shadowBlur: 0,
    shadowColor: "",
    shadowOffsetY: 0,
    stroke: vi.fn(),
    strokeStyle: "",
    textAlign: "left",
    textBaseline: "top",
  };

  return {
    createImage: () => {
      let currentSrc = "";
      const image: CanvasImageLike = {
        height: 400,
        onerror: null,
        onload: null,
        get src() {
          return currentSrc;
        },
        set src(value: string) {
          currentSrc = value;
          queueMicrotask(() => {
            if (failImageSrc && value.includes(failImageSrc)) {
              image.onerror?.();
            } else {
              image.onload?.();
            }
          });
        },
        width: 600,
      };

      return image;
    },
    getContext: () => ctx,
    height: 0,
    width: 0,
  };
};

describe("miniprogram utils/sitter-posters", () => {
  beforeEach(() => {
    Object.assign(globalThis, {
      wx: {
        canvasToTempFilePath: vi.fn(
          (options: { success?: (res: { tempFilePath: string }) => void }) => {
            options.success?.({ tempFilePath: "wxfile://sitter-poster.png" });
          },
        ),
        getImageInfo: vi.fn(
          (options: {
            fail?: () => void;
            src: string;
            success?: (res: { path: string }) => void;
          }) => {
            if (options.src.includes("broken")) {
              options.fail?.();
              return;
            }

            options.success?.({ path: `/tmp/${options.src}` });
          },
        ),
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("exposes persona presets, checklist items, tags, and formatters", () => {
    expect(SITTER_PERSONA_OPTIONS).toHaveLength(4);
    expect(VISIT_CHECK_ITEM_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(SITTER_TAG_PRESETS.length).toBeGreaterThanOrEqual(6);

    expect(formatPersonaLabel("HOMEMAKER")).toBe("全职宝妈");
    expect(formatPersonaLabel("student")).toBe("高校宠护师");
    expect(formatPersonaLabel("UNKNOWN")).toBe("同小区邻居");
    expect(formatPersonaLabel()).toBe("同小区邻居");

    expect(formatFenYuan(3900)).toBe("39");
    expect(formatFenYuan(3950)).toBe("40");
    expect(formatFenYuan(0)).toBe("0");
  });

  it("renders standalone visit report poster across 0, 1, 2, and 3+ photos", async () => {
    const canvas0 = createMockCanvas();
    const out0 = await renderVisitReportPoster(canvas0, {
      checkItems: ["已添粮喂食", "已换鲜水", "关门反锁确认"],
      petName: "糯米",
      petType: "CAT",
      photoUrls: [],
      sitterVerified: true,
    });
    expect(out0).toBe("wxfile://sitter-poster.png");
    expect(canvas0.width).toBe(750);
    expect(canvas0.height).toBe(1220);

    const canvas1 = createMockCanvas();
    await expect(
      renderVisitReportPoster(canvas1, {
        checkItems: ["已外出遛狗"],
        communityLabel: "魏公村小区",
        durationMinutes: 35,
        note: "第一段超级长的照护日记，用来测试自动换行以及在达到最大行数时加上省略号截断的逻辑是否正常工作，毛孩子吃得非常香，还主动蹭手撒娇。\n第二段补充关门反锁状态和饮水机水位情况，保证主人完全放心，非常开心的一次上门！",
        petName: "团子",
        petType: "DOG",
        photoUrls: ["https://api.homepet.cn/p1.jpg"],
        sitterName: "王阿姨",
        sitterPersonaLabel: "同小区邻居",
        visitDate: "2030-06-15",
        visitTimeLabel: "19:00-19:35",
      }),
    ).resolves.toBe("wxfile://sitter-poster.png");

    const canvas2 = createMockCanvas();
    await expect(
      renderVisitReportPoster(canvas2, {
        checkItems: ["已添粮喂食", "已换鲜水"],
        petName: "小龟",
        petType: "OTHER",
        photoUrls: ["wxfile://a.jpg", "wxfile://b.jpg"],
      }),
    ).resolves.toBe("wxfile://sitter-poster.png");

    const canvas3 = createMockCanvas("err-img");
    await expect(
      renderVisitReportPoster(canvas3, {
        checkItems: ["已添粮喂食"],
        photoUrls: [
          "https://api.homepet.cn/p1.jpg",
          "https://api.homepet.cn/p2.jpg",
          "https://api.homepet.cn/p3.jpg",
          "https://api.homepet.cn/broken.jpg",
          "",
        ],
      }),
    ).resolves.toBe("wxfile://sitter-poster.png");
  });

  it("renders sitter public business card and rate sheet poster with and without avatar", async () => {
    const canvasWithAvatar = createMockCanvas();
    const out1 = await renderSitterCardPoster(canvasWithAvatar, {
      avatar: "https://api.homepet.cn/avatar.jpg",
      extraPetPriceFen: 1500,
      feedBasePriceFen: 4200,
      hasIntroVideo: true,
      holidayPriceFen: 6800,
      intro: "同小区常住宝妈，家里两只猫，早晚顺路连刷，认真负责。",
      name: "林邻居",
      persona: "HOMEMAKER",
      personaLabel: "全职宝妈",
      serviceCommunity: "魏公村·紫竹桥 1km",
      serviceRadiusKm: 3,
      sitterTags: [
        "同小区1km邻居",
        "5年养猫经验",
        "可喂药护理",
        "自带鞋套消毒",
        "早晚高峰可接",
        "支持顺路连刷",
      ],
      studentVerified: true,
      verified: true,
      walkBasePriceFen: 5200,
    });
    expect(out1).toBe("wxfile://sitter-poster.png");
    expect(canvasWithAvatar.width).toBe(750);
    expect(canvasWithAvatar.height).toBe(1140);

    const canvasFallback = createMockCanvas();
    await expect(
      renderSitterCardPoster(canvasFallback, {
        school: "北京理工大学",
      }),
    ).resolves.toBe("wxfile://sitter-poster.png");
  });
});
