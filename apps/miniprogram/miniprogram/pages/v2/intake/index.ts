import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";
import type {
  ClientPetInput,
  IntakeInviteStatus,
  PetSpecies,
  SubmitPublicIntakeInput,
} from "../../../utils/v2/types.js";

import { getErrorMessage, getErrorStatusCode } from "../../../utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  fetchPublicIntake,
  submitPublicIntake,
  uploadSchedulePhoto,
} from "../../../utils/v2/api.js";
import {
  chooseLocationPoi,
  createModalPageRuntime,
  safeDecodeParam,
} from "../../../utils/v2/modal-route.js";
import {
  getSitterMonogram,
  validateClientInput,
  validatePhoneInput,
} from "../../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type IntakeFieldKey =
  | "accessCode"
  | "accessHint"
  | "checklistText"
  | "compound"
  | "owner"
  | "phone"
  | "unit"
  | "vet";

type IntakePageCustom = {
  loadInvite: () => Promise<void>;
  onAddPet: () => void;
  onChooseLocation: () => void;
  onClearPhoto: () => void;
  onFieldInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  onPetFieldInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string; index?: number }
    >,
  ) => void;
  onRemovePet: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number }
    >,
  ) => void;
  onRetry: () => void;
  onSelectSpecies: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number; species?: string }
    >,
  ) => void;
  onSitterAvatarError: () => void;
  onSubmit: () => Promise<void>;
  onToggleAccessCodeVisible: () => void;
  onToggleAccessSection: () => void;
  onUploadPhoto: () => void;
};

type IntakePageData = {
  accessCode: string;
  accessHint: string;
  accessSectionOpen: boolean;
  canGoBack: boolean;
  canSubmit: boolean;
  checklistText: string;
  code: string;
  compound: string;
  formError: string;
  hasLocation: boolean;
  inviteStatus: "" | IntakeInviteStatus;
  loadError: string;
  loading: boolean;
  owner: string;
  pets: PetDraft[];
  phone: string;
  photoUrl: string;
  showAccessCode: boolean;
  sitterAvatar: string;
  sitterAvatarError: boolean;
  sitterMonogram: string;
  sitterName: string;
  skyline: SkylineShellState;
  submitting: boolean;
  unit: string;
  uploadingPhoto: boolean;
  vet: string;
};

type IntakeRuntime = {
  latitude: null | number;
  longitude: null | number;
  photoPath: string;
  unbindSkyline: null | SkylineShellBinding;
  uploadRequestId: number;
};

type PetDraft = {
  breed: string;
  key: number;
  name: string;
  species: PetSpecies;
};

const runtime = createModalPageRuntime<IntakeRuntime>(() => ({
  latitude: null,
  longitude: null,
  photoPath: "",
  unbindSkyline: null,
  uploadRequestId: 0,
}));

let nextPetKey = 2;

const isIntakeFieldKey = (value: unknown): value is IntakeFieldKey =>
  value === "accessCode" ||
  value === "accessHint" ||
  value === "checklistText" ||
  value === "compound" ||
  value === "owner" ||
  value === "phone" ||
  value === "unit" ||
  value === "vet";

const isValidIndex = (index: number, length: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < length;

const canSubmitIntake = (
  owner: string,
  phone: string,
  pets: readonly PetDraft[],
): boolean =>
  owner.trim().length > 0 &&
  phone.trim().length > 0 &&
  pets.some((pet) => pet.name.trim().length > 0);

Page<IntakePageData, IntakePageCustom>({
  data: {
    accessCode: "",
    accessHint: "",
    accessSectionOpen: false,
    canGoBack: false,
    canSubmit: false,
    checklistText: "",
    code: "",
    compound: "",
    formError: "",
    hasLocation: false,
    inviteStatus: "",
    loadError: "",
    loading: true,
    owner: "",
    pets: [{ breed: "", key: 1, name: "", species: "cat" }],
    phone: "",
    photoUrl: "",
    showAccessCode: false,
    sitterAvatar: "",
    sitterAvatarError: false,
    sitterMonogram: "宠",
    sitterName: "",
    skyline: createSkylineShellDefaults(),
    submitting: false,
    unit: "",
    uploadingPhoto: false,
    vet: "",
  },

  async loadInvite() {
    if (!this.data.code) {
      this.setData({
        loadError: "建档链接无效，请联系宠托师重新发送",
        loading: false,
      });
      return;
    }

    this.setData({ loadError: "", loading: true });

    try {
      const info = await fetchPublicIntake(this.data.code);

      if (!runtime.peek(this)) {
        return;
      }

      this.setData({
        inviteStatus: info.status,
        loadError: "",
        loading: false,
        sitterAvatar: info.sitterAvatar,
        sitterAvatarError: false,
        sitterMonogram: getSitterMonogram(info.sitterName),
        sitterName: info.sitterName || "宠托师",
      });
    } catch (error) {
      if (!runtime.peek(this)) {
        return;
      }

      this.setData({
        loadError: getErrorMessage(error, "该建档链接不可用或已失效"),
        loading: false,
      });
    }
  },

  onAddPet() {
    if (this.data.pets.length >= 10) {
      void wx.showToast({ icon: "none", title: "最多添加 10 只宠物" });
      return;
    }

    tapFeedback();
    nextPetKey += 1;
    const pets: PetDraft[] = [
      ...this.data.pets,
      { breed: "", key: nextPetKey, name: "", species: "cat" },
    ];
    this.setData({
      canSubmit: canSubmitIntake(this.data.owner, this.data.phone, pets),
      pets,
    });
  },

  onChooseLocation() {
    tapFeedback();
    chooseLocationPoi({
      errorMessage: "未获取到定位，请直接输入小区名称",
      onError: (title) => {
        void wx.showToast({ icon: "none", title });
      },
      onSelect: (poi) => {
        const pageRuntime = runtime.peek(this);

        if (!pageRuntime) {
          return;
        }

        const latitude = Number.isFinite(poi.latitude) ? poi.latitude : null;
        const longitude = Number.isFinite(poi.longitude) ? poi.longitude : null;
        pageRuntime.latitude = latitude;
        pageRuntime.longitude = longitude;
        this.setData({
          compound: (poi.name || poi.address).trim() || this.data.compound,
          hasLocation: latitude !== null && longitude !== null,
        });
      },
    });
  },

  onClearPhoto() {
    if (this.data.uploadingPhoto || !this.data.photoUrl) {
      return;
    }

    tapFeedback();
    const pageRuntime = runtime.get(this);
    pageRuntime.uploadRequestId += 1;
    pageRuntime.photoPath = "";
    this.setData({ photoUrl: "", uploadingPhoto: false });
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;

    if (!isIntakeFieldKey(field)) {
      return;
    }

    const value = event.detail.value;

    if (field === "compound") {
      const pageRuntime = runtime.get(this);
      pageRuntime.latitude = null;
      pageRuntime.longitude = null;
    }

    this.setData({
      canSubmit: canSubmitIntake(
        field === "owner" ? value : this.data.owner,
        field === "phone" ? value : this.data.phone,
        this.data.pets,
      ),
      [field]: value,
      formError: "",
      ...(field === "compound" ? { hasLocation: false } : {}),
    });
  },

  onLoad(options) {
    const pageRuntime = runtime.get(this);
    pageRuntime.latitude = null;
    pageRuntime.longitude = null;
    pageRuntime.photoPath = "";
    pageRuntime.unbindSkyline?.();
    pageRuntime.unbindSkyline = bindSkylineShell(this);
    this.setData({
      canGoBack: getCurrentPages().length > 1,
      code: safeDecodeParam(options.code),
      hasLocation: false,
    });
    void this.loadInvite();
  },

  onPetFieldInput(event) {
    const index = Number(event.currentTarget.dataset.index);

    if (!isValidIndex(index, this.data.pets.length)) {
      return;
    }

    const field =
      event.currentTarget.dataset.field === "breed" ? "breed" : "name";
    const pets = this.data.pets.map((pet, itemIndex) =>
      itemIndex === index ? { ...pet, [field]: event.detail.value } : pet,
    );
    this.setData({
      canSubmit: canSubmitIntake(this.data.owner, this.data.phone, pets),
      formError: "",
      pets,
    });
  },

  onRemovePet(event) {
    const index = Number(event.currentTarget.dataset.index);

    if (
      this.data.pets.length <= 1 ||
      !isValidIndex(index, this.data.pets.length)
    ) {
      return;
    }

    tapFeedback();
    const pets = this.data.pets.filter((_, itemIndex) => itemIndex !== index);
    this.setData({
      canSubmit: canSubmitIntake(this.data.owner, this.data.phone, pets),
      pets,
    });
  },

  onRetry() {
    tapFeedback();
    void this.loadInvite();
  },

  onSelectSpecies(event) {
    const index = Number(event.currentTarget.dataset.index);

    if (!isValidIndex(index, this.data.pets.length)) {
      return;
    }

    const species: PetSpecies =
      event.currentTarget.dataset.species === "dog" ? "dog" : "cat";

    if (this.data.pets[index]?.species === species) {
      return;
    }

    tapFeedback();
    this.setData({
      pets: this.data.pets.map((pet, itemIndex) =>
        itemIndex === index ? { ...pet, species } : pet,
      ),
    });
  },

  onShareAppMessage() {
    return {
      path: `/pages/v2/intake/index?code=${encodeURIComponent(this.data.code)}`,
      title: `${this.data.sitterName || "宠托师"} 邀请你填写宠物档案`,
    };
  },

  onSitterAvatarError() {
    if (!this.data.sitterAvatarError) {
      this.setData({ sitterAvatarError: true });
    }
  },

  async onSubmit() {
    const data = this.data;

    if (
      data.submitting ||
      data.uploadingPhoto ||
      data.inviteStatus !== "OPEN"
    ) {
      return;
    }

    const owner = data.owner.trim();
    const phone = data.phone.trim();
    const validationError = !owner
      ? "请填写家长称呼"
      : !phone
        ? "请填写微信或手机号"
        : !validatePhoneInput(phone).valid
          ? validatePhoneInput(phone).error
          : validateClientInput({ owner, pets: data.pets, phone }).error;

    if (validationError) {
      this.setData({ formError: validationError });
      return;
    }

    const pets: ClientPetInput[] = data.pets
      .map((pet) => ({
        ...(pet.breed.trim() ? { breed: pet.breed.trim() } : {}),
        name: pet.name.trim(),
        species: pet.species,
      }))
      .filter((pet) => pet.name.length > 0);
    const checklistLines = data.checklistText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const pageRuntime = runtime.get(this);
    const payload: SubmitPublicIntakeInput = {
      ...(data.accessCode.trim() ? { accessCode: data.accessCode.trim() } : {}),
      ...(data.accessHint.trim() ? { accessHint: data.accessHint.trim() } : {}),
      ...(data.compound.trim() ? { compound: data.compound.trim() } : {}),
      ...(checklistLines.length > 0
        ? { defaultChecklist: checklistLines }
        : {}),
      ...(pageRuntime.latitude !== null
        ? { latitude: pageRuntime.latitude }
        : {}),
      ...(pageRuntime.longitude !== null
        ? { longitude: pageRuntime.longitude }
        : {}),
      owner,
      pets,
      phone,
      ...(pageRuntime.photoPath ? { photoPath: pageRuntime.photoPath } : {}),
      ...(data.unit.trim() ? { unit: data.unit.trim() } : {}),
      ...(data.vet.trim() ? { vet: data.vet.trim() } : {}),
    };

    tapFeedback();
    this.setData({ formError: "", submitting: true });

    try {
      await submitPublicIntake(data.code, payload);
      const currentRuntime = runtime.peek(this);

      if (!currentRuntime) {
        return;
      }

      currentRuntime.uploadRequestId += 1;
      currentRuntime.latitude = null;
      currentRuntime.longitude = null;
      currentRuntime.photoPath = "";
      this.setData({
        accessCode: "",
        accessHint: "",
        checklistText: "",
        compound: "",
        hasLocation: false,
        inviteStatus: "SUBMITTED",
        owner: "",
        pets: [],
        phone: "",
        photoUrl: "",
        showAccessCode: false,
        submitting: false,
        unit: "",
        uploadingPhoto: false,
        vet: "",
      });
    } catch (error) {
      if (!runtime.peek(this)) {
        return;
      }

      if (getErrorStatusCode(error) === 409) {
        this.setData({ submitting: false });
        await this.loadInvite();
        return;
      }

      this.setData({
        formError: getErrorMessage(error, "提交失败，请检查后重试"),
        submitting: false,
      });
    }
  },

  onToggleAccessCodeVisible() {
    tapFeedback();
    this.setData({ showAccessCode: !this.data.showAccessCode });
  },

  onToggleAccessSection() {
    tapFeedback();
    this.setData({ accessSectionOpen: !this.data.accessSectionOpen });
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (!pageRuntime) {
      return;
    }

    pageRuntime.uploadRequestId += 1;
    pageRuntime.unbindSkyline?.();
    runtime.delete(this);
  },

  onUploadPhoto() {
    if (this.data.uploadingPhoto) {
      return;
    }

    tapFeedback();
    chooseCompressedImages({
      count: 1,
      onSelect: (paths) => {
        const filePath = paths[0];

        if (!filePath) {
          return;
        }

        const pageRuntime = runtime.peek(this);

        if (!pageRuntime) {
          return;
        }

        const requestId = pageRuntime.uploadRequestId + 1;
        pageRuntime.uploadRequestId = requestId;
        this.setData({ formError: "", uploadingPhoto: true });
        void uploadSchedulePhoto(filePath)
          .then((uploaded) => {
            const currentRuntime = runtime.peek(this);

            if (
              !currentRuntime ||
              currentRuntime.uploadRequestId !== requestId ||
              this.data.inviteStatus !== "OPEN"
            ) {
              return;
            }

            currentRuntime.photoPath = uploaded.path;
            this.setData({
              photoUrl: uploaded.url,
              uploadingPhoto: false,
            });
          })
          .catch((error: unknown) => {
            const currentRuntime = runtime.peek(this);

            if (
              !currentRuntime ||
              currentRuntime.uploadRequestId !== requestId
            ) {
              return;
            }

            this.setData({ uploadingPhoto: false });
            void wx.showToast({
              icon: "none",
              title: getErrorMessage(error, "照片上传失败，可跳过后提交"),
            });
          });
      },
      sourceType: ["album", "camera"],
    });
  },
});
