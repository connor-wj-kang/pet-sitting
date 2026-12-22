import type {
  ClientPetInput,
  PetSpecies,
  SitterClient,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  createScheduleClient,
  deleteScheduleClient,
  updateScheduleClient,
  uploadSchedulePhoto,
} from "../../../utils/v2/api.js";
import {
  applyClientCreated,
  applyClientDeleted,
  applyClientSaved,
  bindModalShell,
  chooseLocationPoi,
  createModalPageData,
  createModalPageRuntime,
  getClientById,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  validateClientInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type ClientEditFormState = {
  accessCode: string;
  accessCodePlaceholder: string;
  accessHint: string;
  accessSectionOpen: boolean;
  avatarLoadFailed: boolean;
  canSave: boolean;
  checklistText: string;
  compound: string;
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: ConfirmActionMode;
  defaultRateYuanText: string;
  hasLocation: boolean;
  isDirty: boolean;
  isEditMode: boolean;
  owner: string;
  petDrafts: EditablePetDraft[];
  phone: string;
  photoUrl: string;
  saving: boolean;
  selectAfterCreate: boolean;
  showAccessCode: boolean;
  unit: string;
  uploadingPhoto: boolean;
  vet: string;
};

type ClientEditPageData = ClientEditFormState &
  ReturnType<typeof createModalPageData> & {
    notFound: boolean;
  };

type ClientEditPageInstance = {
  data: ClientEditPageData;
  setData: (patch: Partial<ClientEditPageData>) => void;
};

type ClientEditRuntime = {
  clientId: string;
  editingClientId: string;
  latitude: null | number;
  longitude: null | number;
  nested: boolean;
  photoPath: string;
  prefillOwner: string;
  selectAfterCreate: boolean;
  shell: null | ReturnType<typeof bindModalShell>;
};

type ClientTextFieldKey =
  | "accessCode"
  | "accessHint"
  | "checklistText"
  | "compound"
  | "defaultRateYuanText"
  | "owner"
  | "phone"
  | "unit"
  | "vet";

type ConfirmActionMode = "" | "delete" | "discard";

type EditablePetDraft = {
  breed: string;
  id?: string;
  key: string;
  name: string;
  species: PetSpecies;
};

const EMPTY_CONFIRM_SHEET: {
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: ConfirmActionMode;
} = {
  confirmLabel: "",
  confirmMessage: "",
  confirmMode: "",
};

const UNSAVED_EXIT_MESSAGE = "当前有未保存的客户资料修改，确定离开吗？";

const isClientTextFieldKey = (value: string): value is ClientTextFieldKey =>
  value === "accessCode" ||
  value === "accessHint" ||
  value === "checklistText" ||
  value === "compound" ||
  value === "defaultRateYuanText" ||
  value === "owner" ||
  value === "phone" ||
  value === "unit" ||
  value === "vet";

const isValidIndex = (index: number, length: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < length;

const canSaveClient = (
  owner: string,
  petDrafts: readonly EditablePetDraft[],
): boolean =>
  owner.trim().length > 0 &&
  petDrafts.some((pet) => pet.name.trim().length > 0);

const clientEditRuntimes = createModalPageRuntime<ClientEditRuntime>(() => ({
  clientId: "",
  editingClientId: "",
  latitude: null,
  longitude: null,
  nested: false,
  photoPath: "",
  prefillOwner: "",
  selectAfterCreate: false,
  shell: null,
}));

const setExitGuard = (page: ClientEditPageInstance, enabled: boolean): void => {
  clientEditRuntimes
    .peek(page)
    ?.shell?.setExitAlert(enabled, UNSAVED_EXIT_MESSAGE);
};

const showToast = (page: ClientEditPageInstance, message: string): void => {
  clientEditRuntimes.peek(page)?.shell?.showToast(message);
};

const createClientEditForm = (
  client: null | SitterClient = null,
  prefillOwner = "",
): ClientEditFormState => {
  const petDrafts: EditablePetDraft[] =
    client && client.pets.length > 0
      ? client.pets.map((pet, index) => ({
          breed: pet.breed,
          id: pet.id,
          key: pet.id || `e_${String(index)}`,
          name: pet.name,
          species: pet.species,
        }))
      : [
          {
            breed: "",
            key: `n_${String(Date.now())}`,
            name: "",
            species: "cat",
          },
        ];
  const owner = client?.owner ?? prefillOwner;

  return {
    ...EMPTY_CONFIRM_SHEET,
    accessCode: "",
    accessCodePlaceholder: client?.hasAccessCode
      ? "已加密保存，留空则保持不变"
      : "输入门禁密码或取钥匙说明",
    accessHint: client?.accessHint ?? "",
    accessSectionOpen: Boolean(client),
    avatarLoadFailed: false,
    canSave: canSaveClient(owner, petDrafts),
    checklistText: client ? client.defaultChecklist.join("\n") : "",
    compound: client?.compound ?? "",
    defaultRateYuanText: client
      ? formatYuan(client.defaultRateFen || 6800)
      : "68",
    hasLocation: client !== null && client.latitude !== null,
    isDirty: false,
    isEditMode: Boolean(client),
    owner,
    petDrafts,
    phone: client?.phone ?? "",
    photoUrl: client?.photoUrl ?? "",
    saving: false,
    selectAfterCreate: false,
    showAccessCode: false,
    unit: client?.unit ?? "",
    uploadingPhoto: false,
    vet: client?.vet ?? "",
  };
};

const updatePetDrafts = (
  page: ClientEditPageInstance,
  petDrafts: EditablePetDraft[],
): void => {
  setExitGuard(page, true);
  page.setData({
    canSave: canSaveClient(page.data.owner, petDrafts),
    isDirty: true,
    petDrafts,
  });
};

const initForm = (page: ClientEditPageInstance): void => {
  const runtime = clientEditRuntimes.get(page);
  const clientId = runtime.clientId;
  setExitGuard(page, false);
  const client = clientId ? getClientById(clientId) : null;

  if (!clientId || client) {
    runtime.editingClientId = client?.id ?? "";
    runtime.photoPath = client?.photoPath ?? "";
    runtime.latitude = client ? client.latitude : null;
    runtime.longitude = client ? client.longitude : null;
    page.setData({
      ...createClientEditForm(client, clientId ? "" : runtime.prefillOwner),
      loadError: "",
      loading: false,
      notFound: false,
      selectAfterCreate: runtime.selectAfterCreate,
    });
  } else {
    runtime.editingClientId = "";
    runtime.photoPath = "";
    runtime.latitude = null;
    runtime.longitude = null;
    page.setData({
      isEditMode: true,
      loadError: "",
      loading: false,
      notFound: true,
      selectAfterCreate: false,
    });
  }
};

const boot = (page: ClientEditPageInstance): void => {
  page.setData({ notFound: false });
  void clientEditRuntimes
    .peek(page)
    ?.shell?.runBoot("加载客户资料失败，请重试", () => {
      initForm(page);
    });
};

const initialClientEditData: ClientEditPageData = {
  ...createModalPageData(),
  ...createClientEditForm(),
  notFound: false,
};

Page({
  data: initialClientEditData,

  onAddPet() {
    tapFeedback();
    const petDrafts = this.data.petDrafts;
    updatePetDrafts(this, [
      ...petDrafts,
      {
        breed: "",
        key: `p_${String(Date.now())}_${String(petDrafts.length)}`,
        name: "",
        species: petDrafts[petDrafts.length - 1]?.species ?? "cat",
      },
    ]);
  },

  onAvatarError() {
    if (!this.data.avatarLoadFailed) {
      this.setData({ avatarLoadFailed: true });
    }
  },

  onChooseLocation() {
    tapFeedback();
    chooseLocationPoi({
      errorMessage: "选择位置失败，请检查定位权限",
      onError: (message) => {
        if (clientEditRuntimes.has(this)) {
          showToast(this, message);
        }
      },
      onSelect: (poi) => {
        const runtime = clientEditRuntimes.peek(this);

        if (!runtime) {
          return;
        }

        runtime.latitude = poi.latitude;
        runtime.longitude = poi.longitude;
        setExitGuard(this, true);
        this.setData({
          compound: (poi.name || poi.address).trim() || this.data.compound,
          hasLocation: true,
          isDirty: true,
        });
      },
    });
  },

  onClose() {
    if (this.data.saving) {
      return;
    }

    tapFeedback();

    if (this.data.isDirty) {
      this.setData({
        confirmLabel: "放弃修改",
        confirmMessage: "放弃未保存的客户资料修改？",
        confirmMode: "discard",
      });
    } else {
      navigateBackModal(1);
    }
  },

  async onConfirmAction(event: { type: string }) {
    const data = this.data;
    const mode = data.confirmMode;
    this.setData(EMPTY_CONFIRM_SHEET);

    if (event.type !== "confirm") {
      return;
    }

    if (mode === "discard") {
      setExitGuard(this, false);
      this.setData({ isDirty: false });
      navigateBackModal(1);
    } else if (mode === "delete") {
      const runtime = clientEditRuntimes.peek(this);
      const editingClientId = runtime?.editingClientId ?? "";

      if (!editingClientId) {
        return;
      }

      const nested = runtime?.nested ?? false;
      this.setData({ saving: true });

      try {
        const response = await deleteScheduleClient(editingClientId);

        if (clientEditRuntimes.has(this)) {
          setExitGuard(this, false);
          this.setData({ isDirty: false, saving: false });
        }

        applyClientDeleted({
          deletedClientId: response.deletedClientId || editingClientId,
          owner: data.owner.trim(),
          removedTripIds: response.removedTripIds,
          removedVisitIds: response.removedVisitIds,
        });

        if (clientEditRuntimes.has(this)) {
          navigateBackModal(nested ? 2 : 1);
        }
      } catch (error) {
        if (clientEditRuntimes.has(this)) {
          this.setData({ saving: false });
          showToast(this, getErrorMessage(error, "删除客户失败，请重试"));
        }
      }
    }
  },

  onFieldInput(event: {
    currentTarget: { dataset: { field?: string } };
    detail: { value: string };
  }) {
    const field = event.currentTarget.dataset.field ?? "";

    if (!isClientTextFieldKey(field)) {
      return;
    }

    const value = event.detail.value;
    setExitGuard(this, true);

    if (field === "owner") {
      this.setData({
        canSave: canSaveClient(value, this.data.petDrafts),
        isDirty: true,
        owner: value,
      });
      return;
    }

    if (field === "compound") {
      const runtime = clientEditRuntimes.get(this);
      runtime.latitude = null;
      runtime.longitude = null;
      this.setData({
        compound: value,
        hasLocation: false,
        isDirty: true,
      });
      return;
    }

    this.setData({ [field]: value, isDirty: true });
  },

  onLoad(options) {
    const runtime = clientEditRuntimes.get(this);
    runtime.clientId = safeDecodeParam(options.id);
    runtime.nested = options.nested === "1";
    runtime.selectAfterCreate = !runtime.clientId && options.pick === "1";
    runtime.prefillOwner = runtime.clientId
      ? ""
      : safeDecodeParam(options.owner);
    runtime.shell?.unbind();
    runtime.shell = bindModalShell(this);

    if (!runtime.clientId || getScheduleSnapshot().loaded) {
      initForm(this);
    } else {
      this.setData({ isEditMode: true, selectAfterCreate: false });
      boot(this);
    }
  },

  onPetFieldInput(event: {
    currentTarget: { dataset: { field?: string; index?: number | string } };
    detail: { value: string };
  }) {
    const field = event.currentTarget.dataset.field ?? "";
    const index = Number(event.currentTarget.dataset.index);

    if (
      (field !== "name" && field !== "breed") ||
      !isValidIndex(index, this.data.petDrafts.length)
    ) {
      return;
    }

    const value = event.detail.value;
    updatePetDrafts(
      this,
      this.data.petDrafts.map((pet, currentIndex) =>
        currentIndex === index ? { ...pet, [field]: value } : pet,
      ),
    );
  },

  onReady() {
    clientEditRuntimes.peek(this)?.shell?.sync();
  },

  onRemovePet(event: {
    currentTarget: { dataset: { index?: number | string } };
  }) {
    const index = Number(event.currentTarget.dataset.index);
    const petDrafts = this.data.petDrafts;

    if (!isValidIndex(index, petDrafts.length) || petDrafts.length <= 1) {
      return;
    }

    tapFeedback();
    updatePetDrafts(
      this,
      petDrafts.filter((_, currentIndex) => currentIndex !== index),
    );
  },

  onRemovePhoto() {
    if (this.data.uploadingPhoto || !this.data.photoUrl) {
      return;
    }

    tapFeedback();
    const runtime = clientEditRuntimes.get(this);
    runtime.photoPath = "";
    setExitGuard(this, true);
    this.setData({ avatarLoadFailed: false, isDirty: true, photoUrl: "" });
  },

  onRequestDelete() {
    const data = this.data;
    const editingClientId =
      clientEditRuntimes.peek(this)?.editingClientId ?? "";

    if (!data.isEditMode || !editingClientId || data.saving) {
      return;
    }

    tapFeedback();
    const owner = data.owner.trim() || "该客户";
    const upcomingCount = getScheduleSnapshot().visits.filter(
      (visit) => visit.clientId === editingClientId && visit.status !== "done",
    ).length;
    this.setData({
      confirmLabel: "删除客户",
      confirmMessage:
        upcomingCount > 0
          ? `删除「${owner}」并移除 ${String(upcomingCount)} 条待上门记录？已完成历史保留。`
          : `确定删除客户「${owner}」？未完成安排将一并移除，已完成历史保留。`,
      confirmMode: "delete",
    });
  },

  onRetry() {
    tapFeedback();
    boot(this);
  },

  async onSave() {
    const data = this.data;

    if (data.saving || data.uploadingPhoto || data.loading || data.notFound) {
      return;
    }

    const runtime = clientEditRuntimes.get(this);
    const owner = data.owner.trim();
    const pets: ClientPetInput[] = data.petDrafts
      .filter((pet) => pet.name.trim().length > 0)
      .map((pet) => ({
        ...(pet.breed.trim() ? { breed: pet.breed.trim() } : {}),
        ...(pet.id ? { id: pet.id } : {}),
        name: pet.name.trim(),
        species: pet.species,
      }));
    const isCat = (pets[0]?.species ?? "cat") === "cat";
    const defaultRateFen =
      yuanToFen(data.defaultRateYuanText) || (isCat ? 6800 : 8800);
    const validation = validateClientInput({
      defaultRateFen,
      owner,
      pets,
      phone: data.phone,
    });

    if (!validation.valid) {
      showToast(this, validation.error);
      return;
    }

    const checklistLines = data.checklistText
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const accessCode = data.accessCode.trim();
    const basePayload = {
      ...(accessCode ? { accessCode } : {}),
      accessHint: data.accessHint.trim(),
      compound: data.compound.trim(),
      defaultChecklist:
        checklistLines.length > 0
          ? checklistLines
          : data.isEditMode
            ? []
            : isCat
              ? ["喂粮换水", "铲猫砂", "拍视频反馈"]
              : ["遛弯30分钟", "换水擦爪", "拍视频反馈"],
      defaultRateFen,
      latitude: runtime.latitude,
      longitude: runtime.longitude,
      owner,
      pets,
      phone: data.phone.trim(),
      photoPath: runtime.photoPath || null,
      unit: data.unit.trim(),
      vet: data.vet.trim(),
    };

    const { editingClientId, nested, selectAfterCreate } = runtime;
    tapFeedback();
    this.setData({ saving: true });

    try {
      const isEdit = Boolean(data.isEditMode && editingClientId);
      let savedClient: SitterClient;
      let updatedVisitIds: string[] = [];

      if (isEdit) {
        const updated = await updateScheduleClient(
          editingClientId,
          basePayload,
        );
        savedClient = updated.client;
        updatedVisitIds = updated.updatedVisitIds;
      } else {
        savedClient = await createScheduleClient({
          ...basePayload,
          lastService: isCat ? "上门喂猫" : "上门遛狗",
        });
      }

      if (clientEditRuntimes.has(this)) {
        setExitGuard(this, false);
        this.setData({ isDirty: false, saving: false });
      }

      if (!isEdit && selectAfterCreate) {
        applyClientCreated(savedClient, { selectForBooking: true });
      } else {
        applyClientSaved({
          client: savedClient,
          isEdit,
          showProfileToast: isEdit && nested,
          updatedVisitIds,
        });
      }

      if (clientEditRuntimes.has(this)) {
        navigateBackModal(1);
      }
    } catch (error) {
      if (clientEditRuntimes.has(this)) {
        this.setData({ saving: false });
        showToast(this, getErrorMessage(error, "保存客户资料失败，请重试"));
      }
    }
  },

  onSelectSpecies(event: {
    currentTarget: { dataset: { index?: number | string; species?: string } };
  }) {
    const index = Number(event.currentTarget.dataset.index);

    if (!isValidIndex(index, this.data.petDrafts.length)) {
      return;
    }

    const species: PetSpecies =
      event.currentTarget.dataset.species === "dog" ? "dog" : "cat";
    tapFeedback();
    updatePetDrafts(
      this,
      this.data.petDrafts.map((pet, currentIndex) =>
        currentIndex === index ? { ...pet, species } : pet,
      ),
    );
  },

  onShareIntake() {
    tapFeedback();
    navigateToModalPage("/pages/v2/share/index?kind=intake&nested=1", {
      nested: true,
    });
  },

  onShow() {
    clientEditRuntimes.peek(this)?.shell?.onShow();
  },

  onToastDismiss() {
    clientEditRuntimes.peek(this)?.shell?.dismissToast();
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
    const runtime = clientEditRuntimes.peek(this);

    if (runtime) {
      runtime.shell?.unbind();
      clientEditRuntimes.delete(this);
    }
  },

  onUploadPhoto() {
    if (this.data.uploadingPhoto) {
      return;
    }

    tapFeedback();
    chooseCompressedImages({
      count: 1,
      onSelect: ([filePath]) => {
        if (!filePath) {
          return;
        }

        void (async () => {
          this.setData({ uploadingPhoto: true });

          try {
            const uploaded = await uploadSchedulePhoto(filePath);
            const runtime = clientEditRuntimes.peek(this);

            if (runtime) {
              runtime.photoPath = uploaded.path;
              setExitGuard(this, true);
              this.setData({
                avatarLoadFailed: false,
                isDirty: true,
                photoUrl: uploaded.url,
                uploadingPhoto: false,
              });
            }
          } catch (error) {
            if (clientEditRuntimes.has(this)) {
              this.setData({ uploadingPhoto: false });
              showToast(this, getErrorMessage(error, "头像上传失败，请重试"));
            }
          }
        })();
      },
      onUnsupported: () => {
        showToast(this, "当前环境暂不支持选择照片");
      },
      sourceType: ["album", "camera"],
    });
  },
});
