import type { AppInstance } from "../api.js";
import type { SkylinePageTarget, SkylineShellState } from "../skyline.js";
import type { AppTheme, ViewportMetrics } from "../wx-compat.js";
import type {
  BillingItem,
  SitterClient,
  SitterOfflineInvoice,
  SitterServiceRate,
  SitterSummary,
  SitterTrip,
  SitterVisit,
} from "./types.js";

import { getErrorMessage } from "../api.js";
import { bindSkylineShell, createSkylineShellDefaults } from "../skyline.js";
import {
  disableAlertBeforeUnload,
  enableAlertBeforeUnload,
  getNavBarMetrics,
  getPlatform,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
} from "../wx-compat.js";
import { fetchScheduleBootstrap } from "./api.js";
import { buildAllBillingItems } from "./schedule-helpers.js";

export type ChooseLocationPoiOptions = {
  errorMessage?: string;
  onError?: (message: string) => void;
  onSelect: (poi: ChosenLocationPoi) => void;
};

export type ModalHeaderLayout = {
  bodyStyle: string;
  footerStyle: string;
  grabberHeight: number;
  grabberStyle: string;
  headerRowStyle: string;
  isWide: boolean;
  scrollBodyStyle: string;
  shellTopStyle: string;
  showGrabber: boolean;
};

export type ModalNavigateOptions = {
  fullscreenDrag?: boolean;
  nested?: boolean;
  popGestureDirection?: "horizontal" | "multi" | "vertical";
};

export type ModalPageRuntimeStore<T> = {
  delete: (page: object) => void;
  get: (page: object) => T;
  has: (page: object) => boolean;
  peek: (page: object) => T | undefined;
};

export type ModalShellTarget = SkylinePageTarget & {
  data: { modalLayout: ModalHeaderLayout; skyline: SkylineShellState };
  setData: (patch: {
    loadError?: string;
    loading?: boolean;
    modalLayout?: ModalHeaderLayout;
    skyline?: SkylineShellState;
    toast?: { message: string; visible: boolean };
  }) => void;
};

export type OpenLocationOptions = {
  address: string;
  copiedMessage?: string;
  copyFailMessage?: string;
  emptyMessage?: string;
  latitude?: null | number;
  longitude?: null | number;
  name?: string;
  onToast: (message: string) => void;
  scale?: number;
};

export type V2ScheduleIntent =
  | {
      batchId: string;
      count: number;
      targetDate: string;
      type: "booking-created";
    }
  | {
      client: SitterClient;
      isEdit: boolean;
      type: "client-saved";
      updatedVisitIds: string[];
    }
  | {
      deletedClientId: string;
      hasSurvivingTrip: boolean;
      owner: string;
      type: "client-deleted";
    }
  | {
      deletedInvoiceId: string;
      owner: string;
      type: "offline-invoice-deleted";
    }
  | {
      invoice: SitterOfflineInvoice;
      type: "offline-invoice-created";
    }
  | { message: string; type: "toast" };

export type V2ScheduleSnapshot = {
  clients: SitterClient[];
  loaded: boolean;
  loadedAt: number;
  offlineInvoices: SitterOfflineInvoice[];
  services: SitterServiceRate[];
  sitter: null | SitterSummary;
  trips: SitterTrip[];
  version: number;
  visits: SitterVisit[];
};

type ChosenLocationPoi = {
  address: string;
  latitude: number;
  longitude: number;
  name: string;
};

const IOS_MODAL_BARRIER_COLOR = "rgba(20,17,15,0.88)";

const createEmptySnapshot = (): V2ScheduleSnapshot => ({
  clients: [],
  loaded: false,
  loadedAt: 0,
  offlineInvoices: [],
  services: [],
  sitter: null,
  trips: [],
  version: 0,
  visits: [],
});

let scheduleSnapshot = createEmptySnapshot();
let pendingIntents: V2ScheduleIntent[] = [];
let pendingModalToast = "";
let pendingBookingClientId = "";
const storeSubscribers = new Set<(snapshot: V2ScheduleSnapshot) => void>();

const isIosRuntime = (): boolean => getPlatform().toLowerCase() === "ios";

const computeGrabberHeight = (
  nav: Pick<
    ReturnType<typeof getNavBarMetrics>,
    "capsuleHeight" | "capsuleTop" | "statusBarHeight"
  >,
): number => {
  const capsuleBottom =
    Math.max(0, Math.round(nav.capsuleTop)) +
    Math.max(0, Math.round(nav.capsuleHeight));
  const capsuleOffsetFromStatusBar = Math.max(
    0,
    capsuleBottom - Math.max(0, Math.round(nav.statusBarHeight)),
  );

  return Math.min(48, Math.max(30, capsuleOffsetFromStatusBar + 4));
};

const isSameModalHeaderLayout = (
  left: ModalHeaderLayout,
  right: ModalHeaderLayout,
): boolean =>
  left.bodyStyle === right.bodyStyle &&
  left.footerStyle === right.footerStyle &&
  left.grabberHeight === right.grabberHeight &&
  left.grabberStyle === right.grabberStyle &&
  left.headerRowStyle === right.headerRowStyle &&
  left.isWide === right.isWide &&
  left.scrollBodyStyle === right.scrollBodyStyle &&
  left.shellTopStyle === right.shellTopStyle &&
  left.showGrabber === right.showGrabber;

export const upsertById = <T extends { id: string }>(
  items: readonly T[],
  item: null | T | undefined,
  prepend = false,
): T[] => {
  if (!item) {
    return items.slice();
  }

  const existingIndex = items.findIndex((entry) => entry.id === item.id);

  if (existingIndex < 0) {
    return prepend ? [item, ...items] : [...items, item];
  }

  return items.map((entry, index) => (index === existingIndex ? item : entry));
};

export const createModalPageRuntime = <T>(
  factory: () => T,
): ModalPageRuntimeStore<T> => {
  const runtimes = new WeakMap<object, T>();

  return {
    delete: (page) => {
      runtimes.delete(page);
    },
    get: (page) => {
      const existing = runtimes.get(page);

      if (existing !== undefined) {
        return existing;
      }

      const created = factory();
      runtimes.set(page, created);

      return created;
    },
    has: (page) => runtimes.has(page),
    peek: (page) => runtimes.get(page),
  };
};

export const openLocationOrCopyAddress = (
  options: OpenLocationOptions,
): void => {
  const trimmedAddress = options.address.trim();
  const copyAddress = (): void => {
    if (!trimmedAddress) {
      options.onToast(options.emptyMessage ?? "该客户暂未填写小区地址");
      return;
    }

    void wx.setClipboardData({
      data: trimmedAddress,
      fail: () => {
        options.onToast(options.copyFailMessage ?? "复制地址失败");
      },
      success: () => {
        options.onToast(
          options.copiedMessage ?? "已复制地址，可粘贴到地图导航",
        );
      },
    });
  };

  if (
    typeof options.latitude === "number" &&
    typeof options.longitude === "number"
  ) {
    void wx.openLocation({
      address: trimmedAddress,
      fail: copyAddress,
      latitude: options.latitude,
      longitude: options.longitude,
      name: options.name || trimmedAddress,
      ...(options.scale !== undefined ? { scale: options.scale } : {}),
    });
  } else {
    copyAddress();
  }
};

export const chooseLocationPoi = (options: ChooseLocationPoiOptions): void => {
  wx.chooseLocation({
    fail: (error) => {
      if (!error.errMsg.toLowerCase().includes("cancel")) {
        options.onError?.(
          options.errorMessage ?? "选择位置失败，请检查定位权限",
        );
      }
    },
    success: (result) => {
      options.onSelect({
        address: result.address || "",
        latitude: result.latitude,
        longitude: result.longitude,
        name: result.name || "",
      });
    },
  });
};

export const safeDecodeParam = (rawValue?: string): string => {
  if (!rawValue) {
    return "";
  }

  try {
    return decodeURIComponent(rawValue).trim();
  } catch {
    return rawValue.trim();
  }
};

export const buildModalNavigateOption = (
  url: string,
  options: ModalNavigateOptions = {},
): WechatMiniprogram.NavigateToOption => {
  const barrierColor =
    !options.nested && isIosRuntime() ? IOS_MODAL_BARRIER_COLOR : "";

  return {
    routeConfig: {
      ...(barrierColor ? { barrierColor } : {}),
      fullscreenDrag: options.fullscreenDrag ?? false,
      popGestureDirection: options.popGestureDirection ?? "multi",
    },
    routeType: options.nested
      ? "wx://cupertino-modal-inside"
      : "wx://cupertino-modal",
    url,
  };
};

export const navigateToModalPage = (
  url: string,
  options?: ModalNavigateOptions,
): void => {
  void wx.navigateTo(buildModalNavigateOption(url, options));
};

export const navigateBackModal = (
  delta = 1,
  fallbackUrl = "/pages/v2/schedule/index",
): void => {
  const pageCount =
    typeof getCurrentPages === "function" ? getCurrentPages().length : 0;

  if (pageCount > 1) {
    void wx.navigateBack({
      delta: Math.min(Math.max(1, Math.round(delta)), pageCount - 1),
    });
  } else {
    void wx.reLaunch({ url: fallbackUrl });
  }
};

export const computeModalHeaderLayout = (
  nav: Pick<
    ReturnType<typeof getNavBarMetrics>,
    "capsuleHeight" | "capsuleTop" | "statusBarHeight" | "totalHeight"
  >,
  viewport: Pick<
    ViewportMetrics,
    | "safeAreaBottom"
    | "safeAreaLeft"
    | "safeAreaRight"
    | "safeAreaTop"
    | "windowWidth"
  >,
  isSkyline: boolean,
): ModalHeaderLayout => {
  const isWide = viewport.windowWidth >= 600;
  const sideGutter = isWide ? 24 : 16;
  const safeBottom = Math.max(0, Math.round(viewport.safeAreaBottom));
  const leftPadding = Math.max(sideGutter, Math.round(viewport.safeAreaLeft));
  const rightPadding = Math.max(sideGutter, Math.round(viewport.safeAreaRight));
  const headerRowStyle = `padding-left:${String(leftPadding)}px;padding-right:${String(rightPadding)}px;`;
  const bodyStyle = `${headerRowStyle}padding-bottom:${String(24 + safeBottom)}px;`;
  const scrollBodyStyle = `${headerRowStyle}padding-bottom:20px;`;
  const footerStyle = `${headerRowStyle}padding-bottom:${String((isWide ? 18 : 16) + safeBottom)}px;`;
  const grabberHeight = isSkyline ? computeGrabberHeight(nav) : 0;

  return {
    bodyStyle,
    footerStyle,
    grabberHeight,
    grabberStyle: isSkyline ? `height:${String(grabberHeight)}px;` : "",
    headerRowStyle,
    isWide,
    scrollBodyStyle,
    shellTopStyle: isSkyline
      ? ""
      : `padding-top:${String(Math.max(Math.round(nav.totalHeight), Math.round(viewport.safeAreaTop)))}px;`,
    showGrabber: isSkyline,
  };
};

export const getModalHeaderLayout = (
  isSkyline = true,
  windowWidth?: number,
  windowHeight?: number,
): ModalHeaderLayout =>
  computeModalHeaderLayout(
    getNavBarMetrics(20, windowWidth),
    windowWidth !== undefined && windowHeight !== undefined
      ? getViewportMetrics({ windowHeight, windowWidth })
      : getViewportMetrics(),
    isSkyline,
  );

export const createModalPageData = () => {
  const skyline = createSkylineShellDefaults();

  return {
    loadError: "",
    loading: false,
    modalLayout: getModalHeaderLayout(),
    skyline,
    toast: { message: "", visible: false },
  };
};

export const getScheduleSnapshot = (): V2ScheduleSnapshot => scheduleSnapshot;

export const getClientById = (id: string): null | SitterClient =>
  id
    ? (scheduleSnapshot.clients.find((client) => client.id === id) ?? null)
    : null;

export const getVisitById = (id: string): null | SitterVisit =>
  id
    ? (scheduleSnapshot.visits.find((visit) => visit.id === id) ?? null)
    : null;

export const getTripById = (id: string): null | SitterTrip =>
  id ? (scheduleSnapshot.trips.find((trip) => trip.id === id) ?? null) : null;

export const getTripForVisit = (
  visit: null | SitterVisit,
): null | SitterTrip => (visit?.tripId ? getTripById(visit.tripId) : null);

export const getOfflineInvoiceById = (
  id: string,
): null | SitterOfflineInvoice =>
  id
    ? (scheduleSnapshot.offlineInvoices.find((invoice) => invoice.id === id) ??
      null)
    : null;

export const getBillingItemById = (
  id: string,
  kind: "" | "offline" | "trip" | "visit" = "",
): BillingItem | null => {
  if (!id) {
    return null;
  }

  return (
    buildAllBillingItems(
      scheduleSnapshot.visits,
      scheduleSnapshot.trips,
      scheduleSnapshot.offlineInvoices,
    ).find((item) => item.id === id && (!kind || item.kind === kind)) ?? null
  );
};

export const syncScheduleSnapshot = (
  patch: Partial<Omit<V2ScheduleSnapshot, "version">>,
): V2ScheduleSnapshot => {
  scheduleSnapshot = {
    ...scheduleSnapshot,
    ...patch,
    version: scheduleSnapshot.version + 1,
  };
  storeSubscribers.forEach((listener) => listener(scheduleSnapshot));

  return scheduleSnapshot;
};

export const ensureScheduleLoaded = async (): Promise<V2ScheduleSnapshot> => {
  await getApp<AppInstance>().ensureAuth();

  return syncScheduleSnapshot({
    ...(await fetchScheduleBootstrap()),
    loaded: true,
    loadedAt: Date.now(),
  });
};

export const bindModalShell = (target: ModalShellTarget) => {
  let toastTimer: null | ReturnType<typeof setTimeout> = null;
  let exitAlertEnabled = false;
  let alive = true;
  let bootRequestId = 0;

  const syncLayout = (windowWidth?: number, windowHeight?: number): void => {
    const nextLayout = getModalHeaderLayout(
      target.data.skyline.isSkyline,
      windowWidth,
      windowHeight,
    );

    if (!isSameModalHeaderLayout(target.data.modalLayout, nextLayout)) {
      target.setData({ modalLayout: nextLayout });
    }
  };

  const clearToastTimer = (): void => {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  };

  const setExitAlert = (enabled: boolean, message = ""): void => {
    if (enabled && !exitAlertEnabled) {
      exitAlertEnabled = true;
      enableAlertBeforeUnload(message);
    } else if (!enabled && exitAlertEnabled) {
      exitAlertEnabled = false;
      disableAlertBeforeUnload();
    }
  };

  const syncChrome = (theme?: AppTheme): void => {
    syncVerticalBarTheme(theme, {
      forceLightStatusBar: target.data.skyline.isSkyline && isIosRuntime(),
    });
  };

  const cleanups = [
    bindSkylineShell(target),
    subscribeWindowResize((metrics) =>
      syncLayout(metrics.windowWidth, metrics.windowHeight),
    ),
    subscribeMenuButtonChange(() => syncLayout()),
    subscribeThemeChange((theme) => {
      syncChrome(theme);
    }),
  ];

  syncLayout();
  syncChrome();

  return {
    dismissToast: (): void => {
      clearToastTimer();
      target.setData({ toast: { message: "", visible: false } });
    },
    onShow: (): void => {
      syncLayout();
      syncChrome();
    },
    runBoot: async (fallbackError: string, onSuccess: () => void) => {
      if (!alive) {
        return;
      }

      bootRequestId += 1;
      const requestId = bootRequestId;
      target.setData({ loadError: "", loading: true });

      try {
        await ensureScheduleLoaded();

        if (requestId !== bootRequestId) {
          return;
        }

        target.setData({ loadError: "", loading: false });
        onSuccess();
      } catch (error) {
        if (requestId !== bootRequestId) {
          return;
        }

        target.setData({
          loadError: getErrorMessage(error, fallbackError),
          loading: false,
        });
      }
    },
    setExitAlert,
    showToast: (message: string): void => {
      clearToastTimer();
      target.setData({ toast: { message, visible: true } });
      toastTimer = setTimeout(() => {
        toastTimer = null;
        target.setData({ toast: { message: "", visible: false } });
      }, 3200);
    },
    sync: (windowWidth?: number, windowHeight?: number): void => {
      syncLayout(windowWidth, windowHeight);
      syncChrome();
    },
    unbind: (): void => {
      alive = false;
      bootRequestId += 1;
      setExitAlert(false);
      cleanups.forEach((cleanup) => cleanup());
      clearToastTimer();
    },
  };
};

export const subscribeScheduleStore = (
  listener: (snapshot: V2ScheduleSnapshot) => void,
): (() => void) => {
  storeSubscribers.add(listener);

  return () => {
    storeSubscribers.delete(listener);
  };
};

export const queueScheduleIntent = (intent: V2ScheduleIntent): void => {
  pendingIntents.push(intent);
};

export const consumeScheduleIntents = (): V2ScheduleIntent[] => {
  const consumed = pendingIntents;
  pendingIntents = [];

  return consumed;
};

export const consumePendingModalToast = (): string => {
  const consumed = pendingModalToast;
  pendingModalToast = "";

  return consumed;
};

export const consumePendingBookingClientId = (): string => {
  const consumed = pendingBookingClientId;
  pendingBookingClientId = "";

  return consumed;
};

export const consumePendingPickedClientId = (): string =>
  consumePendingBookingClientId();

export const applyClientSaved = (params: {
  client: SitterClient;
  isEdit: boolean;
  showProfileToast?: boolean;
  updatedVisitIds?: string[];
}): V2ScheduleSnapshot => {
  const clients = upsertById(
    scheduleSnapshot.clients,
    params.client,
    !params.isEdit,
  );

  if (params.isEdit && params.showProfileToast) {
    pendingModalToast = `已保存 ${params.client.owner}`;
  }

  queueScheduleIntent({
    client: params.client,
    isEdit: params.isEdit,
    type: "client-saved",
    updatedVisitIds: params.updatedVisitIds ?? [],
  });

  return syncScheduleSnapshot({ clients, loaded: true });
};

export const applyClientCreated = (
  client: SitterClient,
  options?: { selectForBooking?: boolean },
): V2ScheduleSnapshot => {
  if (options?.selectForBooking) {
    pendingBookingClientId = client.id;
  }

  return syncScheduleSnapshot({
    clients: upsertById(scheduleSnapshot.clients, client, true),
    loaded: true,
  });
};

export const applyClientDeleted = (params: {
  deletedClientId: string;
  owner: string;
  removedTripIds?: string[];
  removedVisitIds?: string[];
}): V2ScheduleSnapshot => {
  const removedTripIdSet = new Set(params.removedTripIds);
  const removedVisitIdSet = new Set(params.removedVisitIds);
  const trips = scheduleSnapshot.trips.filter(
    (trip) => !removedTripIdSet.has(trip.id),
  );

  queueScheduleIntent({
    deletedClientId: params.deletedClientId,
    hasSurvivingTrip:
      Boolean(params.deletedClientId) &&
      trips.some((trip) => trip.clientId === params.deletedClientId),
    owner: params.owner || "客户",
    type: "client-deleted",
  });

  return syncScheduleSnapshot({
    clients: scheduleSnapshot.clients.filter(
      (client) => client.id !== params.deletedClientId,
    ),
    trips,
    visits: scheduleSnapshot.visits.filter(
      (visit) => !removedVisitIdSet.has(visit.id),
    ),
  });
};

export const applyBookingCreated = (params: {
  batchId?: string;
  dates?: string[];
  trip?: null | SitterTrip;
  visits: SitterVisit[];
}): V2ScheduleSnapshot => {
  const visits = params.visits.reduce(
    (acc, visit) => upsertById(acc, visit),
    scheduleSnapshot.visits,
  );
  const trips = upsertById(scheduleSnapshot.trips, params.trip, true);
  const firstVisit = params.visits[0];
  const clients = firstVisit
    ? scheduleSnapshot.clients.map((client) =>
        client.id === firstVisit.clientId
          ? { ...client, lastService: firstVisit.service }
          : client,
      )
    : scheduleSnapshot.clients;

  queueScheduleIntent({
    batchId: params.batchId ?? "",
    count: params.visits.length,
    targetDate: params.dates?.[0] ?? firstVisit?.date ?? "",
    type: "booking-created",
  });

  return syncScheduleSnapshot({ clients, loaded: true, trips, visits });
};

export const applyVisitUpdated = (params: {
  trip?: null | SitterTrip;
  visit: SitterVisit;
}): V2ScheduleSnapshot =>
  syncScheduleSnapshot({
    loaded: true,
    trips: upsertById(scheduleSnapshot.trips, params.trip, true),
    visits: upsertById(scheduleSnapshot.visits, params.visit),
  });

export const applyVisitReportShared = (
  visitId: string,
  shareCode: string,
): V2ScheduleSnapshot => {
  if (
    !visitId ||
    !scheduleSnapshot.visits.some((visit) => visit.id === visitId)
  ) {
    return scheduleSnapshot;
  }

  return syncScheduleSnapshot({
    visits: scheduleSnapshot.visits.map((visit) =>
      visit.id === visitId ? { ...visit, reportShareCode: shareCode } : visit,
    ),
  });
};

export const applyVisitDeleted = (params: {
  deletedVisitId: string;
  nested?: boolean;
  toastMessage?: string;
  trip?: null | SitterTrip;
}): V2ScheduleSnapshot => {
  const removed = scheduleSnapshot.visits.find(
    (visit) => visit.id === params.deletedVisitId,
  );
  const visits = scheduleSnapshot.visits.filter(
    (visit) => visit.id !== params.deletedVisitId,
  );
  const trips = params.trip
    ? upsertById(scheduleSnapshot.trips, params.trip, true)
    : removed?.tripId
      ? scheduleSnapshot.trips.filter((trip) => trip.id !== removed.tripId)
      : scheduleSnapshot.trips;
  const message = params.toastMessage || "已删除此次上门";

  if (params.nested) {
    pendingModalToast = message;
  } else {
    queueScheduleIntent({ message, type: "toast" });
  }

  return syncScheduleSnapshot({ trips, visits });
};

export const applyServicesSaved = (
  services: SitterServiceRate[],
): V2ScheduleSnapshot => {
  queueScheduleIntent({ message: "已更新标准价目表", type: "toast" });

  return syncScheduleSnapshot({ loaded: true, services });
};

export const applyOfflineInvoiceCreated = (
  invoice: SitterOfflineInvoice,
): V2ScheduleSnapshot => {
  queueScheduleIntent({ invoice, type: "offline-invoice-created" });

  return syncScheduleSnapshot({
    loaded: true,
    offlineInvoices: upsertById(
      scheduleSnapshot.offlineInvoices,
      invoice,
      true,
    ),
  });
};

export const applyOfflineInvoiceUpdated = (
  invoice: SitterOfflineInvoice,
  options?: { nested?: boolean; toastMessage?: string },
): V2ScheduleSnapshot => {
  const message = options?.toastMessage?.trim() ?? "";

  if (message) {
    if (options?.nested) {
      pendingModalToast = message;
    } else {
      queueScheduleIntent({ message, type: "toast" });
    }
  }

  return syncScheduleSnapshot({
    loaded: true,
    offlineInvoices: upsertById(
      scheduleSnapshot.offlineInvoices,
      invoice,
      true,
    ),
  });
};

export const applyOfflineInvoiceDeleted = (params: {
  deletedInvoiceId: string;
  nested?: boolean;
  owner: string;
}): V2ScheduleSnapshot => {
  const owner = params.owner.trim() || "客户";

  if (params.nested) {
    pendingModalToast = `已删除 ${owner} 的线下账单`;
  } else {
    queueScheduleIntent({
      deletedInvoiceId: params.deletedInvoiceId,
      owner,
      type: "offline-invoice-deleted",
    });
  }

  return syncScheduleSnapshot({
    offlineInvoices: scheduleSnapshot.offlineInvoices.filter(
      (invoice) => invoice.id !== params.deletedInvoiceId,
    ),
  });
};

export const resetScheduleStore = (): void => {
  scheduleSnapshot = createEmptySnapshot();
  pendingIntents = [];
  pendingModalToast = "";
  pendingBookingClientId = "";
  storeSubscribers.clear();
};
