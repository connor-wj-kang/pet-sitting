import type { AppInstance } from "../api.js";
import type { SkylinePageTarget, SkylineShellState } from "../skyline.js";
import type { AppTheme, ViewportMetrics } from "../wx-compat.js";
import type {
  BillingItem,
  SitterClient,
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

export type V2ModalNavOpts = {
  fullscreenDrag?: boolean;
  nested?: boolean;
  popGestureDirection?: "horizontal" | "multi" | "vertical";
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
  | { message: string; type: "toast" };

export type V2ScheduleSnapshot = {
  clients: SitterClient[];
  loaded: boolean;
  loadedAt: number;
  services: SitterServiceRate[];
  sitter: null | SitterSummary;
  trips: SitterTrip[];
  version: number;
  visits: SitterVisit[];
};

type ShellTarget = SkylinePageTarget & {
  data: { ml: ModalHeaderLayout; skyline: SkylineShellState };
  setData: (p: {
    err?: string;
    loading?: boolean;
    ml?: ModalHeaderLayout;
    ph?: string;
    skyline?: SkylineShellState;
    tst?: { msg: string; vis: boolean };
  }) => void;
};

const emptySnap = (): V2ScheduleSnapshot => ({
  clients: [],
  loaded: false,
  loadedAt: 0,
  services: [],
  sitter: null,
  trips: [],
  version: 0,
  visits: [],
});

let snap = emptySnap();
let intents: V2ScheduleIntent[] = [];
let modalToast = "";
let pendingBookingClientId = "";
const subs = new Set<(s: V2ScheduleSnapshot) => void>();
const rd = Math.round;
const mx = Math.max;

const upsertById = <T extends { id: string }>(
  list: readonly T[],
  item: null | T | undefined,
  prepend = false,
): T[] => {
  if (!item) {
    return list.slice();
  }

  const idx = list.findIndex((x) => x.id === item.id);

  if (idx < 0) {
    return prepend ? [item, ...list] : [...list, item];
  }

  return list.map((x, i) => (i === idx ? item : x));
};

export const safeDecodeParam = (v?: string): string => {
  if (!v) {
    return "";
  }

  try {
    return decodeURIComponent(v).trim();
  } catch {
    return v.trim();
  }
};

const IOS_MODAL_BARRIER_COLOR = "rgba(20,17,15,0.88)";
const isIosRuntime = (): boolean => getPlatform().toLowerCase() === "ios";

export const buildModalNavigateOption = (
  url: string,
  o: V2ModalNavOpts = {},
): WechatMiniprogram.NavigateToOption => {
  const barrierColor =
    !o.nested && isIosRuntime() ? IOS_MODAL_BARRIER_COLOR : "";

  return {
    routeConfig: {
      ...(barrierColor ? { barrierColor } : {}),
      fullscreenDrag: o.fullscreenDrag ?? true,
      popGestureDirection: o.popGestureDirection ?? "vertical",
    },
    routeType: o.nested
      ? "wx://cupertino-modal-inside"
      : "wx://cupertino-modal",
    url,
  };
};

export const navigateToModalPage = (url: string, o?: V2ModalNavOpts): void => {
  void wx.navigateTo(buildModalNavigateOption(url, o));
};

export const navigateBackModal = (
  delta = 1,
  fallback = "/pages/v2/schedule/index",
): void => {
  const n =
    typeof getCurrentPages === "function" ? getCurrentPages().length : 0;

  if (n > 1) {
    void wx.navigateBack({ delta: Math.min(mx(1, rd(delta)), n - 1) });
  } else {
    void wx.reLaunch({ url: fallback });
  }
};

export const computeModalHeaderLayout = (
  nav: Pick<
    ReturnType<typeof getNavBarMetrics>,
    "capsuleHeight" | "capsuleTop" | "statusBarHeight" | "totalHeight"
  >,
  vp: Pick<
    ViewportMetrics,
    | "safeAreaBottom"
    | "safeAreaLeft"
    | "safeAreaRight"
    | "safeAreaTop"
    | "windowWidth"
  >,
  isSkyline: boolean,
): ModalHeaderLayout => {
  const isWide = vp.windowWidth >= 600;
  const s = isWide ? 24 : 16;
  const safeBottom = mx(0, rd(vp.safeAreaBottom));
  const headerRowStyle = `padding-left:${String(mx(s, rd(vp.safeAreaLeft)))}px;padding-right:${String(mx(s, rd(vp.safeAreaRight)))}px;`;
  const bodyStyle = `${headerRowStyle}padding-bottom:${String(24 + safeBottom)}px;`;
  const scrollBodyStyle = `${headerRowStyle}padding-bottom:20px;`;
  const footerStyle = `${headerRowStyle}padding-bottom:${String((isWide ? 18 : 16) + safeBottom)}px;`;
  const gh = isSkyline
    ? Math.min(
        48,
        mx(
          30,
          mx(
            0,
            mx(0, rd(nav.capsuleTop)) +
              mx(0, rd(nav.capsuleHeight)) -
              mx(0, rd(nav.statusBarHeight)),
          ) + 4,
        ),
      )
    : 0;

  return {
    bodyStyle,
    footerStyle,
    grabberHeight: gh,
    grabberStyle: isSkyline ? `height:${String(gh)}px;` : "",
    headerRowStyle,
    isWide,
    scrollBodyStyle,
    shellTopStyle: isSkyline
      ? ""
      : `padding-top:${String(mx(rd(nav.totalHeight), rd(vp.safeAreaTop)))}px;`,
    showGrabber: isSkyline,
  };
};

export const getModalHeaderLayout = (
  isSkyline = true,
  w?: number,
  h?: number,
): ModalHeaderLayout =>
  computeModalHeaderLayout(
    getNavBarMetrics(20, w),
    w !== undefined && h !== undefined
      ? getViewportMetrics({ windowHeight: h, windowWidth: w })
      : getViewportMetrics(),
    isSkyline,
  );

export const createModalPageData = () => {
  const skyline = createSkylineShellDefaults();

  return {
    err: "",
    loading: false,
    ml: getModalHeaderLayout(),
    ph: skyline.placeholderStyle,
    skyline,
    tst: { msg: "", vis: false },
  };
};

export const getScheduleSnapshot = (): V2ScheduleSnapshot => snap;

export const getClientById = (id: string): null | SitterClient =>
  id ? (snap.clients.find((c) => c.id === id) ?? null) : null;

export const getVisitById = (id: string): null | SitterVisit =>
  id ? (snap.visits.find((v) => v.id === id) ?? null) : null;

export const getTripById = (id: string): null | SitterTrip =>
  id ? (snap.trips.find((t) => t.id === id) ?? null) : null;

export const getTripForVisit = (
  visit: null | SitterVisit,
): null | SitterTrip => (visit?.tripId ? getTripById(visit.tripId) : null);

export const getBillingItemById = (
  id: string,
  kind: "" | "trip" | "visit" = "",
): BillingItem | null => {
  if (!id) {
    return null;
  }

  return (
    buildAllBillingItems(snap.visits, snap.trips).find(
      (item) => item.id === id && (!kind || item.kind === kind),
    ) ?? null
  );
};

export const syncScheduleSnapshot = (
  patch: Partial<Omit<V2ScheduleSnapshot, "version">>,
): V2ScheduleSnapshot => {
  snap = { ...snap, ...patch, version: snap.version + 1 };
  subs.forEach((fn) => fn(snap));

  return snap;
};

export const ensureScheduleLoaded = async (): Promise<V2ScheduleSnapshot> => {
  await getApp<AppInstance>().ensureAuth();

  return syncScheduleSnapshot({
    ...(await fetchScheduleBootstrap()),
    loaded: true,
    loadedAt: Date.now(),
  });
};

export const bindModalShell = (t: ShellTarget) => {
  let tm: null | ReturnType<typeof setTimeout> = null;
  let al = false;
  let alive = true;
  let bootReq = 0;
  const syncLayout = (w?: number, h?: number) => {
    const ml = getModalHeaderLayout(t.data.skyline.isSkyline, w, h);

    if (JSON.stringify(t.data.ml) !== JSON.stringify(ml)) {
      t.setData({ ml });
    }
  };
  const clr = () => {
    if (tm !== null) {
      clearTimeout(tm);
      tm = null;
    }
  };
  const setExitAlert = (on: boolean, msg = "") => {
    if (on && !al) {
      al = true;
      enableAlertBeforeUnload(msg);
    } else if (!on && al) {
      al = false;
      disableAlertBeforeUnload();
    }
  };
  const syncChrome = (th?: AppTheme) => {
    syncVerticalBarTheme(th, {
      forceLightStatusBar: t.data.skyline.isSkyline && isIosRuntime(),
    });
  };
  const offs = [
    bindSkylineShell(t),
    subscribeWindowResize((m) => syncLayout(m.windowWidth, m.windowHeight)),
    subscribeMenuButtonChange(() => syncLayout()),
    subscribeThemeChange((th) => {
      syncChrome(th);
      t.setData({ ph: th === "dark" ? "color: #a89d93;" : "color: #786b62;" });
    }),
  ];
  t.setData({ ph: t.data.skyline.placeholderStyle });
  syncLayout();
  syncChrome();

  return {
    dismissToast: () => {
      clr();
      t.setData({ tst: { msg: "", vis: false } });
    },
    onShow: () => {
      syncLayout();
      syncChrome();
    },
    runBoot: async (errMsg: string, onOk: () => void) => {
      if (!alive) {
        return;
      }

      bootReq += 1;
      const req = bootReq;
      t.setData({ err: "", loading: true });

      try {
        await ensureScheduleLoaded();

        if (req !== bootReq) {
          return;
        }

        t.setData({ err: "", loading: false });
        onOk();
      } catch (e) {
        if (req !== bootReq) {
          return;
        }

        t.setData({ err: getErrorMessage(e, errMsg), loading: false });
      }
    },
    setExitAlert,
    showToast: (msg: string) => {
      clr();
      t.setData({ tst: { msg, vis: true } });
      tm = setTimeout(() => {
        tm = null;
        t.setData({ tst: { msg: "", vis: false } });
      }, 3200);
    },
    sync: (w?: number, h?: number) => {
      syncLayout(w, h);
      syncChrome();
    },
    unbind: () => {
      alive = false;
      bootReq += 1;
      setExitAlert(false);
      offs.forEach((fn) => fn());
      clr();
    },
  };
};

export const subscribeScheduleStore = (
  fn: (s: V2ScheduleSnapshot) => void,
): (() => void) => {
  subs.add(fn);

  return () => {
    subs.delete(fn);
  };
};

export const queueScheduleIntent = (i: V2ScheduleIntent): void => {
  intents.push(i);
};

export const consumeScheduleIntents = (): V2ScheduleIntent[] => {
  const out = intents;
  intents = [];

  return out;
};

export const consumePendingModalToast = (): string => {
  const out = modalToast;
  modalToast = "";

  return out;
};

export const consumePendingBookingClientId = (): string => {
  const out = pendingBookingClientId;
  pendingBookingClientId = "";

  return out;
};

export const applyClientSaved = (p: {
  client: SitterClient;
  isEdit: boolean;
  showProfileToast?: boolean;
  updatedVisitIds?: string[];
}): V2ScheduleSnapshot => {
  const clients = upsertById(snap.clients, p.client, !p.isEdit);

  if (p.isEdit && p.showProfileToast) {
    modalToast = `已保存 ${p.client.owner}`;
  }

  queueScheduleIntent({
    client: p.client,
    isEdit: p.isEdit,
    type: "client-saved",
    updatedVisitIds: p.updatedVisitIds ?? [],
  });

  return syncScheduleSnapshot({ clients, loaded: true });
};

export const applyClientCreated = (
  client: SitterClient,
  opts?: { selectForBooking?: boolean },
): V2ScheduleSnapshot => {
  if (opts?.selectForBooking) {
    pendingBookingClientId = client.id;
  }

  return syncScheduleSnapshot({
    clients: upsertById(snap.clients, client, true),
    loaded: true,
  });
};

export const applyClientDeleted = (p: {
  deletedClientId: string;
  owner: string;
  removedTripIds?: string[];
  removedVisitIds?: string[];
}): V2ScheduleSnapshot => {
  const rmT = new Set(p.removedTripIds);
  const rmV = new Set(p.removedVisitIds);
  const trips = snap.trips.filter((t) => !rmT.has(t.id));

  queueScheduleIntent({
    deletedClientId: p.deletedClientId,
    hasSurvivingTrip:
      Boolean(p.deletedClientId) &&
      trips.some((t) => t.clientId === p.deletedClientId),
    owner: p.owner || "客户",
    type: "client-deleted",
  });

  return syncScheduleSnapshot({
    clients: snap.clients.filter((c) => c.id !== p.deletedClientId),
    trips,
    visits: snap.visits.filter((v) => !rmV.has(v.id)),
  });
};

export const applyBookingCreated = (p: {
  batchId?: string;
  dates?: string[];
  trip?: null | SitterTrip;
  visits: SitterVisit[];
}): V2ScheduleSnapshot => {
  const visits = p.visits.reduce(
    (acc, visit) => upsertById(acc, visit),
    snap.visits,
  );
  const trips = upsertById(snap.trips, p.trip, true);
  const firstVisit = p.visits[0];
  const clients = firstVisit
    ? snap.clients.map((c) =>
        c.id === firstVisit.clientId
          ? { ...c, lastService: firstVisit.service }
          : c,
      )
    : snap.clients;

  queueScheduleIntent({
    batchId: p.batchId ?? "",
    count: p.visits.length,
    targetDate: p.dates?.[0] ?? firstVisit?.date ?? "",
    type: "booking-created",
  });

  return syncScheduleSnapshot({ clients, loaded: true, trips, visits });
};

export const applyVisitUpdated = (p: {
  trip?: null | SitterTrip;
  visit: SitterVisit;
}): V2ScheduleSnapshot =>
  syncScheduleSnapshot({
    loaded: true,
    trips: upsertById(snap.trips, p.trip, true),
    visits: upsertById(snap.visits, p.visit),
  });

export const applyVisitReportShared = (
  visitId: string,
  shareCode: string,
): V2ScheduleSnapshot => {
  if (!visitId || !snap.visits.some((v) => v.id === visitId)) {
    return snap;
  }

  return syncScheduleSnapshot({
    visits: snap.visits.map((v) =>
      v.id === visitId ? { ...v, reportShareCode: shareCode } : v,
    ),
  });
};

export const applyVisitDeleted = (p: {
  deletedVisitId: string;
  nested?: boolean;
  toastMessage?: string;
  trip?: null | SitterTrip;
}): V2ScheduleSnapshot => {
  const removed = snap.visits.find((v) => v.id === p.deletedVisitId);
  const visits = snap.visits.filter((v) => v.id !== p.deletedVisitId);
  const trips = p.trip
    ? upsertById(snap.trips, p.trip, true)
    : removed?.tripId
      ? snap.trips.filter((t) => t.id !== removed.tripId)
      : snap.trips;
  const message = p.toastMessage || "已删除此次上门";

  if (p.nested) {
    modalToast = message;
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

export const resetScheduleStore = (): void => {
  snap = emptySnap();
  intents = [];
  modalToast = "";
  pendingBookingClientId = "";
  subs.clear();
};
