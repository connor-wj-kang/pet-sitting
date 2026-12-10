import { mediaUrl, request, upload } from "../../utils/api.js";
import { decoratePost, tapFeedback } from "../../utils/format.js";
import {
  buildShareTitle,
  getMoodTheme,
  MOOD_LIST,
  renderMilestoneCard,
  renderMilestoneShare54,
  renderPosterCard,
  renderShareCard54,
} from "../../utils/moment-card.js";

const MILESTONE_TITLE_PRESETS = [
  "这一年的成长",
  "相伴纪念册",
  "生日回忆录",
  "乖乖康复记",
  "我们的暖心时光",
];

Page({
  chooseImages() {
    const remaining = 9 - this.data.images.length;
    if (remaining <= 0) {
      wx.showToast({ icon: "none", title: "每次最多选 9 张照片哦" });
      return;
    }
    const options = {
      count: remaining,
      mediaType: ["image"],
      sizeType: ["compressed"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const paths = result.tempFiles
          ? result.tempFiles.map((file) => file.tempFilePath)
          : result.tempFilePaths || [];
        const images = this.data.images.concat(
          paths.filter(Boolean).map((path) => ({ path, src: path, url: "" })),
        );
        this.setData({
          canPublish: Boolean(this.data.content.trim() || images.length),
          images,
        });
      },
    };
    if (wx.chooseMedia) {
      wx.chooseMedia(options);
    } else {
      wx.chooseImage(options);
    }
  },

  closeComposer() {
    this.setData({ showComposer: false });
  },

  closeMilestoneSheet() {
    this.setData({ showMilestoneSheet: false });
  },

  closeShareSheet() {
    this.setData({ showShareSheet: false });
  },

  data: {
    activeMood: "ALL",
    canPublish: false,
    content: "",
    draftMood: "HAPPY",
    draftMoodTheme: getMoodTheme("HAPPY"),
    error: "",
    hasMore: false,
    images: [],
    loading: true,
    loadingMore: false,
    milestoneCardTitle: "",
    milestoneShare54Path: "",
    milestoneStyle: "timeline",
    milestoneTempPath: "",
    milestoneText: "",
    milestoneTitlePresets: MILESTONE_TITLE_PRESETS,
    moodList: MOOD_LIST,
    myPets: [],
    nextCursor: "",
    posterStyle: "mood",
    posterTempPath: "",
    posts: [],
    publishing: false,
    renderingMilestone: false,
    renderingPoster: false,
    role: "owner",
    selectedPetId: "",
    selectedPostIds: [],
    selectMode: false,
    share54TempPath: "",
    sharePost: null,
    showComposer: false,
    showMilestoneFooter: true,
    showMilestoneSheet: false,
    showPosterFooter: true,
    showShareSheet: false,
    visibility: "PUBLIC",
  },

  async generateMilestoneCards(selected, title) {
    if (!selected || selected.length < 2) {
      return;
    }
    this.setData({ renderingMilestone: true });
    try {
      const [milestoneCanvas, shareCanvas] = await Promise.all([
        this.getCanvasNode("#milestoneCanvas"),
        this.getCanvasNode("#share54Canvas"),
      ]);
      if (milestoneCanvas) {
        const path = await renderMilestoneCard(milestoneCanvas, selected, {
          showFooter: this.data.showMilestoneFooter,
          style: this.data.milestoneStyle,
          title,
        });
        this.setData({ milestoneTempPath: path });
      }
      if (shareCanvas) {
        const sharePath = await renderMilestoneShare54(shareCanvas, selected, {
          title,
        });
        this.setData({ milestoneShare54Path: sharePath });
      }
    } catch {
      wx.showToast({ icon: "none", title: "生成里程卡失败，请重试" });
    } finally {
      this.setData({ renderingMilestone: false });
    }
  },

  async generateShareCards(post) {
    this.setData({ renderingPoster: true });
    try {
      const [posterCanvas, shareCanvas] = await Promise.all([
        this.getCanvasNode("#posterCanvas"),
        this.getCanvasNode("#share54Canvas"),
      ]);
      if (posterCanvas) {
        const posterPath = await renderPosterCard(posterCanvas, post, {
          showFooter: this.data.showPosterFooter,
          style: this.data.posterStyle,
        });
        this.setData({ posterTempPath: posterPath });
      }
      if (shareCanvas) {
        const sharePath = await renderShareCard54(shareCanvas, post);
        this.setData({ share54TempPath: sharePath });
      }
    } catch {
      wx.showToast({ icon: "none", title: "生成卡片预览失败，请重试" });
    } finally {
      this.setData({ renderingPoster: false });
    }
  },

  getCanvasNode(selector) {
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select(selector)
        .fields({ node: true, size: true })
        .exec((res) => {
          resolve(res && res[0] ? res[0].node : null);
        });
    });
  },

  getSelectedMoments() {
    const byId = {};
    for (const p of this.data.posts) {
      byId[p.id] = p;
    }
    return this.data.selectedPostIds.map((id) => byId[id]).filter(Boolean);
  },

  async loadMore() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) {
      return;
    }
    this.setData({ loadingMore: true });
    await this.loadPosts(false, false);
    this.setData({ loadingMore: false });
  },

  async loadMyPets() {
    try {
      const pets = await request("/v1/owner/pets");
      this.setData({ myPets: pets || [] });
    } catch {
      return;
    }
  },

  async loadPosts(reset = false, showLoading = true) {
    if (reset && showLoading) {
      this.setData({ error: "", loading: true });
    }
    try {
      const cursor = reset ? "" : this.data.nextCursor;
      const parts = ["limit=10"];
      if (cursor) {
        parts.push(`cursor=${encodeURIComponent(cursor)}`);
      }
      if (this.data.activeMood && this.data.activeMood !== "ALL") {
        parts.push(`mood=${encodeURIComponent(this.data.activeMood)}`);
      }
      const feed = await request(`/v1/community/posts?${parts.join("&")}`);
      const selectedIds = this.data.selectedPostIds || [];
      const decorateWithSelection = (raw) => {
        const d = decoratePost(raw);
        const idx = selectedIds.indexOf(d.id);
        return { ...d, selectOrder: idx >= 0 ? idx + 1 : 0 };
      };
      const items = (feed.items || []).map(decorateWithSelection);
      this.setData({
        error: "",
        hasMore: Boolean(feed.hasMore),
        loading: false,
        nextCursor: feed.nextCursor || "",
        posts: reset ? items : this.data.posts.concat(items),
      });
    } catch (error) {
      this.setData({ error: error.message, loading: false });
    }
  },

  noop() {},

  onContentInput(event) {
    const content = event.detail.value;
    this.setData({
      canPublish: Boolean(content.trim() || this.data.images.length),
      content,
    });
  },

  onLoad(options) {
    const role = options && options.role === "student" ? "student" : "owner";
    this.setData({ role });
    this.loadPosts(true);
    this.loadMyPets();
  },

  onMilestoneInput(event) {
    this.setData({ milestoneText: event.detail.value });
  },

  onMilestoneTitleInput(event) {
    this.setData({ milestoneCardTitle: event.detail.value });
  },

  onMomentCardTap(event) {
    if (!this.data.selectMode) {
      return;
    }
    tapFeedback();
    const id = event.currentTarget.dataset.id;
    const ids = this.data.selectedPostIds.slice();
    const pos = ids.indexOf(id);
    if (pos >= 0) {
      ids.splice(pos, 1);
    } else {
      if (ids.length >= 6) {
        wx.showToast({ icon: "none", title: "一张里程卡最多收录 6 条时光哦" });
        return;
      }
      ids.push(id);
    }
    const posts = this.data.posts.map((p) => {
      const idx = ids.indexOf(p.id);
      return { ...p, selectOrder: idx >= 0 ? idx + 1 : 0 };
    });
    this.setData({ posts, selectedPostIds: ids });
  },

  onPostImageError() {
    this.refreshPostMedia();
  },

  onPullDownRefresh() {
    this.loadPosts(true, false).finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    this.loadMore();
  },

  onShareAppMessage() {
    if (this.data.showMilestoneSheet && this.data.selectedPostIds.length >= 2) {
      const firstId = this.data.selectedPostIds[0];
      return {
        imageUrl:
          this.data.milestoneShare54Path || this.data.milestoneTempPath || "",
        path: `/pages/moment/index?id=${encodeURIComponent(firstId)}`,
        title: `${this.data.milestoneCardTitle || "毛孩子的成长里程"} · 收录 ${this.data.selectedPostIds.length} 个珍贵瞬间`,
      };
    }
    const post = this.data.sharePost;
    if (post) {
      return {
        imageUrl: this.data.share54TempPath || this.data.posterTempPath || "",
        path: `/pages/moment/index?id=${encodeURIComponent(post.id)}`,
        title: buildShareTitle(post),
      };
    }
    return {
      path: "/pages/community/index?role=owner",
      title: "邻宠到家 · 毛孩子时光册",
    };
  },

  onShow() {
    if (!this.data.loading) {
      this.loadPosts(true, false);
      this.loadMyPets();
    }
  },

  openComposer() {
    tapFeedback();
    const defaultPetId =
      this.data.selectedPetId ||
      (this.data.myPets[0] ? this.data.myPets[0].id : "");
    this.setData({ selectedPetId: defaultPetId, showComposer: true });
  },

  openMilestoneSheet() {
    const selected = this.getSelectedMoments();
    if (selected.length < 2) {
      wx.showToast({ icon: "none", title: "请至少选择 2 条时光记录" });
      return;
    }
    tapFeedback();
    const firstPet = selected.find((p) => p.petName);
    const defaultTitle =
      this.data.milestoneCardTitle ||
      (firstPet ? `${firstPet.petName} 的时光里程` : "毛孩子的成长里程");
    this.setData({
      milestoneCardTitle: defaultTitle,
      milestoneShare54Path: "",
      milestoneTempPath: "",
      showMilestoneSheet: true,
    });
    this.generateMilestoneCards(selected, defaultTitle);
  },

  openShareSheet(event) {
    tapFeedback();
    const idx = Number(event.currentTarget.dataset.index);
    const post = this.data.posts[idx];
    if (!post) {
      return;
    }
    this.setData({
      posterTempPath: "",
      share54TempPath: "",
      sharePost: post,
      showShareSheet: true,
    });
    this.generateShareCards(post);
  },

  pickDraftMood(event) {
    tapFeedback();
    const code = event.currentTarget.dataset.code;
    this.setData({
      draftMood: code,
      draftMoodTheme: getMoodTheme(code),
      milestoneText:
        code === "BIRTHDAY" || code === "ANNIVERSARY"
          ? this.data.milestoneText
          : "",
    });
  },

  pickMilestoneTitle(event) {
    tapFeedback();
    const title = event.currentTarget.dataset.title;
    this.setData({ milestoneCardTitle: title, milestoneTempPath: "" });
    this.generateMilestoneCards(this.getSelectedMoments(), title);
  },

  previewMilestonePoster() {
    if (!this.data.milestoneTempPath) {
      return;
    }
    wx.previewImage({
      current: this.data.milestoneTempPath,
      urls: [this.data.milestoneTempPath],
    });
  },

  previewPoster() {
    if (!this.data.posterTempPath) {
      return;
    }
    wx.previewImage({
      current: this.data.posterTempPath,
      urls: [this.data.posterTempPath],
    });
  },

  previewPostImage(event) {
    const post = this.data.posts[Number(event.currentTarget.dataset.postIndex)];
    if (!post) {
      return;
    }
    wx.previewImage({
      current: event.currentTarget.dataset.src,
      fail: () => this.refreshPostMedia(),
      urls: post.images.map((item) => item.url),
    });
  },

  previewSelectedImage(event) {
    wx.previewImage({
      current: event.currentTarget.dataset.src,
      urls: this.data.images.map((item) => item.src),
    });
  },

  async publish() {
    if (this.data.publishing) {
      return;
    }
    const content = this.data.content.trim();
    if (!content && !this.data.images.length) {
      wx.showToast({ icon: "none", title: "写点文字或选一张照片吧" });
      return;
    }
    this.setData({ publishing: true });
    try {
      const images = this.data.images.slice();
      for (let index = 0; index < images.length; index += 1) {
        if (!images[index].url) {
          const result = await upload(images[index].path);
          images[index] = {
            ...images[index],
            src: mediaUrl(result.url),
            url: result.path,
          };
          this.setData({ images });
        }
      }
      const pet = this.data.myPets.find(
        (p) => p.id === this.data.selectedPetId,
      );
      const created = await request("/v1/community/posts", {
        data: {
          content,
          images: images.map((item) => item.url).filter(Boolean),
          milestoneText: this.data.milestoneText.trim(),
          mood: this.data.draftMood,
          petBreed: pet ? pet.breed || pet.species : "",
          petId: pet ? pet.id : "",
          petName: pet ? pet.name : "",
          visibility: this.data.visibility,
        },
        method: "POST",
      });
      tapFeedback();
      this.setData({
        canPublish: false,
        content: "",
        images: [],
        milestoneText: "",
        showComposer: false,
      });
      wx.showToast({
        icon: "success",
        title:
          this.data.visibility === "PRIVATE"
            ? "已珍藏到时光册"
            : created && created.moderationStatus === "PENDING"
              ? "已记下，等待审核公开"
              : "时光卡已记下",
      });
      await this.loadPosts(true, false);
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message || "发布失败" });
    } finally {
      this.setData({ publishing: false });
    }
  },

  refreshMilestoneCard() {
    tapFeedback();
    this.setData({ milestoneTempPath: "" });
    this.generateMilestoneCards(
      this.getSelectedMoments(),
      this.data.milestoneCardTitle,
    );
  },

  refreshPostMedia() {
    const now = Date.now();
    if (this.mediaRefreshAt && now - this.mediaRefreshAt < 60000) {
      return;
    }
    this.mediaRefreshAt = now;
    this.loadPosts(true, false);
  },

  removeImage(event) {
    const index = Number(event.currentTarget.dataset.index);
    const images = this.data.images.slice();
    images.splice(index, 1);
    this.setData({
      canPublish: Boolean(this.data.content.trim() || images.length),
      images,
    });
  },

  retry() {
    this.loadPosts(true);
  },

  saveMilestoneToAlbum() {
    const filePath = this.data.milestoneTempPath;
    if (!filePath) {
      return;
    }
    tapFeedback();
    wx.saveImageToPhotosAlbum({
      fail: (err) => {
        if ((err.errMsg || "").includes("auth deny")) {
          wx.showModal({
            confirmColor: "#DF7A4B",
            confirmText: "去开启",
            content:
              "请在设置中开启「保存到相册」权限，即可保存这张成长里程卡发朋友圈。",
            success: (r) => {
              if (r.confirm) {
                wx.openSetting();
              }
            },
            title: "需要相册权限",
          });
          return;
        }
        wx.showToast({ icon: "none", title: "保存已取消" });
      },
      filePath,
      success: () => {
        wx.showToast({ icon: "success", title: "成长里程卡已保存到相册" });
      },
    });
  },

  savePosterToAlbum() {
    const filePath = this.data.posterTempPath;
    if (!filePath) {
      return;
    }
    tapFeedback();
    wx.saveImageToPhotosAlbum({
      fail: (err) => {
        if ((err.errMsg || "").includes("auth deny")) {
          wx.showModal({
            confirmColor: "#DF7A4B",
            confirmText: "去开启",
            content:
              "请在设置中开启「保存到相册」权限，即可保存这张时光纪念卡发朋友圈。",
            success: (r) => {
              if (r.confirm) {
                wx.openSetting();
              }
            },
            title: "需要相册权限",
          });
          return;
        }
        wx.showToast({ icon: "none", title: "保存已取消" });
      },
      filePath,
      success: () => {
        wx.showToast({ icon: "success", title: "纪念卡已保存到相册" });
      },
    });
  },

  selectMoodFilter(event) {
    tapFeedback();
    const code = event.currentTarget.dataset.code;
    if (code === this.data.activeMood) {
      return;
    }
    this.setData({ activeMood: code });
    this.loadPosts(true);
  },

  selectVisibility(event) {
    tapFeedback();
    this.setData({ visibility: event.currentTarget.dataset.value });
  },

  switchMilestoneStyle(event) {
    tapFeedback();
    const style = event.currentTarget.dataset.style;
    if (style === this.data.milestoneStyle) {
      return;
    }
    this.setData({ milestoneStyle: style, milestoneTempPath: "" });
    this.generateMilestoneCards(
      this.getSelectedMoments(),
      this.data.milestoneCardTitle,
    );
  },

  switchPosterStyle(event) {
    tapFeedback();
    const style = event.currentTarget.dataset.style;
    if (style === this.data.posterStyle || !this.data.sharePost) {
      return;
    }
    this.setData({ posterStyle: style, posterTempPath: "" });
    this.generateShareCards(this.data.sharePost);
  },

  toggleDraftPet(event) {
    tapFeedback();
    const id = event.currentTarget.dataset.id;
    this.setData({ selectedPetId: this.data.selectedPetId === id ? "" : id });
  },

  async toggleHug(event) {
    tapFeedback();
    const idx = Number(event.currentTarget.dataset.index);
    const target = this.data.posts[idx];
    if (!target) {
      return;
    }
    try {
      const res = await request(`/v1/community/posts/${target.id}/hug`, {
        method: "POST",
      });
      const key = `posts[${idx}]`;
      this.setData({
        [`${key}.hugCount`]: res.hugCount,
        [`${key}.huggedByMe`]: res.huggedByMe,
      });
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message || "操作失败" });
    }
  },

  toggleMilestoneFooter() {
    tapFeedback();
    this.setData({
      milestoneTempPath: "",
      showMilestoneFooter: !this.data.showMilestoneFooter,
    });
    this.generateMilestoneCards(
      this.getSelectedMoments(),
      this.data.milestoneCardTitle,
    );
  },

  togglePosterFooter() {
    tapFeedback();
    if (!this.data.sharePost) {
      return;
    }
    this.setData({
      posterTempPath: "",
      showPosterFooter: !this.data.showPosterFooter,
    });
    this.generateShareCards(this.data.sharePost);
  },

  toggleSelectMode() {
    tapFeedback();
    const nextMode = !this.data.selectMode;
    const posts = this.data.posts.map((p) => ({ ...p, selectOrder: 0 }));
    this.setData({
      posts,
      selectedPostIds: [],
      selectMode: nextMode,
    });
  },
});
