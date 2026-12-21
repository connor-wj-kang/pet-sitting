import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";
import type { DecoratedPost } from "../../utils/format.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  requestData,
} from "../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import {
  decoratePost,
  parsePostInput,
  tapFeedback,
} from "../../utils/format.js";
import { buildShareTitle } from "../../utils/moment-card.js";

type HugResponse = {
  hugCount: number;
  huggedByMe: boolean;
};

type MomentPageCustom = {
  goGallery: () => void;
  loadDetail: () => Promise<void>;
  previewPhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  toggleHug: () => Promise<void>;
};

type MomentPageData = {
  error: string;
  id: string;
  loading: boolean;
  post: DecoratedPost | null;
  skyline: SkylineShellState;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const parseHugResponse = (value: unknown): HugResponse => {
  if (
    !isRecord(value) ||
    typeof value.hugCount !== "number" ||
    typeof value.huggedByMe !== "boolean"
  ) {
    throw createApiError("点赞结果格式不正确");
  }

  return {
    hugCount: value.hugCount,
    huggedByMe: value.huggedByMe,
  };
};

Page<MomentPageData, MomentPageCustom>({
  data: {
    error: "",
    id: "",
    loading: true,
    post: null,
    skyline: createSkylineShellDefaults(),
  },

  goGallery() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/community/index?role=owner" });
  },

  async loadDetail() {
    this.setData({ error: "", loading: true });

    try {
      const raw = await requestData(
        `/v1/community/posts/${encodeURIComponent(this.data.id)}`,
        parsePostInput,
      );
      this.setData({ loading: false, post: decoratePost(raw) });
    } catch (error) {
      this.setData({
        error: getErrorMessage(error, "这张时光卡暂时无法查看"),
        loading: false,
      });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    const id = options.id ? decodeURIComponent(options.id) : "";

    if (!id) {
      this.setData({ error: "未找到这张时光纪念卡", loading: false });
      return;
    }

    this.setData({ id });
    void this.loadDetail();
  },

  onShareAppMessage() {
    const post = this.data.post;

    if (post) {
      return {
        imageUrl: post.images[0]?.url || "",
        path: `/pages/moment/index?id=${encodeURIComponent(post.id || this.data.id)}`,
        title: buildShareTitle(post),
      };
    }

    return {
      path: "/pages/community/index?role=owner",
      title: "喂宠到家 · 毛孩子时光纪念卡",
    };
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  previewPhoto(event) {
    const post = this.data.post;

    if (!post) {
      return;
    }

    void wx.previewImage({
      current: event.currentTarget.dataset.src || "",
      urls: post.images.map((i) => i.url),
    });
  },

  async toggleHug() {
    const post = this.data.post;

    if (!post) {
      return;
    }

    tapFeedback();

    try {
      const res = await requestData(
        `/v1/community/posts/${encodeURIComponent(post.id || this.data.id)}/hug`,
        parseHugResponse,
        { method: "POST" },
      );
      this.setData({
        "post.hugCount": res.hugCount,
        "post.huggedByMe": res.huggedByMe,
      });
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "操作失败"),
      });
    }
  },
});
