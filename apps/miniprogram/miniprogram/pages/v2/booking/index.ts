import type { V2ScheduleSnapshot } from "../../../utils/v2/modal-route.js";
import type {
  BookingFrequency,
  PetSpecies,
  SitterClient,
  SitterServiceRate,
  TwoWeekGridCell,
  VisitWindowId,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  createScheduleClient,
  createVisitBatch,
} from "../../../utils/v2/api.js";
import {
  addDays,
  buildTwoWeekGrid,
  detectWindowConflict,
  expandRecurringDates,
  formatCnDate,
  formatDateSpan,
  getTodayIso,
  getWindowForTime,
  startOfWeek,
  VISIT_WINDOWS,
  WEEKDAYS,
} from "../../../utils/v2/calendar.js";
import {
  applyBookingCreated,
  applyClientCreated,
  bindModalShell,
  createModalPageData,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  validateClientInput,
  validateVisitBatchInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type BData = ReturnType<typeof createModalPageData> &
  ReturnType<typeof mkDraft> & {
    cc: TwoWeekGridCell[];
    cd: boolean;
    cfl: string;
    cl: string;
    cnt: string;
    cr: string;
    dd: Dd[];
    dh: string[];
    hc: boolean;
    hs: string;
    ms: string;
    pc: PChk[];
    rc: CChip[];
    rdv: RDow[];
    sc: SChip[];
    sh: string;
    wc: WChip[];
  };
type BInst = { data: BData; setData: (p: Partial<BData>) => void };
type CChip = {
  id: string;
  o: string;
  p: string;
  pu: string;
  s: boolean;
  sp: PetSpecies;
};
type Dd = { c: string; id: string; o: string; p: string };
type Ds = { a?: string; f?: string; v?: number | string };
type PChk = { c: boolean; id: string; n: string; sp: string };
type RDow = { d: number; l: string; s: boolean };
type Rt = {
  nested: boolean;
  prefillClientId: string;
  prefillDate: string;
  sh: null | ReturnType<typeof bindModalShell>;
  unsub: (() => void) | null;
};
type SChip = { n: string; r: string; s: boolean };
type WChip = { h: string; id: VisitWindowId; l: string; s: boolean };

const EXIT_MSG = "放弃当前未保存的排单草稿？";
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const QA_KEYS: Record<string, "qaa" | "qao" | "qap" | "qapt"> = {
  a: "qaa",
  o: "qao",
  p: "qap",
  pt: "qapt",
};
const defFr = (): BookingFrequency => "once";
const defSp = (): PetSpecies => "cat";
const defWins = (): VisitWindowId[] => ["morning"];
const isWin = (v: string): v is VisitWindowId =>
  v === "morning" || v === "midday" || v === "afternoon" || v === "evening";
const list = <T>(): T[] => [];
const QA_RST = {
  qa: false,
  qaa: "",
  qao: "",
  qap: "",
  qapt: "",
  qas: false,
  qasp: defSp(),
};
const tog = <T>(a: readonly T[], v: T, min = 0): T[] =>
  a.includes(v)
    ? a.length > min
      ? a.filter((x) => x !== v)
      : [...a]
    : [...a, v];

const rts = new WeakMap<object, Rt>();
const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = {
    nested: false,
    prefillClientId: "",
    prefillDate: "",
    sh: null,
    unsub: null,
  };
  rts.set(o, nx);

  return nx;
};

const mkDraft = (
  bd = "",
  c: null | SitterClient = null,
  svc = "上门喂猫",
  drf = 6800,
) => ({
  ...QA_RST,
  bd,
  cid: c ? c.id : "",
  cs: bd ? startOfWeek(bd) : "",
  dir: false,
  dis: false,
  drf,
  dts: bd ? [bd] : list<string>(),
  et: "",
  fr: defFr(),
  mo: false,
  nt: "",
  pd: false,
  pids: c ? c.pets.map((p) => p.id) : list<string>(),
  rd: [1, 3, 5],
  ro: false,
  rw: 2,
  ry: formatYuan(drf),
  sq: "",
  sub: false,
  svc,
  wins: defWins(),
});

const hasQaDraft = (d: Pick<BData, "qaa" | "qao" | "qap" | "qapt">): boolean =>
  Boolean(d.qao.trim() || d.qap.trim() || d.qaa.trim() || d.qapt.trim());

const isDraftDirty = (
  d: Pick<BData, "dir" | "qaa" | "qao" | "qap" | "qapt">,
): boolean => d.dir || hasQaDraft(d);

const dirty = (p: BInst, on: boolean) =>
  getRt(p).sh?.setExitAlert(on, EXIT_MSG);

const toast = (p: BInst, msg: string) => getRt(p).sh?.showToast(msg);

const findClient = (
  clients: readonly SitterClient[],
  id: string,
): null | SitterClient =>
  id ? (clients.find((c) => c.id === id) ?? null) : null;

const pickSvc = (
  c: null | SitterClient,
  services: readonly SitterServiceRate[],
): string =>
  c?.lastService ||
  (c?.pets[0]?.species === "dog"
    ? "上门遛狗"
    : (services[0]?.name ?? "上门喂猫"));

const rateFor = (
  c: null | SitterClient,
  svc: string,
  services: readonly SitterServiceRate[],
): number => {
  const cr = c && c.defaultRateFen > 0 ? c.defaultRateFen : 0;

  return (
    (c?.lastService === svc ? cr : 0) ||
    services.find((s) => s.name === svc)?.rateFen ||
    cr ||
    services[0]?.rateFen ||
    6800
  );
};

const eDates = (
  d: Pick<BData, "bd" | "dts" | "fr" | "rd" | "rw">,
  todayIso: string,
): string[] => {
  if (d.fr !== "recurring") {
    return d.dts.slice().sort();
  }

  return expandRecurringDates(d.bd >= todayIso ? d.bd : todayIso, d.rd, d.rw);
};

const eSlots = (d: Pick<BData, "et" | "wins">): Array<{ start: string }> =>
  d.et
    ? [{ start: d.et }]
    : VISIT_WINDOWS.filter((w) => d.wins.includes(w.id)).map((w) => ({
        start: w.defaultStart,
      }));

const buildDerived = (
  d: BData,
  snap: V2ScheduleSnapshot,
  todayIso: string,
): Pick<
  BData,
  | "cc"
  | "cd"
  | "cfl"
  | "cl"
  | "cnt"
  | "cr"
  | "dd"
  | "hc"
  | "hs"
  | "ms"
  | "pc"
  | "rc"
  | "rdv"
  | "sc"
  | "sh"
  | "wc"
> => {
  const all = snap.clients;
  const c = findClient(all, d.cid);
  const activePids = c
    ? d.pids.filter((pid) => c.pets.some((pt) => pt.id === pid))
    : [];
  const q = d.sq.trim().toLowerCase();
  const dts = eDates(d, todayIso);
  const sls = eSlots(d);
  const cs = d.cs || startOfWeek(todayIso);
  const exW = d.et ? getWindowForTime(d.et).id : null;
  const rf = yuanToFen(d.ry);
  const n = dts.length * sls.length;
  const cd = d.sub || !c || activePids.length === 0 || n === 0;
  const cl = d.sub
    ? "保存中..."
    : !c
      ? "请先选择客户"
      : activePids.length === 0 || n === 0
        ? "请选择宠物与日期"
        : `保存 ${String(n)} 次上门 · ¥${formatYuan(n * rf)}`;
  const topClients = all.slice(0, 6);
  const recentClients =
    c && !topClients.some((x) => x.id === c.id)
      ? [c, ...all.slice(0, 5)]
      : topClients;

  return {
    cc: buildTwoWeekGrid(cs, d.dts, todayIso),
    cd,
    cfl:
      detectWindowConflict(snap.visits, dts, sls, c?.compound)?.message ?? "",
    cl,
    cnt:
      dts.length > 0
        ? `${String(dts.length)}天 · ${formatDateSpan(dts)}`
        : "请选择日期",
    cr: `${formatCnDate(cs)} – ${formatCnDate(addDays(cs, 13))}`,
    dd: q
      ? all
          .filter((x) =>
            `${x.owner} ${x.compound} ${x.unit} ${x.pets.map((p) => p.name).join(" ")}`
              .toLowerCase()
              .includes(q),
          )
          .slice(0, 5)
          .map((x) => ({
            c: x.compound,
            id: x.id,
            o: x.owner,
            p: x.pets.map((p) => p.name).join(" & "),
          }))
      : [],
    hc: c !== null,
    hs: c
      ? [
          `${c.compound} ${c.unit}`.trim(),
          c.accessHint,
          `${String(c.defaultChecklist.length)}项护理`,
          `¥${formatYuan(c.defaultRateFen)}`,
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
    ms: `${d.pd ? "已收款" : "待收款"} · ¥${formatYuan(rf)}/次${d.nt.trim() ? " · 备注" : ""}`,
    pc: c
      ? c.pets.map((p) => ({
          c: activePids.includes(p.id),
          id: p.id,
          n: p.name,
          sp: p.species === "cat" ? "猫" : "狗",
        }))
      : [],
    rc: recentClients.map((x) => ({
      id: x.id,
      o: x.owner,
      p: `${x.pets[0]?.name ?? ""}${x.pets.length > 1 ? ` +${String(x.pets.length - 1)}` : ""}`,
      pu: x.photoUrl,
      s: x.id === d.cid,
      sp: x.pets[0]?.species ?? "cat",
    })),
    rdv: WEEKDAYS.map((w) => ({
      d: w.dow,
      l: w.fullLabel,
      s: d.rd.includes(w.dow),
    })),
    sc: snap.services.map((s) => ({
      n: s.name,
      r: `¥${formatYuan(c && c.lastService === s.name && c.defaultRateFen > 0 ? c.defaultRateFen : s.rateFen)}`,
      s: s.name === d.svc,
    })),
    sh: c ? `已默认${c.owner}上次服务` : "点击选择服务",
    wc: VISIT_WINDOWS.map((w) => ({
      h: w.hoursLabel,
      id: w.id,
      l: w.label,
      s: exW ? exW === w.id : d.wins.includes(w.id),
    })),
  };
};

const applyPatch = (p: BInst, patch: Partial<BData>, syncAlert = true) => {
  const next: BData = { ...p.data, ...patch };
  const derived = buildDerived(next, getScheduleSnapshot(), getTodayIso());

  if (syncAlert) {
    dirty(p, isDraftDirty(next));
  }

  p.setData({ ...patch, ...derived });
};

const syncDerived = (p: BInst) => {
  p.setData(buildDerived(p.data, getScheduleSnapshot(), getTodayIso()));
};

const mark = (p: BInst, patch: Partial<BData>) => {
  applyPatch(p, { ...patch, dir: true });
};

const pickClient = (p: BInst, c: SitterClient, extra: Partial<BData> = {}) => {
  const snap = getScheduleSnapshot();
  const svc = pickSvc(c, snap.services);
  const drf = rateFor(c, svc, snap.services);
  mark(p, {
    ...extra,
    cid: c.id,
    drf,
    pids: c.pets.map((pt) => pt.id),
    qa: false,
    ...(!p.data.ro ? { ry: formatYuan(drf) } : {}),
    sq: "",
    svc,
  });
};

const initDraft = (p: BInst) => {
  const rt = getRt(p);
  const snap = getScheduleSnapshot();
  const td = getTodayIso();
  const bd = rt.prefillDate || td;
  const c = findClient(snap.clients, rt.prefillClientId);
  const svc = pickSvc(c, snap.services);
  const drf = rateFor(c, svc, snap.services);

  applyPatch(p, {
    ...mkDraft(bd, c, svc, drf),
    err: "",
    loading: false,
  });
};

const boot = (p: BInst) => {
  void getRt(p).sh?.runBoot("加载排单数据失败，请重试", () => initDraft(p));
};

const openIntakeShare = () => {
  navigateToModalPage("/pages/v2/share/index?kind=intake&nested=1", {
    nested: true,
  });
};

const saveQa = async (p: BInst) => {
  const d = p.data;

  if (d.qas) {
    return;
  }

  const snap = getScheduleSnapshot();
  const owner = d.qao.trim();
  const pn = d.qapt.trim();
  const sp = d.qasp;
  const cat = sp === "cat";
  const svc = cat ? "上门喂猫" : "上门遛狗";
  const rateFen = rateFor(null, svc, snap.services);
  const chk = validateClientInput({
    defaultRateFen: rateFen,
    owner,
    pets: [{ name: pn, species: sp }],
    phone: d.qap,
  });

  if (!chk.valid) {
    toast(p, chk.error);
    return;
  }

  p.setData({ qas: true });
  const parts = d.qaa.trim().split(/\s+/).filter(Boolean);

  try {
    const created = await createScheduleClient({
      compound: parts[0] ?? "",
      defaultChecklist: cat
        ? ["喂粮换水", "铲猫砂", "拍视频反馈"]
        : ["遛弯30分钟", "换水擦爪", "拍视频反馈"],
      defaultRateFen: rateFen,
      lastService: svc,
      owner,
      pets: [{ name: pn, species: sp }],
      phone: d.qap.trim(),
      unit: parts.slice(1).join(" "),
    });
    applyClientCreated(created);

    if (rts.has(p)) {
      pickClient(p, created, QA_RST);
      toast(p, `已建档并选中 ${created.owner}`);
    }
  } catch (err) {
    if (rts.has(p)) {
      p.setData({ qas: false });
      toast(p, getErrorMessage(err, "快速建档失败，请重试"));
    }
  }
};

const bData: BData = {
  ...createModalPageData(),
  ...mkDraft(),
  cc: list<TwoWeekGridCell>(),
  cd: true,
  cfl: "",
  cl: "请先选择客户",
  cnt: "1天",
  cr: "",
  dd: list<Dd>(),
  dh: WEEKDAYS.map((w) => w.shortLabel),
  hc: false,
  hs: "",
  ms: "待收款 · ¥68/次",
  pc: list<PChk>(),
  rc: list<CChip>(),
  rdv: list<RDow>(),
  sc: list<SChip>(),
  sh: "点击选择服务",
  wc: list<WChip>(),
};

Page({
  data: bData,

  onAct(e: { currentTarget: { dataset: Ds } }) {
    const d = this.data;
    const ds = e.currentTarget.dataset;
    const [a, p] = (ds.a ?? "").split(":");
    const v = p ?? String(ds.v ?? "");
    const num = Number(v);

    if (a === "clrq") {
      applyPatch(this, { sq: "" }, false);
      return;
    }

    tapFeedback();

    if (a === "qa") {
      this.setData({ qa: !d.qa });
    } else if (a === "mo") {
      this.setData({ mo: !d.mo });
    } else if (a === "qash") {
      openIntakeShare();
    } else if (a === "qasp") {
      this.setData({ qasp: v === "dog" ? "dog" : "cat" });
    } else if (a === "qaf") {
      applyPatch(this, { qa: true, qao: d.sq.trim(), sq: "" });
    } else if (a === "qasv") {
      void saveQa(this);
    } else if (a === "c") {
      const c = findClient(getScheduleSnapshot().clients, v);

      if (c) {
        pickClient(this, c);
      }
    } else if (a === "pet" && v) {
      mark(this, { pids: tog(d.pids, v) });
    } else if (a === "svc" && v) {
      const snap = getScheduleSnapshot();
      const drf = rateFor(findClient(snap.clients, d.cid), v, snap.services);
      mark(this, { drf, ...(!d.ro ? { ry: formatYuan(drf) } : {}), svc: v });
    } else if (
      a === "fr" &&
      (v === "once" || v === "multi" || v === "recurring")
    ) {
      mark(this, {
        dts: v === "once" ? [d.dts[0] ?? (d.bd || getTodayIso())] : d.dts,
        fr: v,
      });
    } else if (a === "sh" && Number.isFinite(num)) {
      applyPatch(
        this,
        { cs: addDays(d.cs || startOfWeek(getTodayIso()), num) },
        false,
      );
    } else if (a === "day" && v) {
      mark(this, { dts: d.fr === "once" ? [v] : tog(d.dts, v).sort() });
    } else if (a === "dow" && Number.isInteger(num) && num >= 0 && num <= 6) {
      mark(this, { rd: tog(d.rd, num, 1) });
    } else if (a === "wks" && (num === 2 || num === 4)) {
      mark(this, { rw: num });
    } else if (a === "win" && isWin(v)) {
      mark(this, { et: "", wins: d.et ? [v] : tog(d.wins, v, 1) });
    } else if (a === "hol") {
      mark(this, {
        ro: true,
        ry: formatYuan(Math.max(100, Math.round((d.drf * 1.2) / 100) * 100)),
      });
    } else if (a === "rst") {
      mark(this, { ro: false, ry: formatYuan(d.drf) });
    } else if (a === "st" && Number.isFinite(num)) {
      const cur = Math.round(yuanToFen(d.ry) / 100) || 1;
      mark(this, { ro: true, ry: String(Math.max(1, cur + num)) });
    } else if (a === "pd") {
      mark(this, { pd: v === "1" });
    } else if (a === "clrx") {
      mark(this, { et: "" });
    }
  },

  onClose() {
    const d = this.data;

    if (d.sub || d.qas) {
      return;
    }

    tapFeedback();

    if (isDraftDirty(d)) {
      this.setData({ dis: true });
    } else {
      navigateBackModal(1);
    }
  },

  onDiscard(e: { type: string }) {
    const ok = e.type === "confirm";

    if (ok) {
      dirty(this, false);
      this.setData({ ...QA_RST, dir: false, dis: false });
      navigateBackModal(1);
    } else {
      this.setData({ dis: false });
    }
  },

  onEmptyQa() {
    this.setData({ qa: true });
  },

  onEmptyShare() {
    openIntakeShare();
  },

  onInp(e: { currentTarget: { dataset: Ds }; detail: { value: string } }) {
    const d = this.data;
    const f = e.currentTarget.dataset.f ?? "";
    const v = e.detail.value;

    if (f === "q") {
      applyPatch(this, { sq: v }, false);
    } else if (f === "r") {
      mark(this, { ro: true, ry: v });
    } else if (f === "n") {
      mark(this, { nt: v });
    } else if (f === "e" && v) {
      tapFeedback();
      mark(this, { et: v });
    } else {
      const key = QA_KEYS[f];

      if (key) {
        const next = { ...d, [key]: v };
        dirty(this, isDraftDirty(next));
        this.setData({ [key]: v });
      }
    }
  },

  onLoad(opts) {
    const rt = getRt(this);
    const rawDate = safeDecodeParam(opts.date);
    rt.prefillDate = ISO_DATE_RE.test(rawDate) ? rawDate : "";
    rt.prefillClientId = safeDecodeParam(opts.clientId);
    rt.nested = opts.nested === "1";
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);
    rt.unsub?.();
    rt.unsub = subscribeScheduleStore(() => {
      if (!this.data.loading && !this.data.err) {
        syncDerived(this);
      }
    });

    if (getScheduleSnapshot().loaded) {
      initDraft(this);
    } else {
      boot(this);
    }
  },

  onReady() {
    getRt(this).sh?.sync();
  },

  onRetry() {
    tapFeedback();
    boot(this);
  },

  onShow() {
    const rt = getRt(this);
    rt.sh?.onShow();

    if (!this.data.loading && !this.data.err && getScheduleSnapshot().loaded) {
      syncDerived(this);
    }
  },

  async onSubmit() {
    const d = this.data;

    if (d.cd || d.sub) {
      return;
    }

    const snap = getScheduleSnapshot();
    const client = findClient(snap.clients, d.cid);
    const activePids = client
      ? d.pids.filter((pid) => client.pets.some((pt) => pt.id === pid))
      : [];
    const dates = eDates(d, getTodayIso());
    const base = {
      clientId: d.cid,
      dates,
      petIds: activePids,
      rateFen: yuanToFen(d.ry),
      service: d.svc,
      slots: eSlots(d),
    };
    const chk = validateVisitBatchInput(base);

    if (!chk.valid) {
      toast(this, chk.error);
      return;
    }

    const nested = getRt(this).nested;
    tapFeedback();
    applyPatch(this, { sub: true }, false);

    try {
      const res = await createVisitBatch({
        ...base,
        note: d.nt.trim(),
        paid: d.pd,
      });

      if (rts.has(this)) {
        dirty(this, false);
        this.setData({ dir: false, sub: false });
      }

      applyBookingCreated({
        batchId: res.batchId,
        dates,
        trip: res.trip,
        visits: res.visits,
      });

      if (rts.has(this)) {
        navigateBackModal(nested ? 2 : 1);
      }
    } catch (err) {
      if (rts.has(this)) {
        applyPatch(this, { sub: false }, false);
        toast(this, getErrorMessage(err, "保存排单失败，请重试"));
      }
    }
  },

  onToastDismiss() {
    getRt(this).sh?.dismissToast();
  },

  onUnload() {
    const rt = rts.get(this);

    if (rt) {
      rt.sh?.unbind();
      rt.unsub?.();
      rts.delete(this);
    }
  },
});
