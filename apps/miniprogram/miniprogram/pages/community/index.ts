import type { SelectablePost } from "../../utils/community-selection.js";
import type { PostInput } from "../../utils/format.js";
import type {
  CanvasLike,
  MilestoneStyle,
  MoodCode,
  MoodTheme,
  PosterStyle,
} from "../../utils/moment-card.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../utils/skyline.js";

import {
  createApiError,
  expectArray,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
  upload,
} from "../../utils/api.js";
import {
  applyPostSelectionOrder,
  buildCommunityFeedUrl,
  filterMilestoneSelectablePosts,
  resolveSelectedMilestoneMoments,
  toggleMilestoneSelection,
} from "../../utils/community-selection.js";
import { decoratePost, isPostInput, tapFeedback } from "../../utils/format.js";
import {
  buildShareTitle,
  getMoodTheme,
  MOOD_LIST,
  renderMilestoneCard,
  renderMilestoneShare54,
  renderPosterCard,
  renderShareCard54,
} from "../../utils/moment-card.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../utils/skyline.js";
import {
  chooseCompressedImages,
  getModalConfirmColor,
} from "../../utils/wx-compat.js";

type CommunityPageCustom = {
  appendDraftImages: (paths: string[]) => void;
  chooseImages: () => void;
  closeComposer: () => void;
  closeMilestoneSheet: () => void;
  closeShareSheet: () => void;
  feedRequestSeq?: number;
  generateMilestoneCards: (
    selected: SelectablePost[],
    title: string,
  ) => Promise<void>;
  generateShareCards: (post: SelectablePost) => Promise<void>;
  getCanvasNode: (selector: string) => Promise<CanvasLike | null>;
  getSelectedMoments: () => SelectablePost[];
  loadMore: () => Promise<void>;
  loadMyPets: () => Promise<void>;
  loadPosts: (reset?: boolean, showLoading?: boolean) => Promise<void>;
  mediaRefreshAt?: number;
  noop: () => void;
  onContentInput: (event: WechatMiniprogram.Input) => void;
  onLoadMore: () => void;
  onMilestoneInput: (event: WechatMiniprogram.Input) => void;
  onMilestoneTitleInput: (event: WechatMiniprogram.Input) => void;
  onMomentCardTap: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  onPostImageError: () => void;
  onRefresh: () => Promise<void>;
  openComposer: () => void;
  openMilestoneSheet: () => void;
  openShareSheet: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => void;
  pickDraftMood: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
  pickMilestoneTitle: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { title?: string }
    >,
  ) => void;
  previewMilestonePoster: () => void;
  previewPoster: () => void;
  previewPostImage: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { postIndex?: number | string; src?: string }
    >,
  ) => void;
  previewSelectedImage: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  publish: () => Promise<void>;
  refreshMilestoneCard: () => void;
  refreshPostMedia: () => void;
  removeImage: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => void;
  retry: () => void;
  saveMilestoneToAlbum: () => void;
  savePosterToAlbum: () => void;
  selectedMomentsById?: Record<string, SelectablePost>;
  selectMoodFilter: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
  selectVisibility: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  switchMilestoneStyle: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { style?: string }
    >,
  ) => void;
  switchPosterStyle: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { style?: string }
    >,
  ) => void;
  toggleDraftPet: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  toggleHug: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => Promise<void>;
  toggleMilestoneFooter: () => void;
  togglePosterFooter: () => void;
  toggleSelectMode: () => void;
};

type CommunityPageData = {
  activeMood: string;
  canPublish: boolean;
  content: string;
  draftMood: MoodCode;
  draftMoodTheme: MoodTheme;
  error: string;
  hasMore: boolean;
  images: DraftImage[];
  loading: boolean;
  loadingMore: boolean;
  milestoneCardTitle: string;
  milestoneShare54Path: string;
  milestoneStyle: MilestoneStyle;
  milestoneTempPath: string;
  milestoneText: string;
  milestoneTitlePresets: string[];
  moodList: MoodTheme[];
  myPets: OwnerPetItem[];
  nextCursor: string;
  posterStyle: PosterStyle;
  posterTempPath: string;
  posts: SelectablePost[];
  publishing: boolean;
  refreshing: boolean;
  renderingMilestone: boolean;
  renderingPoster: boolean;
  role: "owner" | "student";
  selectedPetId: string;
  selectedPostIds: string[];
  selectMode: boolean;
  share54TempPath: string;
  sharePost: null | SelectablePost;
  showComposer: boolean;
  showMilestoneFooter: boolean;
  showMilestoneSheet: boolean;
  showPosterFooter: boolean;
  showShareSheet: boolean;
  skyline: SkylineShellState;
  visibility: PostVisibility;
};

type DraftImage = {
  path: string;
  src: string;
  url: string;
};

type FeedResponse = {
  hasMore?: boolean;
  items?: PostInput[];
  nextCursor?: string;
};

type HugResponse = {
  hugCount: number;
  huggedByMe: boolean;
};

type OwnerPetItem = {
  breed?: string;
  id: string;
  image?: string;
  name?: string;
  species?: string;
};

type PostVisibility = "PRIVATE" | "PUBLIC";

const MILESTONE_TITLE_PRESETS = [
  "这一年的成长",
  "相伴纪念册",
  "生日回忆录",
  "乖乖康复记",
  "我们的暖心时光",
];

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isMilestoneStyle = (value: unknown): value is MilestoneStyle =>
  value === "almanac" || value === "film" || value === "timeline";

const isPosterStyle = (value: unknown): value is PosterStyle =>
  value === "letter" || value === "mood" || value === "polaroid";

const isPostVisibility = (value: unknown): value is PostVisibility =>
  value === "PRIVATE" || value === "PUBLIC";

const isOwnerPetItem = (value: unknown): value is OwnerPetItem =>
  isRecord(value) && typeof value.id === "string";

const parseOwnerPetList = (value: unknown): OwnerPetItem[] =>
  expectArray(value, "宠物列表格式不正确").map((item) => {
    if (!isOwnerPetItem(item)) {
      throw createApiError("宠物信息格式不正确");
    }

    return item;
  });

const isFeedResponse = (value: unknown): value is FeedResponse =>
  isRecord(value) &&
  (value.items === undefined ||
    (Array.isArray(value.items) && value.items.every(isPostInput)));

const parseFeedResponse = (value: unknown): FeedResponse => {
  if (!isFeedResponse(value)) {
    throw createApiError("动态列表格式不正确");
  }

  return value;
};

const parseCreatedPost = (value: unknown): { moderationStatus?: string } => {
  if (!isRecord(value)) {
    throw createApiError("发布结果格式不正确");
  }

  return typeof value.moderationStatus === "string"
    ? { moderationStatus: value.moderationStatus }
    : {};
};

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

Page<CommunityPageData, CommunityPageCustom>({
  appendDraftImages(paths) {
    const images = this.data.images.concat(
      paths.filter(Boolean).map((path) => ({ path, src: path, url: "" })),
    );
    this.setData({
      canPublish: Boolean(this.data.content.trim() || images.length),
      images,
    });
  },

  chooseImages() {
    const remaining = 9 - this.data.images.length;

    if (remaining <= 0) {
      void wx.showToast({ icon: "none", title: "每次最多选 9 张照片哦" });
      return;
    }

    chooseCompressedImages({
      count: remaining,
      onSelect: (paths) => {
        this.appendDraftImages(paths);
      },
      sourceType: ["album", "camera"],
    });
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
    refreshing: false,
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
    skyline: createSkylineShellDefaults(),
    visibility: "PUBLIC",
  },

  async generateMilestoneCards(selected, title) {
    if (selected.length < 2) {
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
      void wx.showToast({ icon: "none", title: "生成里程卡失败，请重试" });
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
      void wx.showToast({ icon: "none", title: "生成卡片预览失败，请重试" });
    } finally {
      this.setData({ renderingPoster: false });
    }
  },

  getCanvasNode(selector) {
    return new Promise((resolve) => {
      this.createSelectorQuery()
        .select(selector)
        .fields({ node: true, size: true })
        .exec((res: Array<null | { node?: CanvasLike }> | undefined) => {
          resolve(res?.[0]?.node ?? null);
        });
    });
  },

  getSelectedMoments() {
    return resolveSelectedMilestoneMoments(
      this.data.posts,
      this.data.selectedPostIds,
      this.selectedMomentsById ?? {},
    );
  },

  async loadMore() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) {
      return;
    }

    this.setData({ loadingMore: true });

    try {
      await this.loadPosts(false, false);
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  async loadMyPets() {
    try {
      const pets = await requestData("/v1/owner/pets", parseOwnerPetList);
      this.setData({ myPets: pets });
    } catch {
      return;
    }
  },

  async loadPosts(reset = false, showLoading = true) {
    const mineOnly = this.data.selectMode;
    const requestSeq = (this.feedRequestSeq ?? 0) + 1;
    this.feedRequestSeq = requestSeq;

    if (reset && showLoading) {
      this.setData({ error: "", loading: true });
    }

    try {
      const url = buildCommunityFeedUrl({
        activeMood: this.data.activeMood,
        cursor: reset ? "" : this.data.nextCursor,
        limit: 10,
        mineOnly,
      });
      const feed = await requestData(url, parseFeedResponse);

      if (this.feedRequestSeq !== requestSeq) {
        return;
      }

      const decorated = (feed.items || []).map(decoratePost);
      const visible = filterMilestoneSelectablePosts(decorated, mineOnly);
      const items = applyPostSelectionOrder(visible, this.data.selectedPostIds);

      if (this.selectedMomentsById) {
        const refreshed = { ...this.selectedMomentsById };

        for (const item of items) {
          if (item.id && item.selectOrder > 0 && item.mine) {
            refreshed[item.id] = item;
          }
        }

        this.selectedMomentsById = refreshed;
      }

      this.setData({
        error: "",
        hasMore: Boolean(feed.hasMore),
        loading: false,
        nextCursor: feed.nextCursor || "",
        posts: reset ? items : this.data.posts.concat(items),
      });
    } catch (error) {
      if (this.feedRequestSeq !== requestSeq) {
        return;
      }

      this.setData({ error: getErrorMessage(error), loading: false });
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
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    const role = options.role === "student" ? "student" : "owner";
    this.setData({ role });
    void this.loadPosts(true);
    void this.loadMyPets();
  },

  onLoadMore() {
    void this.loadMore();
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

    const id = event.currentTarget.dataset.id;

    if (!id) {
      return;
    }

    const target = this.data.posts.find((p) => p.id === id);

    if (!target) {
      return;
    }

    const result = toggleMilestoneSelection({
      post: target,
      selectedMomentsById: this.selectedMomentsById ?? {},
      selectedPostIds: this.data.selectedPostIds,
    });

    if (result.status === "not_mine") {
      return;
    }

    tapFeedback();

    if (result.status === "limit_reached") {
      void wx.showToast({
        icon: "none",
        title: "一张里程卡最多收录 6 条时光哦",
      });
      return;
    }

    this.selectedMomentsById = result.selectedMomentsById;
    const posts = applyPostSelectionOrder(
      this.data.posts,
      result.selectedPostIds,
    );
    this.setData({ posts, selectedPostIds: result.selectedPostIds });
  },

  onPostImageError() {
    this.refreshPostMedia();
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadPosts(true, false);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShareAppMessage() {
    const firstId = this.data.selectedPostIds[0];

    if (
      this.data.showMilestoneSheet &&
      firstId &&
      this.data.selectedPostIds.length >= 2
    ) {
      return {
        imageUrl:
          this.data.milestoneShare54Path || this.data.milestoneTempPath || "",
        path: `/pages/moment/index?id=${encodeURIComponent(firstId)}`,
        title: `${this.data.milestoneCardTitle || "毛孩子的成长里程"} · 收录 ${this.data.selectedPostIds.length} 个珍贵瞬间`,
      };
    }

    const post = this.data.sharePost;

    if (post && post.id) {
      return {
        imageUrl: this.data.share54TempPath || this.data.posterTempPath || "",
        path: `/pages/moment/index?id=${encodeURIComponent(post.id)}`,
        title: buildShareTitle(post),
      };
    }

    return {
      path: "/pages/community/index?role=owner",
      title: "喂宠到家 · 毛孩子时光册",
    };
  },

  onShow() {
    if (!this.data.loading) {
      void this.loadPosts(true, false);
      void this.loadMyPets();
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openComposer() {
    tapFeedback();
    const defaultPetId =
      this.data.selectedPetId || this.data.myPets[0]?.id || "";
    this.setData({ selectedPetId: defaultPetId, showComposer: true });
  },

  openMilestoneSheet() {
    const selected = this.getSelectedMoments();

    if (selected.length < 2) {
      void wx.showToast({ icon: "none", title: "请至少选择 2 条时光记录" });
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
    void this.generateMilestoneCards(selected, defaultTitle);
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
    void this.generateShareCards(post);
  },

  pickDraftMood(event) {
    tapFeedback();
    const theme = getMoodTheme(event.currentTarget.dataset.code);
    this.setData({
      draftMood: theme.code,
      draftMoodTheme: theme,
      milestoneText:
        theme.code === "BIRTHDAY" || theme.code === "ANNIVERSARY"
          ? this.data.milestoneText
          : "",
    });
  },

  pickMilestoneTitle(event) {
    tapFeedback();
    const title = event.currentTarget.dataset.title || "";
    this.setData({ milestoneCardTitle: title, milestoneTempPath: "" });
    void this.generateMilestoneCards(this.getSelectedMoments(), title);
  },

  previewMilestonePoster() {
    if (!this.data.milestoneTempPath) {
      return;
    }

    void wx.previewImage({
      current: this.data.milestoneTempPath,
      urls: [this.data.milestoneTempPath],
    });
  },

  previewPoster() {
    if (!this.data.posterTempPath) {
      return;
    }

    void wx.previewImage({
      current: this.data.posterTempPath,
      urls: [this.data.posterTempPath],
    });
  },

  previewPostImage(event) {
    if (this.data.selectMode) {
      return;
    }

    const post = this.data.posts[Number(event.currentTarget.dataset.postIndex)];

    if (!post) {
      return;
    }

    wx.previewImage({
      current: event.currentTarget.dataset.src || "",
      fail: () => this.refreshPostMedia(),
      urls: post.images.map((item) => item.url),
    });
  },

  previewSelectedImage(event) {
    void wx.previewImage({
      current: event.currentTarget.dataset.src || "",
      urls: this.data.images.map((item) => item.src),
    });
  },

  async publish() {
    if (this.data.publishing) {
      return;
    }

    const content = this.data.content.trim();

    if (!content && !this.data.images.length) {
      void wx.showToast({ icon: "none", title: "写点文字或选一张照片吧" });
      return;
    }

    this.setData({ publishing: true });

    try {
      const images = this.data.images.slice();

      const uploadScene = this.data.visibility === "PRIVATE" ? 4 : 3;

      for (const [index, current] of images.entries()) {
        if (!current.url) {
          const result = await upload(current.path, uploadScene);
          images[index] = {
            ...current,
            src: mediaUrl(result.url),
            url: result.path,
          };
          this.setData({ images });
        }
      }

      const pet = this.data.myPets.find(
        (p) => p.id === this.data.selectedPetId,
      );
      const created = await requestData(
        "/v1/community/posts",
        parseCreatedPost,
        {
          data: {
            content,
            images: images.map((item) => item.url).filter(Boolean),
            milestoneText: this.data.milestoneText.trim(),
            mood: this.data.draftMood,
            petBreed: pet ? pet.breed || pet.species || "" : "",
            petId: pet ? pet.id : "",
            petName: pet ? pet.name || "" : "",
            visibility: this.data.visibility,
          },
          method: "POST",
        },
      );
      tapFeedback();
      this.setData({
        canPublish: false,
        content: "",
        images: [],
        milestoneText: "",
        showComposer: false,
      });
      void wx.showToast({
        icon: "success",
        title:
          this.data.visibility === "PRIVATE"
            ? "已珍藏到时光册"
            : created.moderationStatus === "PENDING" ||
                created.moderationStatus === "MACHINE_REVIEWING"
              ? "已提交，审核通过后公开"
              : "时光卡已记下",
      });
      await this.loadPosts(true, false);
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "发布失败"),
      });
    } finally {
      this.setData({ publishing: false });
    }
  },

  refreshMilestoneCard() {
    tapFeedback();
    this.setData({ milestoneTempPath: "" });
    void this.generateMilestoneCards(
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
    void this.loadPosts(true, false);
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
    void this.loadPosts(true);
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
            confirmColor: getModalConfirmColor("warm"),
            confirmText: "去开启",
            content:
              "请在设置中开启「保存到相册」权限，即可保存这张成长里程卡发朋友圈。",
            success: (r) => {
              if (r.confirm) {
                void wx.openSetting();
              }
            },
            title: "需要相册权限",
          });
          return;
        }

        void wx.showToast({ icon: "none", title: "保存已取消" });
      },
      filePath,
      success: () => {
        void wx.showToast({ icon: "success", title: "成长里程卡已保存到相册" });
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
            confirmColor: getModalConfirmColor("warm"),
            confirmText: "去开启",
            content:
              "请在设置中开启「保存到相册」权限，即可保存这张时光纪念卡发朋友圈。",
            success: (r) => {
              if (r.confirm) {
                void wx.openSetting();
              }
            },
            title: "需要相册权限",
          });
          return;
        }

        void wx.showToast({ icon: "none", title: "保存已取消" });
      },
      filePath,
      success: () => {
        void wx.showToast({ icon: "success", title: "纪念卡已保存到相册" });
      },
    });
  },

  selectMoodFilter(event) {
    tapFeedback();
    const code = event.currentTarget.dataset.code || "ALL";

    if (code === this.data.activeMood) {
      return;
    }

    this.setData({ activeMood: code });
    void this.loadPosts(true);
  },

  selectVisibility(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;

    if (isPostVisibility(value)) {
      this.setData({ visibility: value });
    }
  },

  switchMilestoneStyle(event) {
    tapFeedback();
    const style = event.currentTarget.dataset.style;

    if (!isMilestoneStyle(style) || style === this.data.milestoneStyle) {
      return;
    }

    this.setData({ milestoneStyle: style, milestoneTempPath: "" });
    void this.generateMilestoneCards(
      this.getSelectedMoments(),
      this.data.milestoneCardTitle,
    );
  },

  switchPosterStyle(event) {
    tapFeedback();
    const style = event.currentTarget.dataset.style;

    if (
      !isPosterStyle(style) ||
      style === this.data.posterStyle ||
      !this.data.sharePost
    ) {
      return;
    }

    this.setData({ posterStyle: style, posterTempPath: "" });
    void this.generateShareCards(this.data.sharePost);
  },

  toggleDraftPet(event) {
    tapFeedback();
    const id = event.currentTarget.dataset.id || "";
    this.setData({ selectedPetId: this.data.selectedPetId === id ? "" : id });
  },

  async toggleHug(event) {
    tapFeedback();
    const idx = Number(event.currentTarget.dataset.index);
    const target = this.data.posts[idx];

    if (!target || !target.id) {
      return;
    }

    try {
      const res = await requestData(
        `/v1/community/posts/${target.id}/hug`,
        parseHugResponse,
        {
          method: "POST",
        },
      );
      const key = `posts[${idx}]`;
      this.setData({
        [`${key}.hugCount`]: res.hugCount,
        [`${key}.huggedByMe`]: res.huggedByMe,
      });
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "操作失败"),
      });
    }
  },

  toggleMilestoneFooter() {
    tapFeedback();
    this.setData({
      milestoneTempPath: "",
      showMilestoneFooter: !this.data.showMilestoneFooter,
    });
    void this.generateMilestoneCards(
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
    void this.generateShareCards(this.data.sharePost);
  },

  toggleSelectMode() {
    tapFeedback();
    const nextMode = !this.data.selectMode;
    this.selectedMomentsById = {};
    this.setData({
      error: "",
      hasMore: false,
      loading: true,
      loadingMore: false,
      nextCursor: "",
      posts: [],
      selectedPostIds: [],
      selectMode: nextMode,
    });
    void this.loadPosts(true, true);
  },
});
