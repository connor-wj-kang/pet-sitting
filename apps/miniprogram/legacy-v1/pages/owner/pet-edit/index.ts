import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type {
  FlagOption,
  PetFormSnapshot,
  PetSpecies,
} from "../../../utils/pet-form.js";

import {
  getErrorMessage,
  getErrorStatusCode,
  mediaUrl,
  requestData,
  upload,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import {
  chooseCompressedImages,
  disableAlertBeforeUnload,
  enableAlertBeforeUnload,
  getModalConfirmColor,
} from "../../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  AGE_PRESETS,
  buildFlagOptions,
  getBreedPresets,
  getDefaultPetImage,
  hasPetFormChanges,
  isDefaultPetImage,
  normalizePetSpecies,
  parsePetRecord,
  validatePetName,
} from "../../../utils/pet-form.js";

type FocusField = "" | "age" | "breed";

type PetEditPageCustom = {
  backTimer?: ReturnType<typeof setTimeout>;
  choosePhoto: () => void;
  clearFocus: () => void;
  focusAge: () => void;
  focusBreed: () => void;
  initialSnapshot?: PetFormSnapshot;
  loadPet: (petId: string) => Promise<void>;
  loadSeq?: number;
  nameTouched?: boolean;
  navigateBackOrHome: () => void;
  onAgeInput: (event: WechatMiniprogram.Input) => void;
  onBreedInput: (event: WechatMiniprogram.Input) => void;
  onNameBlur: () => void;
  onNameInput: (event: WechatMiniprogram.Input) => void;
  onNavBack: () => void;
  onNoteInput: (event: WechatMiniprogram.Input) => void;
  pickAge: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  pickBreed: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  retryLoad: () => void;
  selectSpecies: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  submit: () => Promise<void>;
  syncDirtyState: () => void;
  toggleFlag: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  unloadGuardActive?: boolean;
  uploadedImageCache?: { localPath: string; remotePath: string };
};

type PetEditPageData = {
  age: string;
  agePresets: string[];
  breed: string;
  breedPresets: string[];
  canRetryLoad: boolean;
  error: string;
  flagOptions: FlagOption[];
  focusField: FocusField;
  hasCustomImage: boolean;
  imageChanged: boolean;
  imagePath: string;
  imagePreview: string;
  isDirty: boolean;
  isEditMode: boolean;
  loading: boolean;
  name: string;
  nameError: string;
  note: string;
  pageTitle: string;
  petId: string;
  selectedFlags: string[];
  skyline: SkylineShellState;
  species: PetSpecies;
  submitError: string;
  submitting: boolean;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();
const UNSAVED_LEAVE_MESSAGE = "当前修改尚未保存，离开后将丢失修改内容";

const createEmptySnapshot = (): PetFormSnapshot => ({
  age: "",
  breed: "",
  imageChanged: false,
  name: "",
  note: "",
  selectedFlags: [],
  species: "猫",
});

const decodePetId = (rawId: string | undefined): string => {
  const trimmed = (rawId ?? "").trim();

  if (!trimmed) {
    return "";
  }

  try {
    return decodeURIComponent(trimmed).trim();
  } catch {
    return trimmed;
  }
};

Page<PetEditPageData, PetEditPageCustom>({
  choosePhoto() {
    chooseCompressedImages({
      count: 1,
      onSelect: (paths) => {
        const path = paths[0];

        if (path) {
          this.uploadedImageCache = undefined;
          this.setData({
            hasCustomImage: true,
            imageChanged: true,
            imagePath: path,
            imagePreview: path,
            submitError: "",
          });
          this.syncDirtyState();
        }
      },
      onUnsupported: () => {
        void wx.showToast({
          icon: "none",
          title: "当前微信版本不支持选择图片",
        });
      },
      sourceType: ["album", "camera"],
    });
  },

  clearFocus() {
    if (this.data.focusField !== "") {
      this.setData({ focusField: "" });
    }
  },

  data: {
    age: "",
    agePresets: AGE_PRESETS,
    breed: "",
    breedPresets: getBreedPresets("猫"),
    canRetryLoad: true,
    error: "",
    flagOptions: buildFlagOptions(),
    focusField: "",
    hasCustomImage: false,
    imageChanged: false,
    imagePath: "",
    imagePreview: "",
    isDirty: false,
    isEditMode: false,
    loading: false,
    name: "",
    nameError: "",
    note: "",
    pageTitle: "新建毛孩子名片",
    petId: "",
    selectedFlags: [],
    skyline: createSkylineShellDefaults(),
    species: "猫",
    submitError: "",
    submitting: false,
  },

  focusAge() {
    this.setData({ focusField: "age" });
  },

  focusBreed() {
    this.setData({ focusField: "breed" });
  },

  async loadPet(petId: string) {
    const seq = (this.loadSeq ?? 0) + 1;
    this.loadSeq = seq;
    this.setData({ canRetryLoad: true, error: "", loading: true });

    try {
      const pet = await requestData(
        `/v1/pets/${encodeURIComponent(petId)}`,
        parsePetRecord,
      );

      if (this.loadSeq !== seq) {
        return;
      }

      const flagOptions = buildFlagOptions(pet.flags);
      const selectedFlags = flagOptions
        .filter((item) => item.selected)
        .map((item) => item.value);
      const hasCustomImage = !isDefaultPetImage(pet.image);
      const imagePreview = mediaUrl(pet.image);

      this.initialSnapshot = {
        age: pet.age,
        breed: pet.breed,
        imageChanged: false,
        name: pet.name,
        note: pet.note,
        selectedFlags,
        species: pet.species,
      };
      this.nameTouched = false;
      this.uploadedImageCache = undefined;

      this.setData({
        age: pet.age,
        breed: pet.breed,
        breedPresets: getBreedPresets(pet.species),
        canRetryLoad: true,
        error: "",
        flagOptions,
        focusField: "",
        hasCustomImage,
        imageChanged: false,
        imagePath: "",
        imagePreview,
        isDirty: false,
        loading: false,
        name: pet.name,
        nameError: "",
        note: pet.note,
        selectedFlags,
        species: pet.species,
        submitError: "",
      });

      if (this.unloadGuardActive) {
        disableAlertBeforeUnload();
        this.unloadGuardActive = false;
      }
    } catch (error) {
      if (this.loadSeq !== seq) {
        return;
      }

      const statusCode = getErrorStatusCode(error);
      const canRetryLoad = statusCode !== 403 && statusCode !== 404;
      const message = getErrorMessage(error, "宠物名片加载失败，请稍后重试");
      this.setData({
        canRetryLoad,
        error: message,
        loading: false,
      });
    }
  },

  navigateBackOrHome() {
    const pages = getCurrentPages();

    if (pages.length > 1) {
      void wx.navigateBack();
    } else {
      void wx.reLaunch({ url: "/pages/owner/me/index" });
    }
  },

  onAgeInput(event) {
    this.setData({ age: event.detail.value, submitError: "" });
    this.syncDirtyState();
  },

  onBreedInput(event) {
    this.setData({ breed: event.detail.value, submitError: "" });
    this.syncDirtyState();
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    const petId = decodePetId(options.id);

    if (petId) {
      this.setData({
        canRetryLoad: true,
        error: "",
        isEditMode: true,
        loading: true,
        pageTitle: "编辑毛孩子名片",
        petId,
      });
      void this.loadPet(petId);
      return;
    }

    this.initialSnapshot = createEmptySnapshot();
    this.setData({
      isEditMode: false,
      loading: false,
      pageTitle: "新建毛孩子名片",
      petId: "",
    });
  },

  onNameBlur() {
    this.clearFocus();

    if (this.data.nameError || this.data.isEditMode) {
      this.nameTouched = true;
      this.setData({ nameError: validatePetName(this.data.name) });
    }
  },

  onNameInput(event) {
    const name = event.detail.value;
    const nextNameError =
      this.data.nameError || this.nameTouched ? validatePetName(name) : "";
    this.setData({
      name,
      nameError: nextNameError,
      submitError: "",
    });
    this.syncDirtyState();
  },

  onNavBack() {
    if (this.data.submitting) {
      return;
    }

    if (!this.data.isDirty) {
      this.navigateBackOrHome();
      return;
    }

    wx.showModal({
      cancelText: "继续编辑",
      confirmColor: getModalConfirmColor("warm"),
      confirmText: "放弃离开",
      content: "当前填写的修改尚未保存，确定放弃并返回吗？",
      success: (result) => {
        if (result.confirm) {
          if (this.unloadGuardActive) {
            disableAlertBeforeUnload();
            this.unloadGuardActive = false;
          }

          this.navigateBackOrHome();
        }
      },
      title: "放弃未保存的修改？",
    });
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value, submitError: "" });
    this.syncDirtyState();
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);

    if (this.backTimer !== undefined) {
      clearTimeout(this.backTimer);
      this.backTimer = undefined;
    }

    if (this.unloadGuardActive) {
      disableAlertBeforeUnload();
      this.unloadGuardActive = false;
    }
  },

  pickAge(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "";
    this.setData({
      age: this.data.age === value ? "" : value,
      submitError: "",
    });
    this.syncDirtyState();
  },

  pickBreed(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "";
    this.setData({
      breed: this.data.breed === value ? "" : value,
      submitError: "",
    });
    this.syncDirtyState();
  },

  retryLoad() {
    if (!this.data.petId) {
      return;
    }

    void this.loadPet(this.data.petId);
  },

  selectSpecies(event) {
    const nextSpecies = normalizePetSpecies(event.currentTarget.dataset.value);

    if (nextSpecies === this.data.species) {
      return;
    }

    tapFeedback();
    const nextImagePreview =
      this.data.isEditMode &&
      !this.data.imageChanged &&
      !this.data.hasCustomImage
        ? getDefaultPetImage(nextSpecies)
        : this.data.imagePreview;

    this.setData({
      breedPresets: getBreedPresets(nextSpecies),
      imagePreview: nextImagePreview,
      species: nextSpecies,
      submitError: "",
    });
    this.syncDirtyState();
  },

  async submit() {
    if (this.data.submitting || this.data.loading) {
      return;
    }

    const nameError = validatePetName(this.data.name);

    if (nameError) {
      this.nameTouched = true;
      this.setData({ nameError });
      void wx.showToast({ icon: "none", title: nameError });
      return;
    }

    const trimmedName = this.data.name.trim();
    this.setData({ nameError: "", submitError: "", submitting: true });

    try {
      let uploadedImage: string | undefined;

      if (this.data.imageChanged && this.data.imagePath) {
        if (this.uploadedImageCache?.localPath === this.data.imagePath) {
          uploadedImage = this.uploadedImageCache.remotePath;
        } else {
          const uploaded = await upload(this.data.imagePath);
          uploadedImage = uploaded.path;
          this.uploadedImageCache = {
            localPath: this.data.imagePath,
            remotePath: uploaded.path,
          };
        }
      }

      if (this.data.isEditMode) {
        await requestData(
          `/v1/pets/${encodeURIComponent(this.data.petId)}`,
          parsePetRecord,
          {
            data: {
              age: this.data.age,
              breed: this.data.breed,
              flags: this.data.selectedFlags,
              ...(uploadedImage !== undefined ? { image: uploadedImage } : {}),
              name: trimmedName,
              note: this.data.note,
              species: this.data.species,
            },
            method: "POST",
          },
        );
      } else {
        await requestData("/v1/pets", parsePetRecord, {
          data: {
            age: this.data.age,
            breed: this.data.breed,
            flags: this.data.selectedFlags,
            image: uploadedImage ?? "",
            name: trimmedName,
            note: this.data.note,
            species: this.data.species,
          },
          method: "POST",
        });
      }

      if (this.unloadGuardActive) {
        disableAlertBeforeUnload();
        this.unloadGuardActive = false;
      }

      this.setData({ isDirty: false });
      tapFeedback();
      void wx.showToast({
        icon: "success",
        title: this.data.isEditMode ? "毛孩子名片已更新" : "毛孩子名片已保存",
      });
      this.backTimer = setTimeout(() => {
        this.backTimer = undefined;
        this.navigateBackOrHome();
      }, 500);
    } catch (error) {
      const message = getErrorMessage(error, "保存失败，请稍后重试");
      this.setData({ submitError: message, submitting: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  syncDirtyState() {
    const baseline = this.initialSnapshot ?? createEmptySnapshot();
    const isDirty = hasPetFormChanges(baseline, {
      age: this.data.age,
      breed: this.data.breed,
      imageChanged: this.data.imageChanged,
      name: this.data.name,
      note: this.data.note,
      selectedFlags: this.data.selectedFlags,
      species: this.data.species,
    });

    if (isDirty !== this.data.isDirty) {
      this.setData({ isDirty });
    }

    if (isDirty && !this.unloadGuardActive) {
      enableAlertBeforeUnload(UNSAVED_LEAVE_MESSAGE);
      this.unloadGuardActive = true;
    } else if (!isDirty && this.unloadGuardActive) {
      disableAlertBeforeUnload();
      this.unloadGuardActive = false;
    }
  },

  toggleFlag(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    const flagOptions = this.data.flagOptions.map((item) =>
      item.value === value ? { ...item, selected: !item.selected } : item,
    );
    this.setData({
      flagOptions,
      selectedFlags: flagOptions
        .filter((item) => item.selected)
        .map((item) => item.value),
      submitError: "",
    });
    this.syncDirtyState();
  },
});
