import { mediaUrl, request } from "../../../utils/api.js";
import { money, tapFeedback } from "../../../utils/format.js";

const FEEDING_SERVICES = ["喂食", "换水", "清理猫砂", "清理生活区", "拍照反馈"];
const WALKING_SERVICES = ["牵绳遛狗", "饮水补给", "排便清理", "拍照反馈"];
const WALK_DURATIONS = [
  { label: "30 分钟", value: 30 },
  { label: "45 分钟", value: 45 },
  { label: "60 分钟", value: 60 },
];

Page({
  changeBudget(event) {
    tapFeedback();
    const delta = Number(event.currentTarget.dataset.delta);
    const next = Math.max(30, Math.min(2000, this.data.budget + delta));
    this.setData({ budget: next });
    this.refreshPricingPreview();
  },

  changeDogWeight(event) {
    tapFeedback();
    const delta = Number(event.currentTarget.dataset.delta);
    const next = Math.max(1, Math.min(15, this.data.dogWeightKg + delta));
    this.setData({ dogWeightKg: next });
  },

  changeVisitDays(event) {
    tapFeedback();
    const delta = Number(event.currentTarget.dataset.delta);
    const prevDays = this.data.visitDays;
    const nextDays = Math.max(1, Math.min(7, prevDays + delta));
    if (nextDays === prevDays) {
      return;
    }
    const perDay = Math.max(30, Math.round(this.data.budget / prevDays));
    const nextBudget = Math.max(30, Math.min(2000, perDay * nextDays));
    this.setData({ budget: nextBudget, visitDays: nextDays });
    this.refreshPricingPreview();
  },

  chooseServiceLocation() {
    wx.chooseLocation({
      fail: (error) => {
        if ((error.errMsg || "").includes("cancel")) {
          return;
        }
        wx.showToast({ icon: "none", title: "选择位置失败，请检查定位权限" });
      },
      success: (result) => {
        const locationName = (
          result.name ||
          result.address ||
          "已选择位置"
        ).trim();
        this.setData({
          addressDetail: this.data.addressDetail || result.name || "",
          latitude: result.latitude,
          locationName,
          longitude: result.longitude,
        });
      },
    });
  },

  clearDirectSitter() {
    tapFeedback();
    this.setData({ mode: "fixed", targetSitterId: "", targetSitterName: "" });
    this.refreshPricingPreview();
  },

  closeSheets() {
    this.setData({
      showAddressSheet: false,
      showBudgetSheet: false,
      showSafetySheet: false,
    });
  },

  confirmAllSafety() {
    tapFeedback();
    this.setData({
      agreementAccepted: true,
      allSafetyConfirmed: true,
      cameraConfirmed: true,
      mediaConsent: true,
      safetyConfirmed: true,
      showSafetySheet: false,
    });
  },

  data: {
    addressDetail: "",
    agreement: null,
    agreementAccepted: false,
    agreementVersion: "",
    allSafetyConfirmed: false,
    budget: 60,
    cameraConfirmed: false,
    community: "",
    communityOptions: [],
    dayOptions: [],
    deadlineMinutes: 60,
    deadlineOptions: [],
    dogWeightKg: 8,
    identityVerified: false,
    latitude: 0,
    loading: true,
    locationName: "",
    longitude: 0,
    mediaConsent: false,
    mode: "fixed",
    note: "",
    pageTitle: "预约上门照护",
    petIds: [],
    pets: [],
    pricingPreview: null,
    safetyConfirmed: false,
    serviceCategory: "FEEDING",
    serviceDate: "",
    serviceDateText: "",
    serviceOptions: [],
    showAddressSheet: false,
    showBudgetSheet: false,
    showSafetySheet: false,
    submitting: false,
    targetSitterId: "",
    targetSitterName: "",
    timeOptions: [],
    timeWindow: "",
    visitDays: 1,
    walkDurationMinutes: 30,
    walkDurationOptions: WALK_DURATIONS,
  },

  goAddPet() {
    wx.navigateTo({ url: "/pages/owner/pet-edit/index" });
  },

  goIdentity() {
    wx.navigateTo({ url: "/pages/identity/index" });
  },

  noop() {},

  onAddressInput(event) {
    this.setData({ addressDetail: event.detail.value });
  },

  async onLoad(options) {
    const initCategory =
      options && options.category === "WALKING" ? "WALKING" : "FEEDING";
    const initMode =
      options && options.mode === "direct" && options.sitterId
        ? "direct"
        : "fixed";
    const targetSitterId =
      options && options.sitterId ? decodeURIComponent(options.sitterId) : "";
    const targetSitterName =
      options && options.sitterName
        ? decodeURIComponent(options.sitterName)
        : "";
    const preferredPetId =
      options && options.petId ? decodeURIComponent(options.petId) : "";
    try {
      const [meta, home, agreement] = await Promise.all([
        request("/v1/meta"),
        request("/v1/owner/home"),
        request("/v1/agreements/current?role=owner"),
      ]);
      const rawPets = home.pets || [];
      const hasPreferred =
        preferredPetId && rawPets.some((p) => p.id === preferredPetId);
      const pets = rawPets.map((pet, idx) => ({
        ...pet,
        image: mediaUrl(pet.image),
        selected: hasPreferred ? pet.id === preferredPetId : idx === 0,
      }));
      const petIds = pets.filter((p) => p.selected).map((p) => p.id);
      const day = meta.days[Math.min(1, meta.days.length - 1)] || meta.days[0];
      const savedAddress = home.address || null;
      const rawServices =
        initCategory === "WALKING"
          ? WALKING_SERVICES
          : meta.serviceTypes || FEEDING_SERVICES;
      const community =
        savedAddress && meta.communities.includes(savedAddress.community)
          ? savedAddress.community
          : meta.communities[0];
      this.setData({
        addressDetail: savedAddress ? savedAddress.detail : "",
        agreement,
        agreementVersion: agreement.version,
        community,
        communityOptions: meta.communities.map((value) => ({
          selected: value === community,
          value,
        })),
        dayOptions: meta.days.map((item) => ({
          ...item,
          selected: item.value === day.value,
        })),
        deadlineOptions: meta.deadlines.map((item) => ({
          ...item,
          selected: item.minutes === 60,
        })),
        identityVerified: Boolean(home.profile && home.profile.verified),
        latitude: savedAddress ? savedAddress.latitude || 0 : 0,
        loading: false,
        locationName: savedAddress ? savedAddress.locationName || "" : "",
        longitude: savedAddress ? savedAddress.longitude || 0 : 0,
        mode: initMode,
        pageTitle: initCategory === "WALKING" ? "预约上门遛狗" : "预约上门喂养",
        petIds,
        pets,
        serviceCategory: initCategory,
        serviceDate: day.value,
        serviceDateText: day.label,
        serviceOptions: rawServices.map((value, idx) => ({
          selected: idx < 2 || value === "拍照反馈",
          value,
        })),
        targetSitterId,
        targetSitterName,
        timeOptions: meta.timeWindows.map((value, index) => ({
          selected: index === 0,
          value,
        })),
        timeWindow: meta.timeWindows[0],
      });
      this.ready = true;
      this.refreshPricingPreview();
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  onShow() {
    if (this.ready) {
      this.refreshPets();
    }
  },

  openAddressSheet() {
    tapFeedback();
    this.setData({
      showAddressSheet: true,
      showBudgetSheet: false,
      showSafetySheet: false,
    });
  },

  openBudgetSheet() {
    tapFeedback();
    this.setData({
      showAddressSheet: false,
      showBudgetSheet: true,
      showSafetySheet: false,
    });
  },

  openSafetySheet() {
    tapFeedback();
    this.setData({
      showAddressSheet: false,
      showBudgetSheet: false,
      showSafetySheet: true,
    });
  },

  async refreshPets() {
    try {
      const home = await request("/v1/owner/home");
      const selectedSet = new Set(this.data.petIds);
      const pets = (home.pets || []).map((pet, idx) => ({
        ...pet,
        image: mediaUrl(pet.image),
        selected: selectedSet.size ? selectedSet.has(pet.id) : idx === 0,
      }));
      const petIds = pets.filter((p) => p.selected).map((p) => p.id);
      const address = home.address;
      this.setData({
        addressDetail:
          this.data.addressDetail || (address ? address.detail : ""),
        identityVerified: Boolean(home.profile && home.profile.verified),
        petIds,
        pets,
      });
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  async refreshPricingPreview() {
    try {
      const preview = await request("/v1/pricing/preview", {
        data: {
          baseAmountFen: this.data.budget * 100,
          serviceCategory: this.data.serviceCategory,
          sitterId: this.data.targetSitterId || "",
        },
        method: "POST",
      });
      this.setData({
        pricingPreview: {
          ...preview,
          baseText: money(preview.baseAmountFen),
          ownerFeeText: money(preview.ownerFeeFen),
          ownerPayText: money(preview.ownerPayFen),
        },
      });
    } catch {
      this.setData({ pricingPreview: null });
    }
  },

  selectCategory(event) {
    const value = event.currentTarget.dataset.value;
    if (value === this.data.serviceCategory) {
      return;
    }
    tapFeedback();
    const rawServices =
      value === "WALKING" ? WALKING_SERVICES : FEEDING_SERVICES;
    this.setData({
      pageTitle: value === "WALKING" ? "预约上门遛狗" : "预约上门喂养",
      serviceCategory: value,
      serviceOptions: rawServices.map((s, idx) => ({
        selected: idx < 2 || s === "拍照反馈",
        value: s,
      })),
    });
    this.refreshPricingPreview();
  },

  selectCommunity(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    this.setData({
      community: value,
      communityOptions: this.data.communityOptions.map((item) => ({
        ...item,
        selected: item.value === value,
      })),
    });
  },

  selectDay(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    const option = this.data.dayOptions.find((item) => item.value === value);
    this.setData({
      dayOptions: this.data.dayOptions.map((item) => ({
        ...item,
        selected: item.value === value,
      })),
      serviceDate: value,
      serviceDateText: option.label,
    });
  },

  selectDeadline(event) {
    tapFeedback();
    const value = Number(event.currentTarget.dataset.value);
    this.setData({
      deadlineMinutes: value,
      deadlineOptions: this.data.deadlineOptions.map((item) => ({
        ...item,
        selected: item.minutes === value,
      })),
    });
  },

  selectMode(event) {
    tapFeedback();
    this.setData({ mode: event.currentTarget.dataset.value });
  },

  selectTime(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    this.setData({
      timeOptions: this.data.timeOptions.map((item) => ({
        ...item,
        selected: item.value === value,
      })),
      timeWindow: value,
    });
  },

  selectWalkDuration(event) {
    tapFeedback();
    this.setData({
      walkDurationMinutes: Number(event.currentTarget.dataset.value),
    });
  },

  showAgreement() {
    wx.navigateTo({ url: "/pages/agreement/index?role=owner" });
  },

  async submit() {
    if (this.data.submitting) {
      return;
    }
    const services = this.data.serviceOptions
      .filter((item) => item.selected)
      .map((item) => item.value);
    if (!this.data.petIds.length) {
      wx.showToast({ icon: "none", title: "先选一只毛孩子吧" });
      return;
    }
    if (!this.data.identityVerified) {
      wx.showModal({
        confirmColor: "#DF7A4B",
        confirmText: "去核验",
        content: "为保障毛孩子和邻居双方入户安全，发布前需先实名核验一次。",
        success: (result) => {
          if (result.confirm) {
            this.goIdentity();
          }
        },
        title: "先完成 18+ 实名核验",
      });
      return;
    }
    if (!services.length) {
      wx.showToast({ icon: "none", title: "至少选一项需要帮忙的内容哦" });
      return;
    }
    if (
      !this.data.addressDetail.trim() ||
      !this.data.latitude ||
      !this.data.longitude
    ) {
      this.openAddressSheet();
      wx.showToast({ icon: "none", title: "先选一下定位和门牌吧" });
      return;
    }
    if (!this.data.allSafetyConfirmed) {
      this.openSafetySheet();
      wx.showToast({ icon: "none", title: "确认安心约定后就能发布啦" });
      return;
    }
    this.setData({ submitting: true });
    try {
      const payload = {
        addressDetail: this.data.addressDetail,
        agreementAccepted: true,
        agreementItems: [
          "owner_health_truth",
          "owner_camera_disclosure",
          "owner_media_consent",
          "service_agreement",
        ],
        agreementVersion: this.data.agreementVersion,
        bidDurationMinutes: this.data.deadlineMinutes,
        budgetFen: this.data.budget * 100,
        community: this.data.community,
        latitude: this.data.latitude,
        locationName: this.data.locationName,
        longitude: this.data.longitude,
        mode: this.data.mode,
        note: this.data.note,
        petId: this.data.petIds[0],
        petIds: this.data.petIds,
        safetyConfirmed: true,
        serviceCategory: this.data.serviceCategory,
        serviceDate: this.data.serviceDate,
        serviceDateText: this.data.serviceDateText,
        services,
        targetSitterId:
          this.data.mode === "direct" ? this.data.targetSitterId : "",
        timeWindow: this.data.timeWindow,
        visitDays: this.data.visitDays,
      };
      if (this.data.serviceCategory === "WALKING") {
        payload.walkDurationMinutes = this.data.walkDurationMinutes;
        payload.dogWeightKg = this.data.dogWeightKg;
      }
      const task = await request("/v1/tasks", {
        data: payload,
        method: "POST",
      });
      wx.showToast({ icon: "success", title: "预约已发给附近邻居啦" });
      setTimeout(() => {
        wx.redirectTo({ url: `/pages/owner/task/index?id=${task.id}` });
      }, 450);
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
      this.setData({ submitting: false });
    }
  },

  syncAllSafety(next = {}) {
    const state = {
      agreementAccepted:
        next.agreementAccepted !== undefined
          ? next.agreementAccepted
          : this.data.agreementAccepted,
      cameraConfirmed:
        next.cameraConfirmed !== undefined
          ? next.cameraConfirmed
          : this.data.cameraConfirmed,
      mediaConsent:
        next.mediaConsent !== undefined
          ? next.mediaConsent
          : this.data.mediaConsent,
      safetyConfirmed:
        next.safetyConfirmed !== undefined
          ? next.safetyConfirmed
          : this.data.safetyConfirmed,
    };
    this.setData({
      ...state,
      allSafetyConfirmed: Boolean(
        state.safetyConfirmed &&
        state.cameraConfirmed &&
        state.mediaConsent &&
        state.agreementAccepted,
      ),
    });
  },

  toggleAgreement() {
    tapFeedback();
    this.syncAllSafety({ agreementAccepted: !this.data.agreementAccepted });
  },

  toggleConsent(event) {
    tapFeedback();
    const field = event.currentTarget.dataset.field;
    if (field) {
      this.syncAllSafety({ [field]: !this.data[field] });
    }
  },

  togglePet(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    const pets = this.data.pets.map((pet) =>
      pet.id === value ? { ...pet, selected: !pet.selected } : pet,
    );
    const selectedIds = pets.filter((p) => p.selected).map((p) => p.id);
    if (selectedIds.length > 3) {
      wx.showToast({ icon: "none", title: "单次最多选择 3 只毛孩子哦" });
      return;
    }
    this.setData({ petIds: selectedIds, pets });
  },

  toggleService(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    const serviceOptions = this.data.serviceOptions.map((item) =>
      item.value === value ? { ...item, selected: !item.selected } : item,
    );
    this.setData({ serviceOptions });
  },
});
