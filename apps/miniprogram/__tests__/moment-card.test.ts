import type {
  Canvas2DContextLike,
  CanvasImageLike,
  CanvasLike,
} from "@miniprogram-legacy/utils/moment-card.js";

import {
  buildShareTitle,
  formatDateStamp,
  getMoodTheme,
  MOOD_LIST,
  renderMilestoneCard,
  renderMilestoneShare54,
  renderPosterCard,
  renderShareCard54,
} from "@miniprogram-legacy/utils/moment-card.js";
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
    measureText: (text: string) => ({ width: text.length * 14 }),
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

describe("miniprogram utils/moment-card", () => {
  beforeEach(() => {
    Object.assign(globalThis, {
      wx: {
        canvasToTempFilePath: vi.fn(
          (options: { success?: (res: { tempFilePath: string }) => void }) => {
            options.success?.({ tempFilePath: "wxfile://rendered.png" });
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

  it("resolves mood themes, date stamps, and share titles for every mood", () => {
    expect(MOOD_LIST.length).toBe(7);
    expect(getMoodTheme("birthday").code).toBe("BIRTHDAY");
    expect(getMoodTheme("UNKNOWN").code).toBe("DAILY");
    expect(getMoodTheme().code).toBe("DAILY");

    expect(formatDateStamp("invalid-date")).toEqual({
      day: "01",
      full: "2026.12.05",
      monthEn: "TODAY",
    });
    expect(formatDateStamp(new Date(2026, 0, 9).toISOString())).toEqual({
      day: "09",
      full: "2026.01.09",
      monthEn: "JAN",
    });

    expect(
      buildShareTitle({
        milestoneText: "3岁啦",
        mood: "BIRTHDAY",
        petName: "团团",
      }),
    ).toBe("团团 3岁啦 · 岁岁平安");
    expect(buildShareTitle({ mood: "BIRTHDAY" })).toBe(
      "毛孩子生日快乐 · 岁岁平安",
    );
    expect(
      buildShareTitle({
        milestoneText: "第365天",
        mood: "ANNIVERSARY",
        petName: "年糕",
      }),
    ).toBe("和年糕 第365天 · 相伴纪念");
    expect(buildShareTitle({ mood: "ANNIVERSARY" })).toBe(
      "和毛孩子的纪念日 · 相伴纪念",
    );
    expect(buildShareTitle({ mood: "SICK", petName: "橘子" })).toBe(
      "橘子乖乖养病中 · 祝早日康复",
    );
    expect(buildShareTitle({ mood: "SAD", petName: "奶糖" })).toBe(
      "记录一份关于奶糖的想念",
    );
    expect(buildShareTitle({ mood: "LOW", petName: "豆包" })).toBe(
      "有点小低落，幸好有豆包陪着",
    );
    expect(
      buildShareTitle({
        content: "今天晒太阳睡了整个下午特别乖",
        mood: "HAPPY",
        petName: "豆包",
      }),
    ).toBe("豆包的时光卡｜今天晒太阳睡了整个下午特别乖");
    expect(buildShareTitle({ mood: "DAILY" })).toBe(
      "毛孩子的时光纪念卡 · 平凡日常",
    );
  });

  it("renders single-moment poster cards across photo counts and letter layout", async () => {
    const canvas = createMockCanvas("img-err");
    const longContent =
      "第一行写下毛孩子今天吃光了整碗冻干然后跑到阳台上打盹的故事非常治愈\n第二段继续记录下午在客厅追逗猫棒跑了十圈累得呼呼大睡的瞬间";

    const letterPath = await renderPosterCard(
      canvas,
      {
        content: longContent,
        createdAt: "2026-06-01T10:00:00.000Z",
        images: [],
        mood: "SAD",
        petName: "布丁",
      },
      { showFooter: false, style: "letter" },
    );
    expect(letterPath).toBe("wxfile://rendered.png");

    const oneImgPath = await renderPosterCard(
      canvas,
      {
        author: { name: "主人" },
        content: "晒太阳",
        createdAt: "2026-06-02T10:00:00.000Z",
        images: ["https://api.homepet.cn/api/storage/one.jpg"],
        milestoneText: "2岁",
        mood: "BIRTHDAY",
      },
      { style: "polaroid" },
    );
    expect(oneImgPath).toBe("wxfile://rendered.png");

    const twoImgPath = await renderPosterCard(canvas, {
      content: "",
      createdAt: "2026-06-03T10:00:00.000Z",
      images: [
        { url: "/assets/pets/cat.jpg" },
        { url: "https://api.homepet.cn/api/storage/two.jpg" },
      ],
      mood: "HAPPY",
      petBreed: "英短",
      petName: "米粒",
    });
    expect(twoImgPath).toBe("wxfile://rendered.png");

    const fourImgPath = await renderPosterCard(canvas, {
      content: "四宫格回忆",
      createdAt: "2026-06-04T10:00:00.000Z",
      images: [
        "https://api.homepet.cn/api/storage/a.jpg",
        "https://api.homepet.cn/api/storage/b.jpg",
        "https://api.homepet.cn/api/storage/c.jpg",
        "https://api.homepet.cn/api/storage/d.jpg",
      ],
      mood: "DAILY",
      petName: "米粒",
    });
    expect(fourImgPath).toBe("wxfile://rendered.png");
  });

  it("renders 5:4 share cards with image and text-only fallbacks", async () => {
    const canvas = createMockCanvas();

    const withImage = await renderShareCard54(canvas, {
      content: "开心的一天",
      createdAt: "2026-06-01T10:00:00.000Z",
      images: [{ url: "https://api.homepet.cn/api/storage/a.jpg" }],
      milestoneText: "100天",
      mood: "ANNIVERSARY",
      petName: "团团",
    });
    expect(withImage).toBe("wxfile://rendered.png");

    const brokenImage = await renderShareCard54(canvas, {
      content: "安静的想念",
      createdAt: "2026-06-01T10:00:00.000Z",
      images: ["https://api.homepet.cn/api/storage/broken.jpg"],
      mood: "SAD",
    });
    expect(brokenImage).toBe("wxfile://rendered.png");
  });

  it("renders multi-moment milestone cards and 5:4 covers across all styles", async () => {
    const canvas = createMockCanvas();

    await expect(renderMilestoneCard(canvas, [])).rejects.toThrow(
      "请至少选择 2 条时光记录",
    );

    const posts = [
      {
        content: "第一次带回家",
        createdAt: "2026-01-01T10:00:00.000Z",
        images: ["https://api.homepet.cn/api/storage/1.jpg"],
        milestoneText: "第1天",
        mood: "ANNIVERSARY",
        petName: "糯米",
      },
      {
        content: "学会握手了",
        createdAt: "2026-03-10T10:00:00.000Z",
        images: [{ url: "/assets/pets/dog.jpg" }],
        mood: "HAPPY",
      },
      {
        content: "一岁生日快乐",
        createdAt: "2026-06-15T10:00:00.000Z",
        images: ["https://api.homepet.cn/api/storage/3.jpg"],
        milestoneText: "1岁",
        mood: "BIRTHDAY",
      },
    ];

    const timeline = await renderMilestoneCard(canvas, posts.slice(0, 1), {
      showFooter: false,
      style: "film",
    });
    expect(timeline).toBe("wxfile://rendered.png");

    const filmTwo = await renderMilestoneCard(canvas, posts.slice(0, 2), {
      style: "film",
      title: "双图回忆",
    });
    expect(filmTwo).toBe("wxfile://rendered.png");

    const filmThree = await renderMilestoneCard(canvas, posts, {
      style: "film",
    });
    expect(filmThree).toBe("wxfile://rendered.png");

    const almanac = await renderMilestoneCard(canvas, posts, {
      style: "almanac",
    });
    expect(almanac).toBe("wxfile://rendered.png");

    const share54 = await renderMilestoneShare54(canvas, posts, {
      title: "年度成长",
    });
    expect(share54).toBe("wxfile://rendered.png");
  });
});
