import type { PetSpecies, SitterClient } from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import { fetchClientAccess } from "../../../utils/v2/api.js";
import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  bindModalShell,
  consumePendingModalToast,
  createModalPageData,
  createModalPageRuntime,
  getClientById,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  openLocationOrCopyAddress,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuanLabel,
  sortVisitsChronologically,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type ClientProfilePageData = ReturnType<typeof createModalPageData> & {
  accessCode: string;
  accessHint: string;
  accessLoading: boolean;
  accessRevealed: boolean;
  addressText: string;
  client: null | SitterClient;
  defaultRateLabel: string;
  petRows: ProfilePetRow[];
  primarySpecies: PetSpecies;
  upcomingTotalCount: number;
  upcomingVisits: ProfileUpcomingVisit[];
};

type ClientProfilePageInstance = {
  data: ClientProfilePageData;
  setData: (patch: Partial<ClientProfilePageData>) => void;
};

type ClientProfileRuntime = {
  accessRequestId: number;
  clientId: string;
  shell: null | ReturnType<typeof bindModalShell>;
  unsubscribe: (() => void) | null;
};

type ProfilePetRow = {
  id: string;
  name: string;
  species: PetSpecies;
  subtitle: string;
};

type ProfileUpcomingVisit = {
  dateLabel: string;
  id: string;
  pet: string;
  service: string;
  startTime: string;
};

const INITIAL_ACCESS_STATE = {
  accessCode: "",
  accessLoading: false,
  accessRevealed: false,
};

const clientProfileRuntimes = createModalPageRuntime<ClientProfileRuntime>(
  () => ({
    accessRequestId: 0,
    clientId: "",
    shell: null,
    unsubscribe: null,
  }),
);

const nextAccessRequestId = (page: object): number => {
  const runtime = clientProfileRuntimes.get(page);
  runtime.accessRequestId += 1;

  return runtime.accessRequestId;
};

const copyTextWithToast = (
  page: ClientProfilePageInstance,
  data: string,
  successMessage: string,
  failMessage: string,
): void => {
  const show = (message: string) => {
    clientProfileRuntimes.peek(page)?.shell?.showToast(message);
  };

  if (!data) {
    show(failMessage);
    return;
  }

  void wx.setClipboardData({
    data,
    fail: () => {
      show(failMessage);
    },
    success: () => {
      show(successMessage);
    },
  });
};

const syncClientProfile = (
  page: ClientProfilePageInstance,
  resetAccess: boolean,
): void => {
  const client = getClientById(clientProfileRuntimes.get(page).clientId);

  if (!client) {
    nextAccessRequestId(page);
    page.setData({
      ...INITIAL_ACCESS_STATE,
      client: null,
      petRows: [],
      upcomingTotalCount: 0,
      upcomingVisits: [],
    });
    return;
  }

  if (resetAccess) {
    nextAccessRequestId(page);
  }

  const upcoming = sortVisitsChronologically(
    getScheduleSnapshot().visits.filter(
      (visit) => visit.clientId === client.id && visit.status !== "done",
    ),
  );
  page.setData({
    ...(resetAccess ? INITIAL_ACCESS_STATE : {}),
    accessHint: client.accessHint || "入户方式待补充",
    addressText: `${client.compound} ${client.unit}`.trim() || "未填写地址",
    client,
    defaultRateLabel: formatYuanLabel(client.defaultRateFen),
    petRows: client.pets.map((pet, index) => ({
      id: pet.id || `p_${String(index)}`,
      name: pet.name,
      species: pet.species,
      subtitle: pet.breed || (pet.species === "cat" ? "猫咪" : "狗狗"),
    })),
    primarySpecies: client.pets[0]?.species ?? "cat",
    upcomingTotalCount: upcoming.length,
    upcomingVisits: upcoming.slice(0, 6).map((visit) => ({
      dateLabel: formatCnDate(visit.date),
      id: visit.id,
      pet: visit.pet,
      service: visit.service,
      startTime: visit.start,
    })),
  });
};

const toggleAccessCode = async (
  page: ClientProfilePageInstance,
  clientId: string,
): Promise<void> => {
  const data = page.data;

  if (data.accessLoading) {
    return;
  }

  if (data.accessRevealed) {
    nextAccessRequestId(page);
    page.setData({ accessCode: "", accessRevealed: false });
    return;
  }

  const requestId = nextAccessRequestId(page);
  page.setData({ accessLoading: true });

  try {
    const secret = await fetchClientAccess(clientId);
    const runtime = clientProfileRuntimes.peek(page);

    if (runtime?.accessRequestId === requestId) {
      page.setData({
        accessCode: secret.accessCode,
        accessHint: secret.accessHint || data.accessHint,
        accessLoading: false,
        accessRevealed: true,
      });
    }
  } catch (error) {
    const runtime = clientProfileRuntimes.peek(page);

    if (runtime?.accessRequestId === requestId) {
      page.setData({ accessLoading: false });
      runtime.shell?.showToast(getErrorMessage(error, "读取门禁信息失败"));
    }
  }
};

const boot = (page: ClientProfilePageInstance): void => {
  void clientProfileRuntimes
    .peek(page)
    ?.shell?.runBoot("加载客户档案失败，请重试", () => {
      syncClientProfile(page, true);
    });
};

const initialClientProfileData: ClientProfilePageData = {
  ...createModalPageData(),
  ...INITIAL_ACCESS_STATE,
  accessHint: "",
  addressText: "",
  client: null,
  defaultRateLabel: "¥68",
  petRows: [],
  primarySpecies: "cat",
  upcomingTotalCount: 0,
  upcomingVisits: [],
};

Page({
  data: initialClientProfileData,

  onClose() {
    tapFeedback();
    navigateBackModal(1);
  },

  onCopyPhone() {
    const client = this.data.client;

    if (!client) {
      return;
    }

    tapFeedback();
    copyTextWithToast(
      this,
      client.phone.trim(),
      "已复制联系方式",
      "复制联系方式失败",
    );
  },

  onEdit() {
    const client = this.data.client;

    if (client) {
      tapFeedback();
      navigateToModalPage(
        `/pages/v2/client-edit/index?id=${encodeURIComponent(client.id)}&nested=1`,
        { nested: true },
      );
    }
  },

  onLoad(options) {
    const runtime = clientProfileRuntimes.get(this);
    runtime.clientId = safeDecodeParam(options.id);
    runtime.shell?.unbind();
    runtime.shell = bindModalShell(this);
    runtime.unsubscribe?.();
    runtime.unsubscribe = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncClientProfile(this, false);
      }
    });

    if (getScheduleSnapshot().loaded) {
      syncClientProfile(this, true);
    } else if (runtime.clientId) {
      boot(this);
    }
  },

  onNavigateLocation() {
    const client = this.data.client;

    if (!client) {
      return;
    }

    tapFeedback();
    openLocationOrCopyAddress({
      address: `${client.compound} ${client.unit}`.trim(),
      latitude: client.latitude,
      longitude: client.longitude,
      name: client.compound || client.owner,
      onToast: (message) => {
        clientProfileRuntimes.peek(this)?.shell?.showToast(message);
      },
    });
  },

  onOpenVisit(event: { currentTarget: { dataset: { id?: string } } }) {
    const visitId = event.currentTarget.dataset.id ?? "";

    if (!this.data.client || !visitId) {
      return;
    }

    tapFeedback();
    navigateToModalPage(
      `/pages/v2/visit-detail/index?id=${encodeURIComponent(visitId)}&nested=1`,
      { nested: true },
    );
  },

  onQuickBook() {
    const client = this.data.client;

    if (!client) {
      return;
    }

    tapFeedback();
    navigateToModalPage(
      `/pages/v2/booking/index?clientId=${encodeURIComponent(client.id)}&nested=1`,
      { nested: true },
    );
  },

  onReady() {
    clientProfileRuntimes.peek(this)?.shell?.sync();
  },

  onRetry() {
    tapFeedback();
    boot(this);
  },

  onShow() {
    const runtime = clientProfileRuntimes.peek(this);
    runtime?.shell?.onShow();

    if (!this.data.loading && getScheduleSnapshot().loaded) {
      syncClientProfile(this, false);
    }

    const message = consumePendingModalToast();

    if (message) {
      runtime?.shell?.showToast(message);
    }
  },

  onToastDismiss() {
    clientProfileRuntimes.peek(this)?.shell?.dismissToast();
  },

  onToggleAccessCode() {
    const client = this.data.client;

    if (!client || this.data.accessLoading) {
      return;
    }

    tapFeedback();
    void toggleAccessCode(this, client.id);
  },

  onUnload() {
    const runtime = clientProfileRuntimes.peek(this);

    if (runtime) {
      runtime.accessRequestId += 1;
      runtime.shell?.unbind();
      runtime.unsubscribe?.();
      clientProfileRuntimes.delete(this);
    }
  },
});
