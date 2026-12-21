import type { AppInstance } from "../api.js";
import type { SkylinePageTarget, SkylineShellState } from "../skyline.js";
import type { ViewportMetrics } from "../wx-compat.js";
import type {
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
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
} from "../wx-compat.js";
import { fetchScheduleBootstrap } from "./api.js";

export type ModalHeaderLayout = {
  bodyStyle: string;
  grabberHeight: number;
  grabberStyle: string;
  headerRowStyle: string;
  isWide: boolean;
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
      client: SitterClient;
      isEdit: boolean;
      type: "client-saved";
      updatedVisitIds: string[];
    }
  | { clientId: string; type: "book-client" }
  | {
      deletedClientId: string;
      hasSurvivingTrip: boolean;
      owner: string;
      type: "client-deleted";
    }
  | { type: "open-visit"; visitId: string }
  | { type: "share-intake" };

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
let profileToast = "";
const subs = new Set<(s: V2ScheduleSnapshot) => void>();
const rd = Math.round;
const mx = Math.max;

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

export const buildModalNavigateOption = (
  url: string,
  o: V2ModalNavOpts = {},
): WechatMiniprogram.NavigateToOption => ({
  routeConfig: {
    fullscreenDrag: o.fullscreenDrag ?? true,
    popGestureDirection: o.popGestureDirection ?? "vertical",
  },
  routeType: o.nested ? "wx://cupertino-modal-inside" : "wx://cupertino-modal",
  url,
});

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
  const headerRowStyle = `padding-left:${String(mx(s, rd(vp.safeAreaLeft)))}px;padding-right:${String(mx(s, rd(vp.safeAreaRight)))}px;`;
  const bodyStyle = `${headerRowStyle}padding-bottom:${String(24 + mx(0, rd(vp.safeAreaBottom)))}px;`;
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
    grabberHeight: gh,
    grabberStyle: isSkyline ? `height:${String(gh)}px;` : "",
    headerRowStyle,
    isWide,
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
  const sync = (w?: number, h?: number) => {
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
  const offs = [
    bindSkylineShell(t),
    subscribeWindowResize((m) => sync(m.windowWidth, m.windowHeight)),
    subscribeMenuButtonChange(() => sync()),
    subscribeThemeChange((th) => {
      syncVerticalBarTheme(th);
      t.setData({ ph: th === "dark" ? "color: #a89d93;" : "color: #786b62;" });
    }),
  ];
  t.setData({ ph: t.data.skyline.placeholderStyle });
  sync();
  syncVerticalBarTheme();

  return {
    dismissToast: () => {
      clr();
      t.setData({ tst: { msg: "", vis: false } });
    },
    onShow: () => {
      sync();
      syncVerticalBarTheme();
    },
    runBoot: async (errMsg: string, onOk: () => void) => {
      t.setData({ err: "", loading: true });

      try {
        await ensureScheduleLoaded();
        t.setData({ err: "", loading: false });
        onOk();
      } catch (e) {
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
    sync,
    unbind: () => {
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

export const consumePendingProfileToast = (): string => {
  const out = profileToast;
  profileToast = "";

  return out;
};

export const applyClientSaved = (p: {
  client: SitterClient;
  isEdit: boolean;
  showProfileToast?: boolean;
  updatedVisitIds?: string[];
}): V2ScheduleSnapshot => {
  const i = snap.clients.findIndex((c) => c.id === p.client.id);
  const clients =
    i < 0
      ? p.isEdit
        ? [...snap.clients, p.client]
        : [p.client, ...snap.clients]
      : snap.clients.map((c, idx) => (idx === i ? p.client : c));

  if (p.isEdit && p.showProfileToast) {
    profileToast = `已保存 ${p.client.owner}`;
  }

  queueScheduleIntent({
    client: p.client,
    isEdit: p.isEdit,
    type: "client-saved",
    updatedVisitIds: p.updatedVisitIds ?? [],
  });

  return syncScheduleSnapshot({ clients, loaded: true });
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

export const resetScheduleStore = (): void => {
  snap = emptySnap();
  intents = [];
  profileToast = "";
  subs.clear();
};
