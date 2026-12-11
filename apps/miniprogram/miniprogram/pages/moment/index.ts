import type { DecoratedPost, PostInput } from "../../utils/format.js";

import { getErrorMessage, request } from "../../utils/api.js";
import { decoratePost, tapFeedback } from "../../utils/format.js";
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
};

Page<MomentPageData, MomentPageCustom>({
  data: {
    error: "",
    id: "",
    loading: true,
    post: null,
  },

  goGallery() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/community/index?role=owner" });
  },

  async loadDetail() {
    this.setData({ error: "", loading: true });

    try {
      const raw = await request<PostInput>(
        `/v1/community/posts/${encodeURIComponent(this.data.id)}`,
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
      title: "邻宠到家 · 毛孩子时光纪念卡",
    };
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
      const res = await request<HugResponse>(
        `/v1/community/posts/${encodeURIComponent(post.id || this.data.id)}/hug`,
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
