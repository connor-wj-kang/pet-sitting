import { request } from "../../utils/api.js";
import { decoratePost, tapFeedback } from "../../utils/format.js";
import { buildShareTitle } from "../../utils/moment-card.js";

Page({
  data: {
    error: "",
    id: "",
    loading: true,
    post: null,
  },

  goGallery() {
    tapFeedback();
    wx.reLaunch({ url: "/pages/community/index?role=owner" });
  },

  async loadDetail() {
    this.setData({ error: "", loading: true });
    try {
      const raw = await request(
        `/v1/community/posts/${encodeURIComponent(this.data.id)}`,
      );
      this.setData({ loading: false, post: decoratePost(raw) });
    } catch (error) {
      this.setData({
        error: error.message || "这张时光卡暂时无法查看",
        loading: false,
      });
    }
  },

  onLoad(options) {
    const id = options && options.id ? decodeURIComponent(options.id) : "";
    if (!id) {
      this.setData({ error: "未找到这张时光纪念卡", loading: false });
      return;
    }
    this.setData({ id });
    this.loadDetail();
  },

  onShareAppMessage() {
    const post = this.data.post;
    if (post) {
      return {
        imageUrl: post.images && post.images[0] ? post.images[0].url : "",
        path: `/pages/moment/index?id=${encodeURIComponent(post.id)}`,
        title: buildShareTitle(post),
      };
    }
    return {
      path: "/pages/community/index?role=owner",
      title: "邻宠到家 · 毛孩子时光纪念卡",
    };
  },

  previewPhoto(event) {
    if (!this.data.post) {
      return;
    }
    wx.previewImage({
      current: event.currentTarget.dataset.src,
      urls: this.data.post.images.map((i) => i.url),
    });
  },

  async toggleHug() {
    if (!this.data.post) {
      return;
    }
    tapFeedback();
    try {
      const res = await request(
        `/v1/community/posts/${encodeURIComponent(this.data.post.id)}/hug`,
        { method: "POST" },
      );
      this.setData({
        "post.hugCount": res.hugCount,
        "post.huggedByMe": res.huggedByMe,
      });
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message || "操作失败" });
    }
  },
});
