import type { AuthProfile } from "../../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { PricingBreakdownInput } from "../../../utils/format.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  request,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import { requestSubscribe } from "../../../../miniprogram/utils/subscribe.js";
import { getModalConfirmColor } from "../../../../miniprogram/utils/wx-compat.js";
import { money, tapFeedback } from "../../../utils/format.js";

type AgreementInfo = {
  title?: string;
  version: string;
};

type ConsentField = "cameraConfirmed" | "mediaConsent" | "safetyConfirmed";

type DayOption = {
  label: string;
  selected?: boolean;
  value: string;
};

type DeadlineOption = {
  label?: string;
  minutes: number;
  selected?: boolean;
};

type EditablePetSummary = {
  id: string;
  name: string;
  summary: string;
};

type MetaResponse = {
  communities: string[];
  days: DayOption[];
  deadlines: DeadlineOption[];
  serviceTypes?: string[];
  timeWindows: string[];
};

type OwnerAddress = {
  community?: string;
  detail?: string;
  latitude?: number;
  locationName?: string;
  longitude?: number;
};

type OwnerHomeForPublish = {
  address?: null | OwnerAddress;
  pets?: OwnerPetInput[];
  profile?: AuthProfile | null;
};

type OwnerPetInput = {
  age?: string;
  breed?: string;
  flags?: string[];
  id: string;
  image?: string;
  name?: string;
  note?: string;
  species?: string;
};

type PricingPreview = PricingBreakdownInput & {
  baseText: string;
  ownerFeeText: string;
  ownerPayText: string;
};

type PublishPageCustom = {
  changeBudget: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { delta?: number | string }
    >,
  ) => void;
  changeDogWeight: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { delta?: number | string }
    >,
  ) => void;
  changeVisitDays: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { delta?: number | string }
    >,
  ) => void;
  chooseServiceLocation: () => void;
  clearDirectSitter: () => void;
  closeSheets: () => void;
  confirmAllSafety: () => void;
  goAddPet: () => void;
  goEditPet: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  goIdentity: () => void;
  noop: () => void;
  onAddressInput: (event: WechatMiniprogram.Input) => void;
  onCommunityInput: (event: WechatMiniprogram.Input) => void;
  onNoteInput: (event: WechatMiniprogram.Input) => void;
  openAddressSheet: () => void;
  openBudgetSheet: () => void;
  openSafetySheet: () => void;
  ready?: boolean;
  refreshPets: () => Promise<void>;
  refreshPricingPreview: () => Promise<void>;
  saveAddressSheet: () => Promise<void>;
  selectCategory: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectCommunity: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectDay: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectDeadline: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  selectMode: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectTime: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectWalkDuration: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  showAgreement: () => void;
  submit: () => Promise<void>;
  syncAllSafety: (next?: Partial<SafetyFlags>) => void;
  toggleAgreement: () => void;
  toggleConsent: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  togglePet: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  toggleService: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
};

type PublishPageData = {
  addressDetail: string;
  agreement: AgreementInfo | null;
  agreementAccepted: boolean;
  agreementVersion: string;
  allSafetyConfirmed: boolean;
  budget: number;
  cameraConfirmed: boolean;
  community: string;
  communityOptions: SelectableValue[];
  dayOptions: Array<DayOption & { selected: boolean }>;
  deadlineMinutes: number;
  deadlineOptions: Array<DeadlineOption & { selected: boolean }>;
  dogWeightKg: number;
  editablePet: EditablePetSummary | null;
  identityVerified: boolean;
  latitude: number;
  loading: boolean;
  locationName: string;
  longitude: number;
  mediaConsent: boolean;
  mode: string;
  note: string;
  pageTitle: string;
  petIds: string[];
  pets: SelectablePet[];
  pricingPreview: null | PricingPreview;
  safetyConfirmed: boolean;
  savingAddress: boolean;
  serviceCategory: ServiceCategory;
  serviceDate: string;
  serviceDateText: string;
  serviceOptions: SelectableValue[];
  showAddressSheet: boolean;
  showBudgetSheet: boolean;
  showSafetySheet: boolean;
  skyline: SkylineShellState;
  submitting: boolean;
  targetSitterId: string;
  targetSitterName: string;
  timeOptions: SelectableValue[];
  timeWindow: string;
  visitDays: number;
  walkDurationMinutes: number;
  walkDurationOptions: Array<{ label: string; value: number }>;
};

type PublishTaskPayload = {
  addressDetail: string;
  agreementAccepted: boolean;
  agreementItems: string[];
  agreementVersion: string;
  bidDurationMinutes: number;
  budgetFen: number;
  community: string;
  dogWeightKg?: number;
  latitude: number;
  locationName: string;
  longitude: number;
  mode: string;
  note: string;
  petId: string;
  petIds: string[];
  safetyConfirmed: boolean;
  serviceCategory: ServiceCategory;
  serviceDate: string;
  serviceDateText: string;
  services: string[];
  targetSitterId: string;
  timeWindow: string;
  visitDays: number;
  walkDurationMinutes?: number;
};

type SafetyFlags = {
  agreementAccepted: boolean;
  cameraConfirmed: boolean;
  mediaConsent: boolean;
  safetyConfirmed: boolean;
};

type SelectablePet = OwnerPetInput & {
  image: string;
  selected: boolean;
};

type SelectableValue = {
  selected: boolean;
  value: string;
};

type ServiceCategory = "FEEDING" | "WALKING";

const skylineBindings = new WeakMap<object, SkylineShellBinding>();
const FEEDING_SERVICES = ["喂食", "换水", "清理猫砂", "清理生活区", "拍照反馈"];
const WALKING_SERVICES = ["牵绳遛狗", "饮水补给", "排便清理", "拍照反馈"];
const WALK_DURATIONS = [
  { label: "30 分钟", value: 30 },
  { label: "45 分钟", value: 45 },
  { label: "60 分钟", value: 60 },
];

const isConsentField = (value: unknown): value is ConsentField =>
  value === "cameraConfirmed" ||
  value === "mediaConsent" ||
  value === "safetyConfirmed";

const isServiceCategory = (value: unknown): value is ServiceCategory =>
  value === "FEEDING" || value === "WALKING";

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isDayOption = (value: unknown): value is DayOption =>
  isRecord(value) &&
  typeof value.label === "string" &&
  typeof value.value === "string";

const isDeadlineOption = (value: unknown): value is DeadlineOption =>
  isRecord(value) && typeof value.minutes === "number";

const isMetaResponse = (value: unknown): value is MetaResponse =>
  isRecord(value) &&
  isStringArray(value.communities) &&
  Array.isArray(value.days) &&
  value.days.every(isDayOption) &&
  Array.isArray(value.deadlines) &&
  value.deadlines.every(isDeadlineOption) &&
  isStringArray(value.timeWindows);

const parseMetaResponse = (value: unknown): MetaResponse => {
  if (!isMetaResponse(value)) {
    throw createApiError("配置数据格式不正确");
  }

  return value;
};

const isOwnerPetInput = (value: unknown): value is OwnerPetInput =>
  isRecord(value) && typeof value.id === "string";

const isOwnerHomeForPublish = (value: unknown): value is OwnerHomeForPublish =>
  isRecord(value) &&
  (value.pets === undefined ||
    (Array.isArray(value.pets) && value.pets.every(isOwnerPetInput)));

const parseOwnerHomeForPublish = (value: unknown): OwnerHomeForPublish => {
  if (!isOwnerHomeForPublish(value)) {
    throw createApiError("首页数据格式不正确");
  }

  return value;
};

const isAgreementInfo = (value: unknown): value is AgreementInfo =>
  isRecord(value) && typeof value.version === "string";

const parseAgreementInfo = (value: unknown): AgreementInfo => {
  if (!isAgreementInfo(value)) {
    throw createApiError("协议数据格式不正确");
  }

  return value;
};

const isPricingPreviewInput = (
  value: unknown,
): value is PricingBreakdownInput =>
  isRecord(value) &&
  typeof value.baseAmountFen === "number" &&
  typeof value.ownerFeeFen === "number" &&
  typeof value.ownerPayFen === "number";

const parsePricingPreviewInput = (value: unknown): PricingBreakdownInput => {
  if (!isPricingPreviewInput(value)) {
    throw createApiError("费用预览格式不正确");
  }

  return value;
};

const parseCreatedTask = (value: unknown): { id: string } => {
  if (!isRecord(value) || typeof value.id !== "string") {
    throw createApiError("任务创建结果格式不正确");
  }

  return { id: value.id };
};

const buildEditablePet = (pets: SelectablePet[]): EditablePetSummary | null => {
  const selected = pets.filter((pet) => pet.selected);

  if (selected.length !== 1) {
    return null;
  }

  const [pet] = selected;

  if (!pet) {
    return null;
  }

  const name = (pet.name || "毛孩子").trim();
  const note = (pet.note || "").trim();
  const flagsText = (pet.flags || []).filter(Boolean).join(" · ");
  const summary = note
    ? `${name}：${note}`
    : flagsText
      ? `${name}：${flagsText}`
      : `完善「${name}」的性格标签与照护提醒`;

  return {
    id: pet.id,
    name,
    summary,
  };
};

Page<PublishPageData, PublishPageCustom>({
  changeBudget(event) {
    tapFeedback();
    const delta = Number(event.currentTarget.dataset.delta);
    const next = Math.max(30, Math.min(2000, this.data.budget + delta));
    this.setData({ budget: next });
    void this.refreshPricingPreview();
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
    void this.refreshPricingPreview();
  },

  chooseServiceLocation() {
    wx.chooseLocation({
      fail: (error) => {
        if ((error.errMsg || "").includes("cancel")) {
          return;
        }

        void wx.showToast({
          icon: "none",
          title: "选择位置失败，请检查定位权限",
        });
      },
      success: (result) => {
        const pickedName = (result.name || result.address || "").trim();
        const locationName = pickedName || "已选择位置";
        const nextCommunity =
          pickedName || this.data.community.trim() || locationName;
        this.setData({
          addressDetail: this.data.addressDetail || result.name || "",
          community: nextCommunity,
          communityOptions: this.data.communityOptions.map((item) => ({
            ...item,
            selected: item.value === nextCommunity,
          })),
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
    void this.refreshPricingPreview();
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
    editablePet: null,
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
    savingAddress: false,
    serviceCategory: "FEEDING",
    serviceDate: "",
    serviceDateText: "",
    serviceOptions: [],
    showAddressSheet: false,
    showBudgetSheet: false,
    showSafetySheet: false,
    skyline: createSkylineShellDefaults(),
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
    void wx.navigateTo({ url: "/pages/owner/pet-edit/index" });
  },

  goEditPet(event) {
    const petId = event.currentTarget.dataset.id;

    if (!petId) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/owner/pet-edit/index?id=${encodeURIComponent(petId)}`,
    });
  },

  goIdentity() {
    void wx.navigateTo({ url: "/pages/identity/index" });
  },

  noop() {},

  onAddressInput(event) {
    this.setData({ addressDetail: event.detail.value });
  },

  onCommunityInput(event) {
    const value = event.detail.value;
    this.setData({
      community: value,
      communityOptions: this.data.communityOptions.map((item) => ({
        ...item,
        selected: item.value === value.trim(),
      })),
    });
  },

  async onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    const initCategory: ServiceCategory =
      options.category === "WALKING" ? "WALKING" : "FEEDING";
    const initMode =
      options.mode === "direct" && options.sitterId ? "direct" : "fixed";
    const targetSitterId = options.sitterId
      ? decodeURIComponent(options.sitterId)
      : "";
    const targetSitterName = options.sitterName
      ? decodeURIComponent(options.sitterName)
      : "";
    const preferredPetId = options.petId
      ? decodeURIComponent(options.petId)
      : "";

    try {
      const [meta, home, agreement] = await Promise.all([
        requestData("/v1/meta", parseMetaResponse),
        requestData("/v1/owner/home", parseOwnerHomeForPublish),
        requestData("/v1/agreements/current?role=owner", parseAgreementInfo),
      ]);
      const rawPets = home.pets || [];
      const hasPreferred = Boolean(
        preferredPetId && rawPets.some((p) => p.id === preferredPetId),
      );
      const pets: SelectablePet[] = rawPets.map((pet, idx) => ({
        ...pet,
        image: mediaUrl(pet.image),
        selected: hasPreferred ? pet.id === preferredPetId : idx === 0,
      }));
      const petIds = pets.filter((p) => p.selected).map((p) => p.id);
      const day = meta.days[Math.min(1, meta.days.length - 1)] ?? meta.days[0];
      const savedAddress = home.address || null;
      const rawServices =
        initCategory === "WALKING"
          ? WALKING_SERVICES
          : meta.serviceTypes || FEEDING_SERVICES;
      const savedCommunity = (
        savedAddress?.community ||
        savedAddress?.locationName ||
        ""
      ).trim();
      const community = savedCommunity || meta.communities[0] || "";
      this.setData({
        addressDetail: savedAddress?.detail || "",
        agreement,
        agreementVersion: agreement.version,
        community,
        communityOptions: meta.communities.map((value) => ({
          selected: value === community,
          value,
        })),
        dayOptions: meta.days.map((item) => ({
          ...item,
          selected: item.value === day?.value,
        })),
        deadlineOptions: meta.deadlines.map((item) => ({
          ...item,
          selected: item.minutes === 60,
        })),
        editablePet: buildEditablePet(pets),
        identityVerified: Boolean(home.profile?.verified),
        latitude: savedAddress?.latitude || 0,
        loading: false,
        locationName: savedAddress?.locationName || "",
        longitude: savedAddress?.longitude || 0,
        mode: initMode,
        pageTitle: initCategory === "WALKING" ? "预约上门遛狗" : "预约上门喂养",
        petIds,
        pets,
        serviceCategory: initCategory,
        serviceDate: day?.value ?? "",
        serviceDateText: day?.label ?? "",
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
        timeWindow: meta.timeWindows[0] ?? "",
      });
      this.ready = true;
      void this.refreshPricingPreview();
    } catch (error) {
      this.setData({ loading: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  onShow() {
    if (this.ready) {
      void this.refreshPets();
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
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
      const home = await requestData(
        "/v1/owner/home",
        parseOwnerHomeForPublish,
      );
      const selectedSet = new Set(this.data.petIds);
      const pets: SelectablePet[] = (home.pets || []).map((pet, idx) => ({
        ...pet,
        image: mediaUrl(pet.image),
        selected: selectedSet.size ? selectedSet.has(pet.id) : idx === 0,
      }));
      const petIds = pets.filter((p) => p.selected).map((p) => p.id);
      const address = home.address;
      this.setData({
        ...(this.data.showAddressSheet
          ? {}
          : {
              addressDetail: this.data.addressDetail || address?.detail || "",
            }),
        editablePet: buildEditablePet(pets),
        identityVerified: Boolean(home.profile?.verified),
        petIds,
        pets,
      });
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  async refreshPricingPreview() {
    try {
      const preview = await requestData(
        "/v1/pricing/preview",
        parsePricingPreviewInput,
        {
          data: {
            baseAmountFen: this.data.budget * 100,
            serviceCategory: this.data.serviceCategory,
            sitterId: this.data.targetSitterId || "",
          },
          method: "POST",
        },
      );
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

  async saveAddressSheet() {
    if (this.data.savingAddress) {
      return;
    }

    const community =
      this.data.community.trim() || this.data.locationName.trim();
    const detail = this.data.addressDetail.trim();

    if (!this.data.latitude || !this.data.longitude) {
      void wx.showToast({ icon: "none", title: "请先在地图上选择定位点" });
      return;
    }

    if (!community) {
      void wx.showToast({ icon: "none", title: "请填写所在小区或片区名称" });
      return;
    }

    if (!detail) {
      void wx.showToast({ icon: "none", title: "请填写详细门牌号" });
      return;
    }

    this.setData({ savingAddress: true });

    try {
      await request("/v1/owner/address", {
        data: {
          community,
          detail,
          latitude: this.data.latitude,
          locationName: this.data.locationName.trim() || community,
          longitude: this.data.longitude,
        },
        method: "POST",
      });
      tapFeedback();
      this.setData({
        addressDetail: detail,
        community,
        locationName: this.data.locationName.trim() || community,
        showAddressSheet: false,
      });
      void wx.showToast({ icon: "success", title: "服务地址已保存" });
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "保存地址失败"),
      });
    } finally {
      this.setData({ savingAddress: false });
    }
  },

  selectCategory(event) {
    const value = event.currentTarget.dataset.value;

    if (!isServiceCategory(value) || value === this.data.serviceCategory) {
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
    void this.refreshPricingPreview();
  },

  selectCommunity(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "";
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
    const value = event.currentTarget.dataset.value || "";
    const option = this.data.dayOptions.find((item) => item.value === value);
    this.setData({
      dayOptions: this.data.dayOptions.map((item) => ({
        ...item,
        selected: item.value === value,
      })),
      serviceDate: value,
      serviceDateText: option?.label ?? "",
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
    this.setData({ mode: event.currentTarget.dataset.value || "fixed" });
  },

  selectTime(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "";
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
    void wx.navigateTo({ url: "/pages/agreement/index?role=owner" });
  },

  async submit() {
    if (this.data.submitting) {
      return;
    }

    const services = this.data.serviceOptions
      .filter((item) => item.selected)
      .map((item) => item.value);
    const firstPetId = this.data.petIds[0];

    if (!firstPetId) {
      void wx.showToast({ icon: "none", title: "先选一只毛孩子吧" });
      return;
    }

    if (!this.data.identityVerified) {
      wx.showModal({
        confirmColor: getModalConfirmColor("warm"),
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
      void wx.showToast({ icon: "none", title: "至少选一项需要帮忙的内容哦" });
      return;
    }

    const community =
      this.data.community.trim() || this.data.locationName.trim();

    if (
      !community ||
      !this.data.addressDetail.trim() ||
      !this.data.latitude ||
      !this.data.longitude
    ) {
      this.openAddressSheet();
      void wx.showToast({ icon: "none", title: "先选一下定位、小区和门牌吧" });
      return;
    }

    if (!this.data.allSafetyConfirmed) {
      this.openSafetySheet();
      void wx.showToast({ icon: "none", title: "确认安心约定后就能发布啦" });
      return;
    }

    this.setData({ submitting: true });
    await requestSubscribe(["ORDER_STATUS", "UNREAD_MESSAGE"]);

    try {
      const payload: PublishTaskPayload = {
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
        community,
        latitude: this.data.latitude,
        locationName: this.data.locationName,
        longitude: this.data.longitude,
        mode: this.data.mode,
        note: this.data.note,
        petId: firstPetId,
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

      const task = await requestData("/v1/tasks", parseCreatedTask, {
        data: payload,
        method: "POST",
      });
      void wx.showToast({
        icon: "success",
        title:
          this.data.mode === "direct"
            ? "直约已发送，等待对方确认"
            : "预约已发给附近邻居啦",
      });
      setTimeout(() => {
        void wx.redirectTo({ url: `/pages/owner/task/index?id=${task.id}` });
      }, 450);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
      this.setData({ submitting: false });
    }
  },

  syncAllSafety(next = {}) {
    const state: SafetyFlags = {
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

    if (isConsentField(field)) {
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
      void wx.showToast({ icon: "none", title: "单次最多选择 3 只毛孩子哦" });
      return;
    }

    this.setData({
      editablePet: buildEditablePet(pets),
      petIds: selectedIds,
      pets,
    });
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
