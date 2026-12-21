import type { AppInstance } from "../../../utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";
import type { ScheduleNavLayout } from "../../../utils/v2/schedule-helpers.js";
import type {
  BillingFilter,
  ClientListItem,
  DayTimelineSummary,
  MonthlyBillingSummary,
  ScheduleTab,
  SitterClient,
  SitterServiceRate,
  SitterSummary,
  SitterTrip,
  SitterVisit,
  TimelineItem,
  WeekHeaderColumn as WkH,
  WeekCarouselPane as WkP,
  WeekSlotIndex as WkSlot,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  createIntakeInvite,
  createVisitReport,
  fetchScheduleBootstrap,
  restoreScheduleClient,
  undoVisitBatch,
  updateScheduleVisit,
  updateTripPaid,
} from "../../../utils/v2/api.js";
import {
  addDays,
  formatCnDate,
  formatMonthLabel,
  getMonthKey,
  getNowMinutes,
  getTodayIso,
  buildWeekHeaderColumns as mkDows,
  buildWeekCarouselPanes as mkWkP,
  normalizeWeekSlotIndex as normSlot,
  planWeekCarouselJump as planJump,
  shiftMonth,
  startOfWeek,
  resolveCircularWeekDelta as wkDelta,
} from "../../../utils/v2/calendar.js";
import {
  consumeScheduleIntents,
  getScheduleSnapshot,
  navigateToModalPage,
  syncScheduleSnapshot,
} from "../../../utils/v2/modal-route.js";
import {
  buildClientList,
  buildDayTimeline,
  buildMonthlyBilling,
  computeScheduleNavLayout,
  getSitterMonogram,
} from "../../../utils/v2/schedule-helpers.js";
import {
  getNavBarMetrics,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type CRow = ClientListItem & { id: string };
type Evt<D extends Record<string, unknown>> = WechatMiniprogram.CustomEvent<D>;
type Rt = {
  flip: boolean;
  hlT: null | ReturnType<typeof setTimeout>;
  loadedAt: number;
  loading: boolean;
  scAt: number;
  scTop: number;
  shPay: null | { imageUrl: string; path: string; title: string };
  shReq: number;
  shRetry: (() => void) | null;
  sky: null | SkylineShellBinding;
  storeVer: number;
  tAct: null | ToastAct;
  tT: null | ReturnType<typeof setTimeout>;
  unsub: Array<() => void>;
  vid: string;
  wkIdx: WkSlot;
  wkRef: boolean;
  wkT: null | ReturnType<typeof setTimeout>;
};

type ScheduleData = {
  avErr: boolean;
  bFilt: BillingFilter;
  bill: MonthlyBillingSummary;
  bkCid: string;
  bkDate: string;
  bMon: string;
  busyB: string;
  busyV: string;
  cl: CRow[];
  clients: SitterClient[];
  cQ: string;
  curT: null | SitterTrip;
  curV: null | SitterVisit;
  dockMin: boolean;
  dows: WkH[];
  err: string;
  hd: {
    back: boolean;
    dateLbl: string;
    mon: string;
    mono: string;
    title: string;
  };
  hlId: string;
  loaded: boolean;
  loading: boolean;
  mAn: string;
  nav: ScheduleNavLayout;
  ref: boolean;
  scTop: number;
  sel: string;
  services: SitterServiceRate[];
  sh: ShareView;
  sht: SheetId;
  sitter: null | SitterSummary;
  skyline: SkylineShellState;
  tab: ScheduleTab;
  tAn: string;
  tl: DayTimelineSummary;
  tli: TRow[];
  today: string;
  trips: SitterTrip[];
  tst: { act: string; msg: string; vis: boolean };
  visits: SitterVisit[];
  wkIdx: WkSlot;
  wkP: WkP[];
  wkStart: string;
};

type SchedulePage = {
  data: ScheduleData;
  setData: (p: Partial<ScheduleData>, cb?: () => void) => void;
};

type ShareView = {
  checklistLines: string[];
  ctaLabel: string;
  description: string;
  error: string;
  headline: string;
  kicker: string;
  loading: boolean;
  photoUrls: string[];
  previewPath: string;
  rows: Array<{ accent?: boolean; label: string; value: string }>;
  title: string;
};

type SheetId = "" | "booking" | "rates" | "search" | "share" | "visitDetail";

type Tap<D extends Record<string, unknown>> = WechatMiniprogram.TouchEvent<
  Record<string, never>,
  Record<string, never>,
  D
>;

type ToastAct =
  | { batchId: string; label: string; type: "undo-batch" }
  | { clientId: string; label: string; owner: string; type: "restore-client" }
  | { clientId: string; label: string; type: "book-client" };

type TRow = TimelineItem & { id: string };

type ViewPatch = Partial<
  Pick<
    ScheduleData,
    | "bFilt"
    | "bMon"
    | "clients"
    | "cQ"
    | "sel"
    | "sitter"
    | "today"
    | "trips"
    | "visits"
    | "wkStart"
  >
> & { now?: number; skipStore?: boolean; vid?: string; wkT?: boolean };

const T0 = getTodayIso();
const W0 = startOfWeek(T0);
const M0 = getMonthKey(T0);
const WK0: WkSlot = 1;
const rts = new WeakMap<object, Rt>();

const clrWkT = (rt: Rt): void => {
  if (rt.wkT !== null) {
    clearTimeout(rt.wkT);
    rt.wkT = null;
  }
};

const flipCls = (fwd: boolean, flip: boolean): string =>
  `s-${fwd ? "l" : "r"}${flip ? "1" : "0"}`;

const getRt = (inst: object): Rt => {
  const hit = rts.get(inst);

  if (hit) {
    return hit;
  }

  const next: Rt = {
    flip: false,
    hlT: null,
    loadedAt: 0,
    loading: false,
    scAt: 0,
    scTop: 0,
    shPay: null,
    shReq: 0,
    shRetry: null,
    sky: null,
    storeVer: 0,
    tAct: null,
    tT: null,
    unsub: [],
    vid: "",
    wkIdx: WK0,
    wkRef: false,
    wkT: null,
  };
  rts.set(inst, next);

  return next;
};

const mkSh = (
  title = "转发到微信",
  patch: Partial<ShareView> = {},
): ShareView => ({
  checklistLines: [],
  ctaLabel: "转发到微信",
  description: "",
  error: "",
  headline: "",
  kicker: "",
  loading: false,
  photoUrls: [],
  previewPath: "",
  rows: [],
  title,
  ...patch,
});

const upsert = <T extends { id: string }>(
  list: readonly T[],
  item: null | T | undefined,
  pre = false,
): T[] => {
  if (!item) {
    return list.slice();
  }

  const i = list.findIndex((x) => x.id === item.id);

  return i < 0
    ? pre
      ? [item, ...list]
      : [...list, item]
    : list.map((x, idx) => (idx === i ? item : x));
};

const closeSh = (p: SchedulePage) => {
  const rt = getRt(p);
  rt.shReq += 1;
  rt.shPay = null;
  rt.shRetry = null;
  p.setData({ sht: "" });
};

const clearTst = (p: SchedulePage) => {
  const rt = getRt(p);

  if (rt.tT !== null) {
    clearTimeout(rt.tT);
    rt.tT = null;
  }

  rt.tAct = null;
  p.setData({ tst: { act: "", msg: "", vis: false } });
};

const loadBoot = async (p: SchedulePage, silent = false) => {
  const rt = getRt(p);

  if (rt.loading) {
    return;
  }

  rt.loading = true;

  if (!silent && !p.data.loaded) {
    p.setData({ err: "", loading: true });
  }

  try {
    await getApp<AppInstance>().ensureAuth();
    const boot = await fetchScheduleBootstrap();
    const today = getTodayIso();
    const kept = p.data.loaded;
    rt.loadedAt = Date.now();
    p.setData({
      avErr: false,
      err: "",
      loaded: true,
      loading: false,
      services: boot.services,
    });
    syncV(p, {
      bMon: kept ? p.data.bMon : getMonthKey(today),
      clients: boot.clients,
      now: getNowMinutes(),
      sel: kept ? p.data.sel : today,
      sitter: boot.sitter,
      today,
      trips: boot.trips,
      visits: boot.visits,
      wkStart: kept ? p.data.wkStart : startOfWeek(today),
    });
  } catch (error) {
    const msg = getErrorMessage(error, "日程加载失败，请稍后重试");

    if (p.data.loaded) {
      toast(p, msg);
    } else {
      p.setData({ err: msg, loading: false });
    }
  } finally {
    rt.loading = false;
  }
};

const pushStore = (p: SchedulePage, services?: SitterServiceRate[]) => {
  const rt = getRt(p);
  rt.storeVer = syncScheduleSnapshot({
    clients: p.data.clients,
    loaded: p.data.loaded,
    loadedAt: rt.loadedAt,
    services: services ?? p.data.services,
    sitter: p.data.sitter,
    trips: p.data.trips,
    visits: p.data.visits,
  }).version;
};

const openBk = (p: SchedulePage, date: string, clientId = "") => {
  p.setData({ bkCid: clientId, bkDate: date || p.data.sel, sht: "booking" });
};

const syncNav = (p: SchedulePage, w?: number, h?: number) => {
  p.setData({
    nav: computeScheduleNavLayout(
      getNavBarMetrics(20, w),
      w !== undefined && h !== undefined
        ? getViewportMetrics({ windowHeight: h, windowWidth: w })
        : getViewportMetrics(),
    ),
  });
};

const syncWk = (p: SchedulePage) => {
  const rt = getRt(p);
  const d = p.data;
  clrWkT(rt);

  if (d.wkIdx === rt.wkIdx && !rt.wkRef) {
    return;
  }

  const ref = rt.wkRef;
  rt.wkRef = false;
  p.setData({
    wkIdx: rt.wkIdx,
    ...(ref
      ? { wkP: mkWkP(d.wkStart, rt.wkIdx, d.sel, d.today, d.visits) }
      : {}),
  });
};

const toast = (p: SchedulePage, msg: string, act: null | ToastAct = null) => {
  const rt = getRt(p);

  if (rt.tT !== null) {
    clearTimeout(rt.tT);
  }

  rt.tAct = act;
  p.setData({ tst: { act: act ? act.label : "", msg, vis: true } });
  rt.tT = setTimeout(
    () => {
      rt.tT = null;
      rt.tAct = null;
      p.setData({ tst: { act: "", msg: "", vis: false } });
    },
    act ? 5500 : 3200,
  );
};

const syncV = (p: SchedulePage, pt: ViewPatch = {}) => {
  const rt = getRt(p);

  if (pt.vid !== undefined) {
    rt.vid = pt.vid;
  }

  const d = p.data;
  const bFilt = pt.bFilt ?? d.bFilt;
  const bMon = pt.bMon ?? d.bMon;
  const clients = pt.clients ?? d.clients;
  const cQ = pt.cQ ?? d.cQ;
  const sel = pt.sel ?? d.sel;
  const sitter = pt.sitter !== undefined ? pt.sitter : d.sitter;
  const today = pt.today ?? d.today;
  const trips = pt.trips ?? d.trips;
  const visits = pt.visits ?? d.visits;
  const wkStart = pt.wkStart ?? d.wkStart;
  const mon = formatMonthLabel(sel);
  const selChg = sel !== d.sel;
  const monChg = mon !== d.hd.mon;

  if (selChg || monChg) {
    rt.flip = !rt.flip;
  }

  const tAn = selChg ? flipCls(sel > d.sel, rt.flip) : d.tAn;
  const mAn = monChg ? flipCls(sel >= d.sel, rt.flip) : d.mAn;
  let wkP: WkP[];
  let idxP: Record<string, never> | { wkIdx: WkSlot } = {};
  let nxtI: null | WkSlot = null;

  if (pt.wkT === true) {
    wkP = mkWkP(wkStart, rt.wkIdx, sel, today, visits);
  } else {
    const prev = rt.wkIdx;
    const plan = planJump(d.wkStart, prev, wkStart, sel, today, visits);
    rt.wkIdx = plan.nextSlot;
    wkP = plan.panes;
    clrWkT(rt);
    rt.wkRef = plan.needsRefresh;

    if (rt.wkRef) {
      rt.wkT = setTimeout(() => syncWk(p), 360);
    }

    if (wkStart !== d.wkStart) {
      if (plan.nextSlot === d.wkIdx && prev !== plan.nextSlot) {
        idxP = { wkIdx: prev };
        nxtI = plan.nextSlot;
      } else {
        idxP = { wkIdx: plan.nextSlot };
      }
    }
  }

  const tl = buildDayTimeline(
    visits,
    trips,
    sel,
    today,
    pt.now ?? getNowMinutes(),
  );
  const curV = rt.vid ? (visits.find((v) => v.id === rt.vid) ?? null) : null;
  const body = {
    bFilt,
    bill: buildMonthlyBilling(visits, trips, bMon, bFilt),
    bMon,
    cl: buildClientList(clients, visits, cQ, today).map((x) => ({
      ...x,
      id: x.client.id,
    })),
    clients,
    cQ,
    curT: curV?.tripId
      ? (trips.find((t) => t.id === curV.tripId) ?? null)
      : null,
    curV,
    dows: mkDows(wkStart, today),
    hd: {
      back: sel !== today || wkStart !== startOfWeek(today),
      dateLbl: formatCnDate(sel),
      mon,
      mono: getSitterMonogram(sitter?.name),
      title: sel === today ? "今天" : formatCnDate(sel),
    },
    mAn,
    sel,
    sitter,
    tAn,
    tl,
    tli: tl.items.map((x) => ({ ...x, id: x.visit.id })),
    today,
    trips,
    visits,
    ...idxP,
    wkP,
    wkStart,
  };

  p.setData(
    body,
    nxtI === null
      ? undefined
      : () => {
          if (getRt(p).wkIdx === nxtI) {
            p.setData({ wkIdx: nxtI });
          }
        },
  );

  if (!pt.skipStore && p.data.loaded) {
    pushStore(p);
  }
};

const openSh = (
  p: SchedulePage,
  kind: "intake" | "invoice" | "report",
  id = "",
) => {
  const rt = getRt(p);
  const req = rt.shReq + 1;
  rt.shReq = req;
  rt.shPay = null;

  if (kind === "invoice") {
    const it = p.data.bill.items.find((x) => x.id === id);

    if (!it?.invoiceShareCode) {
      toast(p, "该账单暂不可转发");
      return;
    }

    const path = `/pages/v2/invoice/index?code=${encodeURIComponent(it.invoiceShareCode)}`;
    rt.shRetry = null;
    rt.shPay = {
      imageUrl: "",
      path,
      title: `${it.owner} · ${it.pet} 的上门服务账单 ¥${it.totalYuanText}`,
    };
    p.setData({
      sh: mkSh(it.kind === "trip" ? "转发行程账单" : "转发上门账单", {
        ctaLabel: `转发账单卡片给 ${it.owner}`,
        headline: `${it.owner} · ${it.pet}（${it.dateSpan}）`,
        kicker: "账单明细 · 微信小程序",
        previewPath: path,
        rows: [
          {
            label: "服务项目",
            value: `${it.service} × ${String(it.totalCount)}次`,
          },
          { accent: true, label: "合计金额", value: `¥${it.totalYuanText}` },
          { label: "当前状态", value: it.paid ? "已收款" : "待微信转账" },
        ],
      }),
      sht: "share",
    });
    return;
  }

  const title = kind === "intake" ? "转发建档卡片" : "转发喂养报告";
  const setSh = (sv: Partial<ShareView>) => p.setData({ sh: mkSh(title, sv) });
  rt.shRetry = () => openSh(p, kind, id);
  p.setData({ sh: mkSh(title, { loading: true }), sht: "share" });

  if (kind === "intake") {
    void createIntakeInvite()
      .then((inv) => {
        if (rt.shReq !== req || p.data.sht !== "share") {
          return;
        }

        const path = `/pages/v2/intake/index?code=${encodeURIComponent(inv.code)}`;
        rt.shPay = {
          imageUrl: "",
          path,
          title: `${inv.sitterName || p.data.sitter?.name || "宠托师"} 邀请你填写宠物档案`,
        };
        setSh({
          ctaLabel: "转发建档卡片给家长",
          description:
            "转发给微信聊天中的家长，约 30 秒完成填写，提交后自动同步至客户档案（7 天内有效，仅限提交一次）。",
          headline: "请填写毛孩子与门禁信息",
          kicker: "宠托师日程 · 微信小程序卡片",
          previewPath: path,
        });
      })
      .catch((err: unknown) => {
        if (rt.shReq === req && p.data.sht === "share") {
          setSh({ error: getErrorMessage(err, "生成建档链接失败，请重试") });
        }
      });
    return;
  }

  const v = p.data.visits.find((x) => x.id === id);

  if (!v) {
    closeSh(p);
    return;
  }

  void createVisitReport(id)
    .then((rep) => {
      if (rt.shReq !== req || p.data.sht !== "share") {
        return;
      }

      const path = `/pages/report/index?code=${encodeURIComponent(rep.shareCode)}`;
      syncV(p, {
        visits: p.data.visits.map((x) =>
          x.id === id ? { ...x, reportShareCode: rep.shareCode } : x,
        ),
      });
      const pics =
        v.photoUrls.length > 0
          ? v.photoUrls.slice(0, 3)
          : v.photoUrl
            ? [v.photoUrl]
            : [];
      const done = v.checklist.filter((c) => c.done).length;
      rt.shPay = {
        imageUrl: pics[0] ?? "",
        path,
        title: `${v.pet} 的上门喂养报告 · ${formatCnDate(v.date)}`,
      };
      setSh({
        checklistLines: v.checklist.map(
          (c) => `${c.done ? "✓" : "○"} ${c.text}`,
        ),
        ctaLabel: `发送给 ${v.owner} 的微信聊天`,
        description: v.note || "",
        headline:
          v.checklist.length > 0
            ? `${v.pet} 状态良好（已完成 ${String(done)}/${String(v.checklist.length)} 项）`
            : `${v.pet} 今日上门照护反馈`,
        kicker: `今日上门反馈 · ${formatCnDate(v.date)} ${v.start}`,
        photoUrls: pics,
        previewPath: path,
      });
    })
    .catch((err: unknown) => {
      if (rt.shReq === req && p.data.sht === "share") {
        setSh({ error: getErrorMessage(err, "生成喂养报告失败，请重试") });
      }
    });
};

const openClientModal = (p: SchedulePage, id?: string) => {
  pushStore(p);
  navigateToModalPage(
    id
      ? `/pages/v2/client-profile/index?id=${encodeURIComponent(id)}`
      : "/pages/v2/client-edit/index",
  );
};

const initData: ScheduleData = {
  avErr: false,
  bFilt: "all",
  bill: buildMonthlyBilling([], [], M0, "all"),
  bkCid: "",
  bkDate: T0,
  bMon: M0,
  busyB: "",
  busyV: "",
  cl: [],
  clients: [],
  cQ: "",
  curT: null,
  curV: null,
  dockMin: false,
  dows: mkDows(W0, T0),
  err: "",
  hd: {
    back: false,
    dateLbl: formatCnDate(T0),
    mon: formatMonthLabel(T0),
    mono: "宠",
    title: "今天",
  },
  hlId: "",
  loaded: false,
  loading: true,
  mAn: "",
  nav: computeScheduleNavLayout(
    {
      capsuleHeight: 32,
      capsuleRightInset: 104,
      capsuleTop: 26,
      navBottomPadding: 8,
    },
    {
      safeAreaBottom: 0,
      safeAreaLeft: 0,
      safeAreaRight: 0,
    },
  ),
  ref: false,
  scTop: 0,
  sel: T0,
  services: [],
  sh: mkSh(),
  sht: "",
  sitter: null,
  skyline: createSkylineShellDefaults(),
  tab: "today",
  tAn: "",
  tl: buildDayTimeline([], [], T0, T0, 600),
  tli: [],
  today: T0,
  trips: [],
  tst: { act: "", msg: "", vis: false },
  visits: [],
  wkIdx: WK0,
  wkP: mkWkP(W0, WK0, T0, T0, []),
  wkStart: W0,
};

Page({
  data: initData,

  onAct(
    e: Tap<{
      a?: string;
      count?: number;
      d?: number;
      date?: string;
      f?: string;
      id?: string;
    }>,
  ) {
    const ds = e.currentTarget.dataset;
    const a = ds.a ?? "";

    if (a !== "search") {
      tapFeedback();
    }

    if (a === "today") {
      const today = getTodayIso();
      syncV(this, {
        now: getNowMinutes(),
        sel: today,
        today,
        wkStart: startOfWeek(today),
      });
    } else if (a === "wk" && ds.d) {
      syncV(this, {
        sel: addDays(this.data.sel, Number(ds.d)),
        wkStart: addDays(this.data.wkStart, Number(ds.d)),
      });
    } else if (a === "mon" && ds.d) {
      syncV(this, { bMon: shiftMonth(this.data.bMon, Number(ds.d)) });
    } else if (a === "day" && ds.date) {
      if (ds.date === this.data.sel && Number(ds.count ?? 0) === 0) {
        openBk(this, ds.date);
      } else {
        syncV(this, { now: getNowMinutes(), sel: ds.date });
      }
    } else if (
      a === "bf" &&
      (ds.f === "all" || ds.f === "unpaid" || ds.f === "paid") &&
      ds.f !== this.data.bFilt
    ) {
      syncV(this, { bFilt: ds.f });
    } else if (a === "clr") {
      syncV(this, { cQ: "" });
    } else if (a === "retry") {
      void loadBoot(this);
    } else if (a === "shRetry") {
      getRt(this).shRetry?.();
    } else if (a === "book") {
      openBk(this, this.data.sel);
    } else if (a === "newC") {
      openClientModal(this);
    } else if (a === "rates" || a === "search") {
      this.setData({ sht: a });
    } else if (a === "visit" && ds.id) {
      syncV(this, { vid: ds.id });
      this.setData({ sht: "visitDetail" });
    } else if (a === "client" && ds.id) {
      openClientModal(this, ds.id);
    } else if (a === "intake" || a === "invoice" || a === "report") {
      openSh(this, a, ds.id ?? "");
    } else if (a === "nav" && ds.id) {
      const v = this.data.visits.find((x) => x.id === ds.id);

      if (!v) {
        return;
      }

      const addr = v.address || v.area;
      const copy = () => {
        if (!addr) {
          toast(this, "该客户尚未填写小区地址");
          return;
        }

        wx.setClipboardData({
          data: addr,
          success: () => toast(this, "已复制地址，可粘贴至地图导航"),
        });
      };

      if (v.latitude !== null && v.longitude !== null) {
        void wx.openLocation({
          address: addr,
          fail: copy,
          latitude: v.latitude,
          longitude: v.longitude,
          name: v.area || v.owner,
          scale: 16,
        });
      } else {
        copy();
      }
    }
  },

  onBooked(
    e: Evt<{
      batchId?: string;
      dates?: string[];
      trip?: null | SitterTrip;
      visits?: SitterVisit[];
    }>,
  ) {
    const list = e.detail.visits ?? [];
    const batchId = e.detail.batchId ?? "";
    const visits = list.reduce((acc, v) => upsert(acc, v), this.data.visits);
    const d0 = e.detail.dates?.[0] ?? list[0]?.date ?? this.data.sel;
    const v0 = list[0];
    this.setData({ dockMin: false, sht: "", tab: "today" });
    syncV(this, {
      bMon: getMonthKey(d0) || this.data.bMon,
      clients: v0
        ? this.data.clients.map((c) =>
            c.id === v0.clientId ? { ...c, lastService: v0.service } : c,
          )
        : this.data.clients,
      sel: d0,
      trips: upsert(this.data.trips, e.detail.trip, true),
      visits,
      wkStart: startOfWeek(d0),
    });
    toast(
      this,
      list.length > 1
        ? `已添加 ${String(list.length)} 次上门至 ${formatCnDate(d0)}`
        : `已添加至 ${formatCnDate(d0)}`,
      batchId ? { batchId, label: "撤销", type: "undo-batch" } : null,
    );
  },

  onClientSearch(e: WechatMiniprogram.Input) {
    syncV(this, { cQ: e.detail.value, skipStore: true });
  },

  onCloseSheet() {
    closeSh(this);
  },

  onDockAdd() {
    if (this.data.tab === "clients") {
      openClientModal(this);
    } else {
      openBk(this, this.data.sel);
    }
  },

  onLoad() {
    const rt = getRt(this);
    rt.sky?.();
    rt.sky = bindSkylineShell(this);
    syncNav(this);
    syncVerticalBarTheme();
    rt.unsub = [
      subscribeWindowResize((m) =>
        syncNav(this, m.windowWidth, m.windowHeight),
      ),
      subscribeMenuButtonChange(() => syncNav(this)),
      subscribeThemeChange((t) => syncVerticalBarTheme(t)),
    ];
    void loadBoot(this);
  },

  async onPullRefresh() {
    this.setData({ ref: true });

    try {
      await loadBoot(this, true);
    } finally {
      this.setData({ ref: false });
    }
  },

  onReady() {
    syncNav(this);
  },

  onScroll(e: WechatMiniprogram.ScrollViewScroll) {
    const rt = getRt(this);
    const now = Date.now();

    if (now - rt.scAt < 60) {
      return;
    }

    rt.scAt = now;
    const top = Math.max(0, e.detail.scrollTop);
    const delta = top - rt.scTop;
    rt.scTop = top;
    const next =
      top <= 24
        ? false
        : top > 90 && delta > 6
          ? true
          : delta < -6
            ? false
            : this.data.dockMin;

    if (next !== this.data.dockMin) {
      this.setData({ dockMin: next });
    }
  },

  onShareAppMessage() {
    const p = getRt(this).shPay;

    if (this.data.sht === "share" && p) {
      return {
        ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}),
        path: p.path,
        title: p.title,
      };
    }

    return {
      path: "/pages/v2/schedule/index",
      title: "宠托师日程 · 专业上门喂宠排单助手",
    };
  },

  onShow() {
    syncNav(this);
    syncVerticalBarTheme();

    const rt = getRt(this);
    const snap = getScheduleSnapshot();

    if (snap.loaded && snap.version !== rt.storeVer) {
      rt.storeVer = snap.version;

      if (!this.data.loaded) {
        this.setData({
          err: "",
          loaded: true,
          loading: false,
          services: snap.services,
        });
      }

      const validVid =
        rt.vid && snap.visits.some((v) => v.id === rt.vid) ? rt.vid : "";
      syncV(this, {
        clients: snap.clients,
        now: getNowMinutes(),
        sitter: snap.sitter,
        skipStore: true,
        today: getTodayIso(),
        trips: snap.trips,
        vid: validVid,
        visits: snap.visits,
      });
    } else if (this.data.loaded) {
      syncV(this, {
        now: getNowMinutes(),
        skipStore: true,
        today: getTodayIso(),
      });
    }

    for (const it of consumeScheduleIntents()) {
      if (it.type === "book-client") {
        openBk(this, this.data.sel, it.clientId);
      } else if (it.type === "open-visit") {
        syncV(this, { skipStore: true, vid: it.visitId });
        this.setData({ sht: "visitDetail" });
      } else if (it.type === "share-intake") {
        openSh(this, "intake");
      } else if (it.type === "client-deleted") {
        if (it.hasSurvivingTrip) {
          void loadBoot(this, true);
        }

        if (it.deletedClientId) {
          toast(this, `已删除 ${it.owner}`, {
            clientId: it.deletedClientId,
            label: "撤销",
            owner: it.owner,
            type: "restore-client",
          });
        }
      } else if (it.type === "client-saved") {
        if (!it.isEdit) {
          if (rt.hlT !== null) {
            clearTimeout(rt.hlT);
          }

          this.setData({ hlId: it.client.id });
          rt.hlT = setTimeout(() => {
            rt.hlT = null;
            this.setData({ hlId: "" });
          }, 2000);
          toast(this, `已新建客户 ${it.client.owner}`, {
            clientId: it.client.id,
            label: "立即排单",
            type: "book-client",
          });
        } else if (it.updatedVisitIds.length > 0) {
          void loadBoot(this, true);
        }
      }
    }

    if (this.data.loaded && Date.now() - rt.loadedAt > 30000) {
      void loadBoot(this, true);
    }
  },

  onSitterErr() {
    if (!this.data.avErr) {
      this.setData({ avErr: true });
    }
  },

  onSub(
    e: Evt<{
      client?: SitterClient;
      message?: string;
      path?: string;
      services?: SitterServiceRate[];
      visitId?: string;
    }>,
  ) {
    const d = e.detail;

    if (e.type === "toast" && d.message) {
      toast(this, d.message);
    } else if (e.type === "clientcreated" && d.client) {
      syncV(this, { clients: upsert(this.data.clients, d.client, true) });
    } else if (e.type === "openvisit" && d.visitId) {
      syncV(this, { skipStore: true, vid: d.visitId });
      this.setData({ sht: "visitDetail" });
    } else if (e.type === "sharereport" && d.visitId) {
      openSh(this, "report", d.visitId);
    } else if (e.type === "shareintake") {
      openSh(this, "intake");
    } else if (e.type === "openpreview" && d.path) {
      tapFeedback();
      closeSh(this);
      void wx.navigateTo({ url: d.path });
    } else if (e.type === "servicessaved" && Array.isArray(d.services)) {
      this.setData({ services: d.services, sht: "" });
      pushStore(this, d.services);
      toast(this, "已更新标准价目表");
    }
  },

  onTabChange(e: Evt<{ tab?: string }>) {
    const t = e.detail.tab;

    if (
      (t === "today" || t === "clients" || t === "billing") &&
      t !== this.data.tab
    ) {
      getRt(this).scTop = 0;
      syncWk(this);
      this.setData({ dockMin: false, scTop: 0, tab: t });
    }
  },

  async onToastAction() {
    const act = getRt(this).tAct;
    clearTst(this);

    if (!act) {
      return;
    }

    tapFeedback();

    if (act.type === "book-client") {
      openBk(this, this.data.sel, act.clientId);
      return;
    }

    try {
      if (act.type === "undo-batch") {
        const res = await undoVisitBatch(act.batchId);
        const rm = new Set(res.removedVisitIds);
        syncV(this, {
          trips: res.removedTripId
            ? this.data.trips.filter((t) => t.id !== res.removedTripId)
            : this.data.trips,
          visits: this.data.visits.filter((v) => !rm.has(v.id)),
        });
        toast(this, "已撤销此次排单");
      } else {
        await restoreScheduleClient(act.clientId);
        await loadBoot(this, true);
        toast(this, `已恢复客户 ${act.owner}`);
      }
    } catch (error) {
      toast(this, getErrorMessage(error, "操作失败，请重试"));
    }
  },

  onToastDismiss() {
    clearTst(this);
  },

  async onTogglePaid(e: Tap<{ id?: string; kind?: string }>) {
    const id = e.currentTarget.dataset.id ?? "";
    const kind = e.currentTarget.dataset.kind ?? "";
    const item = this.data.bill.items.find(
      (x) => x.id === id && x.kind === kind,
    );

    if (!item || this.data.busyB) {
      return;
    }

    tapFeedback();
    const paid = !item.paid;
    this.setData({ busyB: id });

    try {
      if (item.kind === "trip") {
        const res = await updateTripPaid(item.id, paid);
        const ids = new Set(res.visitIds);
        syncV(this, {
          trips: upsert(this.data.trips, res.trip, true),
          visits: this.data.visits.map((v) =>
            ids.has(v.id) ? { ...v, paid } : v,
          ),
        });
      } else {
        const res = await updateScheduleVisit(item.id, { paid });
        syncV(this, {
          trips: upsert(this.data.trips, res.trip, true),
          visits: upsert(this.data.visits, res.visit),
        });
      }

      toast(
        this,
        paid
          ? `已标记 ${item.owner} 已收款 ¥${item.totalYuanText}`
          : `已标记 ${item.owner} 为待收款`,
      );
    } catch (error) {
      toast(this, getErrorMessage(error, "更新收款状态失败"));
    } finally {
      this.setData({ busyB: "" });
    }
  },

  onUnload() {
    const rt = rts.get(this);

    if (!rt) {
      return;
    }

    rt.shReq += 1;
    rt.sky?.();

    for (const fn of rt.unsub) {
      fn();
    }

    if (rt.tT !== null) {
      clearTimeout(rt.tT);
    }

    if (rt.hlT !== null) {
      clearTimeout(rt.hlT);
    }

    clrWkT(rt);
    rts.delete(this);
  },

  onVisitDeleted(
    e: Evt<{
      deletedVisitId?: string;
      toastMessage?: string;
      trip?: null | SitterTrip;
    }>,
  ) {
    const id = e.detail.deletedVisitId ?? "";
    const rm = this.data.visits.find((v) => v.id === id);
    this.setData({ sht: "" });
    syncV(this, {
      trips: e.detail.trip
        ? upsert(this.data.trips, e.detail.trip, true)
        : rm?.tripId
          ? this.data.trips.filter((t) => t.id !== rm.tripId)
          : this.data.trips,
      vid: getRt(this).vid === id ? "" : undefined,
      visits: this.data.visits.filter((v) => v.id !== id),
    });
    toast(this, e.detail.toastMessage ?? "已删除此次上门");
  },

  async onVisitStatus(e: Tap<{ id?: string; mode?: string }>) {
    const id = e.currentTarget.dataset.id ?? "";
    const v = this.data.visits.find((x) => x.id === id);

    if (!v || this.data.busyV) {
      return;
    }

    tapFeedback();
    const status =
      e.currentTarget.dataset.mode === "advance"
        ? v.status === "live"
          ? "done"
          : "live"
        : v.status === "done"
          ? "upcoming"
          : "done";
    this.setData({ busyV: id });

    try {
      const res = await updateScheduleVisit(id, { status });
      syncV(this, {
        trips: upsert(this.data.trips, res.trip, true),
        visits: upsert(this.data.visits, res.visit),
      });
      toast(
        this,
        status === "live"
          ? `已开始上门 · ${v.pet}`
          : status === "done"
            ? `${v.pet} 已完成打卡`
            : `${v.pet} 已重开`,
      );
    } catch (error) {
      toast(this, getErrorMessage(error, "更新状态失败"));
    } finally {
      this.setData({ busyV: "" });
    }
  },

  onVisitUpdated(
    e: Evt<{
      toastMessage?: string;
      trip?: null | SitterTrip;
      visit?: SitterVisit;
    }>,
  ) {
    if (!e.detail.visit) {
      return;
    }

    syncV(this, {
      trips: upsert(this.data.trips, e.detail.trip, true),
      visits: upsert(this.data.visits, e.detail.visit),
    });

    if (e.detail.toastMessage) {
      toast(this, e.detail.toastMessage);
    }
  },
  onWkChg(e: WechatMiniprogram.SwiperChange) {
    if (e.detail.source !== "touch") {
      return;
    }

    const rt = getRt(this);
    const next = normSlot(e.detail.current);
    const dw = wkDelta(rt.wkIdx, next);

    if (dw === 0) {
      return;
    }

    clrWkT(rt);
    rt.wkRef = false;
    rt.wkIdx = next;
    tapFeedback();
    syncV(this, {
      now: getNowMinutes(),
      sel: addDays(this.data.sel, dw * 7),
      skipStore: true,
      wkStart: addDays(this.data.wkStart, dw * 7),
      wkT: true,
    });
  },

  onWkFin(e: WechatMiniprogram.SwiperAnimationFinish) {
    if (normSlot(e.detail.current) === getRt(this).wkIdx) {
      syncWk(this);
    }
  },
});
