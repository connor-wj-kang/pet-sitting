import type { AppInstance } from "../../../utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";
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
  WeekDayCell,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";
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
  buildWeekDays,
  formatCnDate,
  formatMonthLabel,
  getMonthKey,
  getNowMinutes,
  getTodayIso,
  shiftMonth,
  startOfWeek,
} from "../../../utils/v2/calendar.js";
import {
  buildClientList,
  buildDayTimeline,
  buildMonthlyBilling,
  getSitterMonogram,
} from "../../../utils/v2/schedule-helpers.js";
import {
  getNavBarMetrics,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
} from "../../../utils/wx-compat.js";

type CRow = ClientListItem & { id: string };
type Evt<D extends Record<string, unknown>> = WechatMiniprogram.CustomEvent<D>;
type Rt = {
  cid: string;
  hlT: null | ReturnType<typeof setTimeout>;
  loadedAt: number;
  loading: boolean;
  scAt: number;
  scTop: number;
  shPay: null | { imageUrl: string; path: string; title: string };
  shReq: number;
  shRetry: (() => void) | null;
  sky: null | SkylineShellBinding;
  tAct: null | ToastAct;
  tT: null | ReturnType<typeof setTimeout>;
  unsub: Array<() => void>;
  vid: string;
};

type ScheduleCustom = {
  loadBoot: (silent?: boolean) => Promise<void>;
  onAct: (
    e: Tap<{
      a?: string;
      count?: number;
      d?: number;
      date?: string;
      f?: string;
      id?: string;
    }>,
  ) => void;
  onBooked: (
    e: Evt<{
      batchId?: string;
      dates?: string[];
      trip?: null | SitterTrip;
      visits?: SitterVisit[];
    }>,
  ) => void;
  onClientDeleted: (
    e: Evt<{
      deletedClientId?: string;
      owner?: string;
      removedTripIds?: string[];
      removedVisitIds?: string[];
    }>,
  ) => void;
  onClientSaved: (
    e: Evt<{
      client?: SitterClient;
      isEdit?: boolean;
      updatedVisitIds?: string[];
    }>,
  ) => void;
  onClientSearch: (e: WechatMiniprogram.Input) => void;
  onCloseSheet: () => void;
  onDockAdd: () => void;
  onPullRefresh: () => Promise<void>;
  onScroll: (e: WechatMiniprogram.ScrollViewScroll) => void;
  onSitterErr: () => void;
  onSub: (
    e: Evt<{
      client?: SitterClient;
      clientId?: string;
      message?: string;
      path?: string;
      returnToProfileId?: string;
      services?: SitterServiceRate[];
      visitId?: string;
    }>,
  ) => void;
  onTabChange: (e: Evt<{ tab?: string }>) => void;
  onToastAction: () => Promise<void>;
  onToastDismiss: () => void;
  onTogglePaid: (e: Tap<{ id?: string; kind?: string }>) => Promise<void>;
  onVisitDeleted: (
    e: Evt<{
      deletedVisitId?: string;
      toastMessage?: string;
      trip?: null | SitterTrip;
    }>,
  ) => void;
  onVisitStatus: (e: Tap<{ id?: string; mode?: string }>) => Promise<void>;
  onVisitUpdated: (
    e: Evt<{
      toastMessage?: string;
      trip?: null | SitterTrip;
      visit?: SitterVisit;
    }>,
  ) => void;
  openBooking: (date: string, clientId?: string) => void;
  openShare: (kind: "intake" | "invoice" | "report", id?: string) => void;
  showToast: (message: string, action?: null | ToastAct) => void;
  syncNav: (w?: number, h?: number) => void;
  syncViews: (patch?: ViewPatch) => void;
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
  curC: null | SitterClient;
  curT: null | SitterTrip;
  curV: null | SitterVisit;
  dockMin: boolean;
  editC: null | SitterClient;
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
  nav: { bar: string; bp: number; sp: string; tp: number; wk: string };
  ref: boolean;
  scTop: number;
  sel: string;
  services: SitterServiceRate[];
  sh: ShareView;
  sht: SheetId;
  sitter: null | SitterSummary;
  skyline: SkylineShellState;
  tab: ScheduleTab;
  tl: DayTimelineSummary;
  tli: TRow[];
  today: string;
  trips: SitterTrip[];
  tst: { act: string; msg: string; vis: boolean };
  visits: SitterVisit[];
  wk: WeekDayCell[];
  wkStart: string;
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

type SheetId =
  | ""
  | "booking"
  | "clientEdit"
  | "clientProfile"
  | "rates"
  | "search"
  | "share"
  | "visitDetail";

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
> & { cid?: string; now?: number; vid?: string };

const T0 = getTodayIso();
const W0 = startOfWeek(T0);
const M0 = getMonthKey(T0);
const rts = new WeakMap<object, Rt>();

const getRt = (inst: object): Rt => {
  const hit = rts.get(inst);

  if (hit) {
    return hit;
  }

  const next: Rt = {
    cid: "",
    hlT: null,
    loadedAt: 0,
    loading: false,
    scAt: 0,
    scTop: 0,
    shPay: null,
    shReq: 0,
    shRetry: null,
    sky: null,
    tAct: null,
    tT: null,
    unsub: [],
    vid: "",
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

Page<ScheduleData, ScheduleCustom>({
  data: {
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
    curC: null,
    curT: null,
    curV: null,
    dockMin: false,
    editC: null,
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
    nav: {
      bar: "min-height:32px;padding-left:14px;padding-right:104px;",
      bp: 8,
      sp: "height:112px;",
      tp: 26,
      wk: "padding-left:10px;padding-right:10px;",
    },
    ref: false,
    scTop: 0,
    sel: T0,
    services: [],
    sh: mkSh(),
    sht: "",
    sitter: null,
    skyline: createSkylineShellDefaults(),
    tab: "today",
    tl: buildDayTimeline([], [], T0, T0, 600),
    tli: [],
    today: T0,
    trips: [],
    tst: { act: "", msg: "", vis: false },
    visits: [],
    wk: buildWeekDays(W0, T0, T0, []),
    wkStart: W0,
  },

  async loadBoot(silent = false) {
    const rt = getRt(this);

    if (rt.loading) {
      return;
    }

    rt.loading = true;

    if (!silent && !this.data.loaded) {
      this.setData({ err: "", loading: true });
    }

    try {
      await getApp<AppInstance>().ensureAuth();
      const boot = await fetchScheduleBootstrap();
      const today = getTodayIso();
      const kept = this.data.loaded;
      rt.loadedAt = Date.now();
      this.setData({
        avErr: false,
        err: "",
        loaded: true,
        loading: false,
        services: boot.services,
      });
      this.syncViews({
        bMon: kept ? this.data.bMon : getMonthKey(today),
        clients: boot.clients,
        now: getNowMinutes(),
        sel: kept ? this.data.sel : today,
        sitter: boot.sitter,
        today,
        trips: boot.trips,
        visits: boot.visits,
        wkStart: kept ? this.data.wkStart : startOfWeek(today),
      });
    } catch (error) {
      const msg = getErrorMessage(error, "日程加载失败，请稍后重试");

      if (this.data.loaded) {
        this.showToast(msg);
      } else {
        this.setData({ err: msg, loading: false });
      }
    } finally {
      rt.loading = false;
    }
  },

  onAct(e) {
    const ds = e.currentTarget.dataset;
    const a = ds.a ?? "";

    if (a !== "search") {
      tapFeedback();
    }

    if (a === "today") {
      const today = getTodayIso();
      this.syncViews({
        now: getNowMinutes(),
        sel: today,
        today,
        wkStart: startOfWeek(today),
      });
    } else if (a === "wk" && ds.d) {
      this.syncViews({
        sel: addDays(this.data.sel, Number(ds.d)),
        wkStart: addDays(this.data.wkStart, Number(ds.d)),
      });
    } else if (a === "mon" && ds.d) {
      this.syncViews({ bMon: shiftMonth(this.data.bMon, Number(ds.d)) });
    } else if (a === "day" && ds.date) {
      if (ds.date === this.data.sel && Number(ds.count ?? 0) === 0) {
        this.openBooking(ds.date);
      } else {
        this.syncViews({ now: getNowMinutes(), sel: ds.date });
      }
    } else if (
      a === "bf" &&
      (ds.f === "all" || ds.f === "unpaid" || ds.f === "paid") &&
      ds.f !== this.data.bFilt
    ) {
      this.syncViews({ bFilt: ds.f });
    } else if (a === "clr") {
      this.syncViews({ cQ: "" });
    } else if (a === "retry") {
      void this.loadBoot();
    } else if (a === "shRetry") {
      getRt(this).shRetry?.();
    } else if (a === "book") {
      this.openBooking(this.data.sel);
    } else if (a === "newC") {
      this.setData({ editC: null, sht: "clientEdit" });
    } else if (a === "rates" || a === "search") {
      this.setData({ sht: a });
    } else if (a === "visit" && ds.id) {
      this.syncViews({ vid: ds.id });
      this.setData({ sht: "visitDetail" });
    } else if (a === "client" && ds.id) {
      this.syncViews({ cid: ds.id });
      this.setData({ sht: "clientProfile" });
    } else if (a === "intake" || a === "invoice" || a === "report") {
      this.openShare(a, ds.id ?? "");
    } else if (a === "nav" && ds.id) {
      const v = this.data.visits.find((x) => x.id === ds.id);

      if (!v) {
        return;
      }

      const addr = v.address || v.area;
      const copy = () => {
        if (!addr) {
          this.showToast("该客户尚未填写小区地址");
          return;
        }

        wx.setClipboardData({
          data: addr,
          success: () => this.showToast("已复制地址，可粘贴至地图导航"),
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

  onBooked(e) {
    const list = e.detail.visits ?? [];
    const batchId = e.detail.batchId ?? "";
    const visits = list.reduce((acc, v) => upsert(acc, v), this.data.visits);
    const d0 = e.detail.dates?.[0] ?? list[0]?.date ?? this.data.sel;
    const v0 = list[0];
    this.setData({ dockMin: false, sht: "", tab: "today" });
    this.syncViews({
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
    this.showToast(
      list.length > 1
        ? `已添加 ${String(list.length)} 次上门至 ${formatCnDate(d0)}`
        : `已添加至 ${formatCnDate(d0)}`,
      batchId ? { batchId, label: "撤销", type: "undo-batch" } : null,
    );
  },

  onClientDeleted(e) {
    const id = e.detail.deletedClientId ?? "";
    const owner = e.detail.owner ?? "客户";
    const rmV = new Set(e.detail.removedVisitIds ?? []);
    const rmT = new Set(e.detail.removedTripIds ?? []);
    const rt = getRt(this);
    const trips = this.data.trips.filter((t) => !rmT.has(t.id));
    const visits = this.data.visits.filter((v) => !rmV.has(v.id));
    const hasSurvivingTrip =
      id.length > 0 && trips.some((t) => t.clientId === id);
    this.setData({ editC: null, sht: "" });
    this.syncViews({
      cid: rt.cid === id ? "" : undefined,
      clients: this.data.clients.filter((c) => c.id !== id),
      trips,
      vid: rmV.has(rt.vid) ? "" : undefined,
      visits,
    });

    if (hasSurvivingTrip) {
      void this.loadBoot(true);
    }

    if (id) {
      this.showToast(`已删除 ${owner}`, {
        clientId: id,
        label: "撤销",
        owner,
        type: "restore-client",
      });
    }
  },

  onClientSaved(e) {
    const c = e.detail.client;

    if (!c) {
      return;
    }

    const isEdit = e.detail.isEdit === true;
    const rt = getRt(this);

    if (rt.hlT !== null) {
      clearTimeout(rt.hlT);
      rt.hlT = null;
    }

    this.setData({
      editC: null,
      hlId: isEdit ? "" : c.id,
      sht: isEdit ? "clientProfile" : "",
    });
    this.syncViews({
      cid: isEdit ? c.id : undefined,
      clients: upsert(this.data.clients, c, !isEdit),
    });

    if (!isEdit) {
      rt.hlT = setTimeout(() => {
        rt.hlT = null;
        this.setData({ hlId: "" });
      }, 2000);
      this.showToast(`已新建客户 ${c.owner}`, {
        clientId: c.id,
        label: "立即排单",
        type: "book-client",
      });
      return;
    }

    this.showToast(`已保存 ${c.owner}`);

    if ((e.detail.updatedVisitIds?.length ?? 0) > 0) {
      void this.loadBoot(true);
    }
  },

  onClientSearch(e) {
    this.syncViews({ cQ: e.detail.value });
  },

  onCloseSheet() {
    const rt = getRt(this);
    rt.shReq += 1;
    rt.shPay = null;
    rt.shRetry = null;
    this.setData({ editC: null, sht: "" });
  },

  onDockAdd() {
    if (this.data.tab === "clients") {
      this.setData({ editC: null, sht: "clientEdit" });
    } else {
      this.openBooking(this.data.sel);
    }
  },

  onLoad() {
    const rt = getRt(this);
    rt.sky?.();
    rt.sky = bindSkylineShell(this);
    this.syncNav();
    syncVerticalBarTheme();
    rt.unsub = [
      subscribeWindowResize((m) => this.syncNav(m.windowWidth, m.windowHeight)),
      subscribeMenuButtonChange(() => this.syncNav()),
      subscribeThemeChange((t) => syncVerticalBarTheme(t)),
    ];
    void this.loadBoot();
  },

  async onPullRefresh() {
    this.setData({ ref: true });

    try {
      await this.loadBoot(true);
    } finally {
      this.setData({ ref: false });
    }
  },

  onScroll(e) {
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
    this.syncNav();
    syncVerticalBarTheme();

    if (!this.data.loaded) {
      return;
    }

    this.syncViews({ now: getNowMinutes(), today: getTodayIso() });

    if (Date.now() - getRt(this).loadedAt > 30000) {
      void this.loadBoot(true);
    }
  },

  onSitterErr() {
    if (!this.data.avErr) {
      this.setData({ avErr: true });
    }
  },

  onSub(e) {
    const d = e.detail;

    if (e.type === "toast" && d.message) {
      this.showToast(d.message);
    } else if (e.type === "clientcreated" && d.client) {
      this.syncViews({ clients: upsert(this.data.clients, d.client, true) });
    } else if (e.type === "book") {
      this.openBooking(this.data.sel, d.clientId ?? "");
    } else if (e.type === "edit") {
      const editC =
        this.data.clients.find((c) => c.id === (d.clientId ?? "")) ?? null;

      if (editC) {
        this.setData({ editC, sht: "clientEdit" });
      }
    } else if (e.type === "openvisit" && d.visitId) {
      this.syncViews({ vid: d.visitId });
      this.setData({ sht: "visitDetail" });
    } else if (e.type === "sharereport" && d.visitId) {
      this.openShare("report", d.visitId);
    } else if (e.type === "shareintake") {
      this.openShare("intake");
    } else if (e.type === "openpreview" && d.path) {
      tapFeedback();
      this.onCloseSheet();
      void wx.navigateTo({ url: d.path });
    } else if (e.type === "servicessaved" && Array.isArray(d.services)) {
      this.setData({ services: d.services, sht: "" });
      this.showToast("已更新标准价目表");
    } else if (e.type === "close") {
      const ret = d.returnToProfileId ?? "";

      if (ret) {
        this.syncViews({ cid: ret });
      }

      this.setData({ editC: null, sht: ret ? "clientProfile" : "" });
    }
  },

  onTabChange(e) {
    const t = e.detail.tab;

    if (
      (t === "today" || t === "clients" || t === "billing") &&
      t !== this.data.tab
    ) {
      getRt(this).scTop = 0;
      this.setData({ dockMin: false, scTop: 0, tab: t });
    }
  },

  async onToastAction() {
    const act = getRt(this).tAct;
    this.onToastDismiss();

    if (!act) {
      return;
    }

    tapFeedback();

    if (act.type === "book-client") {
      this.openBooking(this.data.sel, act.clientId);
      return;
    }

    try {
      if (act.type === "undo-batch") {
        const res = await undoVisitBatch(act.batchId);
        const rm = new Set(res.removedVisitIds);
        this.syncViews({
          trips: res.removedTripId
            ? this.data.trips.filter((t) => t.id !== res.removedTripId)
            : this.data.trips,
          visits: this.data.visits.filter((v) => !rm.has(v.id)),
        });
        this.showToast("已撤销此次排单");
      } else {
        await restoreScheduleClient(act.clientId);
        await this.loadBoot(true);
        this.showToast(`已恢复客户 ${act.owner}`);
      }
    } catch (error) {
      this.showToast(getErrorMessage(error, "操作失败，请重试"));
    }
  },

  onToastDismiss() {
    const rt = getRt(this);

    if (rt.tT !== null) {
      clearTimeout(rt.tT);
      rt.tT = null;
    }

    rt.tAct = null;
    this.setData({ tst: { act: "", msg: "", vis: false } });
  },

  async onTogglePaid(e) {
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
        this.syncViews({
          trips: upsert(this.data.trips, res.trip, true),
          visits: this.data.visits.map((v) =>
            ids.has(v.id) ? { ...v, paid } : v,
          ),
        });
      } else {
        const res = await updateScheduleVisit(item.id, { paid });
        this.syncViews({
          trips: upsert(this.data.trips, res.trip, true),
          visits: upsert(this.data.visits, res.visit),
        });
      }

      this.showToast(
        paid
          ? `已标记 ${item.owner} 已收款 ¥${item.totalYuanText}`
          : `已标记 ${item.owner} 为待收款`,
      );
    } catch (error) {
      this.showToast(getErrorMessage(error, "更新收款状态失败"));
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

    rts.delete(this);
  },

  onVisitDeleted(e) {
    const id = e.detail.deletedVisitId ?? "";
    const rm = this.data.visits.find((v) => v.id === id);
    this.setData({ sht: "" });
    this.syncViews({
      trips: e.detail.trip
        ? upsert(this.data.trips, e.detail.trip, true)
        : rm?.tripId
          ? this.data.trips.filter((t) => t.id !== rm.tripId)
          : this.data.trips,
      vid: getRt(this).vid === id ? "" : undefined,
      visits: this.data.visits.filter((v) => v.id !== id),
    });
    this.showToast(e.detail.toastMessage ?? "已删除此次上门");
  },

  async onVisitStatus(e) {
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
      this.syncViews({
        trips: upsert(this.data.trips, res.trip, true),
        visits: upsert(this.data.visits, res.visit),
      });
      this.showToast(
        status === "live"
          ? `已开始上门 · ${v.pet}`
          : status === "done"
            ? `${v.pet} 已完成打卡`
            : `${v.pet} 已重开`,
      );
    } catch (error) {
      this.showToast(getErrorMessage(error, "更新状态失败"));
    } finally {
      this.setData({ busyV: "" });
    }
  },

  onVisitUpdated(e) {
    if (!e.detail.visit) {
      return;
    }

    this.syncViews({
      trips: upsert(this.data.trips, e.detail.trip, true),
      visits: upsert(this.data.visits, e.detail.visit),
    });

    if (e.detail.toastMessage) {
      this.showToast(e.detail.toastMessage);
    }
  },

  openBooking(date, clientId = "") {
    this.setData({
      bkCid: clientId,
      bkDate: date || this.data.sel,
      sht: "booking",
    });
  },

  openShare(kind, id = "") {
    const rt = getRt(this);
    const req = rt.shReq + 1;
    rt.shReq = req;
    rt.shPay = null;

    if (kind === "invoice") {
      const it = this.data.bill.items.find((x) => x.id === id);

      if (!it?.invoiceShareCode) {
        this.showToast("该账单暂不可转发");
        return;
      }

      const path = `/pages/v2/invoice/index?code=${encodeURIComponent(it.invoiceShareCode)}`;
      rt.shRetry = null;
      rt.shPay = {
        imageUrl: "",
        path,
        title: `${it.owner} · ${it.pet} 的上门服务账单 ¥${it.totalYuanText}`,
      };
      this.setData({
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
    const setSh = (p: Partial<ShareView>) =>
      this.setData({ sh: mkSh(title, p) });
    rt.shRetry = () => this.openShare(kind, id);
    this.setData({ sh: mkSh(title, { loading: true }), sht: "share" });

    if (kind === "intake") {
      void createIntakeInvite()
        .then((inv) => {
          if (rt.shReq !== req || this.data.sht !== "share") {
            return;
          }

          const path = `/pages/v2/intake/index?code=${encodeURIComponent(inv.code)}`;
          rt.shPay = {
            imageUrl: "",
            path,
            title: `${inv.sitterName || this.data.sitter?.name || "宠托师"} 邀请你填写宠物档案`,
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
          if (rt.shReq !== req || this.data.sht !== "share") {
            return;
          }

          setSh({ error: getErrorMessage(err, "生成建档链接失败，请重试") });
        });
      return;
    }

    const v = this.data.visits.find((x) => x.id === id);

    if (!v) {
      this.onCloseSheet();
      return;
    }

    void createVisitReport(id)
      .then((rep) => {
        if (rt.shReq !== req || this.data.sht !== "share") {
          return;
        }

        const path = `/pages/report/index?code=${encodeURIComponent(rep.shareCode)}`;
        this.syncViews({
          visits: this.data.visits.map((x) =>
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
        if (rt.shReq !== req || this.data.sht !== "share") {
          return;
        }

        setSh({ error: getErrorMessage(err, "生成喂养报告失败，请重试") });
      });
  },

  showToast(msg, action = null) {
    const rt = getRt(this);

    if (rt.tT !== null) {
      clearTimeout(rt.tT);
    }

    rt.tAct = action;
    this.setData({ tst: { act: action ? action.label : "", msg, vis: true } });
    rt.tT = setTimeout(
      () => {
        rt.tT = null;
        rt.tAct = null;
        this.setData({ tst: { act: "", msg: "", vis: false } });
      },
      action ? 5500 : 3200,
    );
  },

  syncNav(w, h) {
    const m = getNavBarMetrics(20, w);
    const vp =
      w !== undefined && h !== undefined
        ? getViewportMetrics({ windowHeight: h, windowWidth: w })
        : getViewportMetrics();
    const l = Math.max(14, vp.safeAreaLeft + 14);
    const r = Math.max(m.capsuleRightInset, vp.safeAreaRight + 14);
    const ws = Math.max(10, vp.safeAreaLeft + 8, vp.safeAreaRight + 8);
    this.setData({
      nav: {
        bar: `min-height:${String(m.capsuleHeight)}px;padding-left:${String(l)}px;padding-right:${String(r)}px;`,
        bp: m.navBottomPadding,
        sp: `height:${String(104 + vp.safeAreaBottom)}px;`,
        tp: m.capsuleTop,
        wk: `padding-left:${String(ws)}px;padding-right:${String(ws)}px;`,
      },
    });
  },

  syncViews(p = {}) {
    const rt = getRt(this);

    if (p.cid !== undefined) {
      rt.cid = p.cid;
    }

    if (p.vid !== undefined) {
      rt.vid = p.vid;
    }

    const d = this.data;
    const bFilt = p.bFilt ?? d.bFilt;
    const bMon = p.bMon ?? d.bMon;
    const clients = p.clients ?? d.clients;
    const cQ = p.cQ ?? d.cQ;
    const sel = p.sel ?? d.sel;
    const sitter = p.sitter !== undefined ? p.sitter : d.sitter;
    const today = p.today ?? d.today;
    const trips = p.trips ?? d.trips;
    const visits = p.visits ?? d.visits;
    const wkStart = p.wkStart ?? d.wkStart;
    const tl = buildDayTimeline(
      visits,
      trips,
      sel,
      today,
      p.now ?? getNowMinutes(),
    );
    const bill = buildMonthlyBilling(visits, trips, bMon, bFilt);
    const curV = rt.vid ? (visits.find((v) => v.id === rt.vid) ?? null) : null;

    this.setData({
      bFilt,
      bill,
      bMon,
      cl: buildClientList(clients, visits, cQ, today).map((x) => ({
        ...x,
        id: x.client.id,
      })),
      clients,
      cQ,
      curC: rt.cid ? (clients.find((c) => c.id === rt.cid) ?? null) : null,
      curT: curV?.tripId
        ? (trips.find((t) => t.id === curV.tripId) ?? null)
        : null,
      curV,
      hd: {
        back: sel !== today || wkStart !== startOfWeek(today),
        dateLbl: formatCnDate(sel),
        mon: formatMonthLabel(sel),
        mono: getSitterMonogram(sitter?.name),
        title: sel === today ? "今天" : formatCnDate(sel),
      },
      sel,
      sitter,
      tl,
      tli: tl.items.map((x) => ({ ...x, id: x.visit.id })),
      today,
      trips,
      visits,
      wk: buildWeekDays(wkStart, sel, today, visits),
      wkStart,
    });
  },
});
