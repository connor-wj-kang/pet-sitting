import type {
  BookingFrequency,
  PetSpecies,
  SitterClient,
  SitterServiceRate,
  SitterVisit,
  TwoWeekGridCell,
  VisitWindowId,
} from "../../utils/v2/types.js";

import { getErrorMessage } from "../../utils/api.js";
import { tapFeedback } from "../../utils/format.js";
import { createScheduleClient, createVisitBatch } from "../../utils/v2/api.js";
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
} from "../../utils/v2/calendar.js";
import {
  formatYuan,
  validateClientInput,
  validateVisitBatchInput,
  yuanToFen,
} from "../../utils/v2/schedule-helpers.js";
import { getSystemTheme, subscribeThemeChange } from "../../utils/wx-compat.js";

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
type SChip = { n: string; r: string; s: boolean };
type Tap = WechatMiniprogram.TouchEvent<object, object, Ds>;
type ValEv = WechatMiniprogram.CustomEvent<{ value: string }, object, Ds>;
type WChip = { h: string; id: VisitWindowId; l: string; s: boolean };

const defFr = (): BookingFrequency => "once";
const defSp = (): PetSpecies => "cat";
const defWins = (): VisitWindowId[] => ["morning"];
const isWin = (v: string): v is VisitWindowId =>
  v === "morning" || v === "midday" || v === "afternoon" || v === "evening";
const list = <T>(): T[] => [];
const locs = new WeakMap<object, SitterClient>();
const ph = (t = getSystemTheme()) =>
  t === "dark" ? "color: #a89d93;" : "color: #786b62;";
const QA_KEYS: Record<string, "qaa" | "qao" | "qap" | "qapt"> = {
  a: "qaa",
  o: "qao",
  p: "qap",
  pt: "qapt",
};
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
const unsubs = new WeakMap<object, () => void>();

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
  st: 0,
  sub: false,
  svc,
  wins: defWins(),
});

Component({
  data: {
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
    ph: ph(),
    rc: list<CChip>(),
    rdv: list<RDow>(),
    sc: list<SChip>(),
    sh: "点击选择服务",
    wc: list<WChip>(),
  },
  lifetimes: {
    attached() {
      this.setData({ ph: ph() });
      unsubs.set(
        this,
        subscribeThemeChange((t) => {
          this.setData({ ph: ph(t) });
        }),
      );
    },
    detached() {
      unsubs.get(this)?.();
      unsubs.delete(this);
      locs.delete(this);
    },
  },
  methods: {
    allC() {
      const loc = locs.get(this);
      const cs = this.data.clients;

      return !loc || cs.some((c) => c.id === loc.id) ? cs : [loc, ...cs];
    },
    eDates() {
      const d = this.data;

      if (d.fr !== "recurring") {
        return d.dts.slice().sort();
      }

      const td = d.todayIso || getTodayIso();

      return expandRecurringDates(d.bd >= td ? d.bd : td, d.rd, d.rw);
    },
    eSlots() {
      const d = this.data;

      return d.et
        ? [{ start: d.et }]
        : VISIT_WINDOWS.filter((w) => d.wins.includes(w.id)).map((w) => ({
            start: w.defaultStart,
          }));
    },
    findC(id: string): null | SitterClient {
      return id ? (this.allC().find((c) => c.id === id) ?? null) : null;
    },
    initDraft() {
      const d = this.data;
      locs.delete(this);
      const bd = d.prefillDate || d.todayIso || getTodayIso();
      const c = this.findC(d.prefillClientId);
      const svc = this.pickSvc(c);
      this.patch(mkDraft(bd, c, svc, this.rateFor(c, svc)));
    },
    mark(next: Record<string, unknown>) {
      this.patch({ dir: true, ...next });
    },
    onAct(e: Tap) {
      const d = this.data;
      const ds = e.currentTarget.dataset;
      const [a, p] = (ds.a ?? "").split(":");
      const v = p ?? String(ds.v ?? "");
      const num = Number(v);

      if (a === "clrq") {
        this.patch({ sq: "" });
        return;
      }

      tapFeedback();

      if (a === "qa") {
        this.setData({ qa: !d.qa });
      } else if (a === "mo") {
        this.setData({ mo: !d.mo });
      } else if (a === "qash") {
        this.triggerEvent("shareintake", { fromBooking: true });
      } else if (a === "qasp") {
        this.setData({ qasp: v === "dog" ? "dog" : "cat" });
      } else if (a === "qaf") {
        this.patch({ qa: true, qao: d.sq.trim(), sq: "" });
      } else if (a === "qasv") {
        void this.saveQa();
      } else if (a === "c") {
        const c = this.findC(v);

        if (c) {
          this.pickC(c);
        }
      } else if (a === "pet" && v) {
        this.mark({ pids: tog(d.pids, v) });
      } else if (a === "svc" && v) {
        const drf = this.rateFor(this.findC(d.cid), v);
        this.mark({ drf, ...(!d.ro ? { ry: formatYuan(drf) } : {}), svc: v });
      } else if (
        a === "fr" &&
        (v === "once" || v === "multi" || v === "recurring")
      ) {
        this.mark({
          dts: v === "once" ? [d.dts[0] ?? (d.bd || getTodayIso())] : d.dts,
          fr: v,
        });
      } else if (a === "sh" && Number.isFinite(num)) {
        this.patch({ cs: addDays(d.cs, num) });
      } else if (a === "day" && v) {
        this.mark({ dts: d.fr === "once" ? [v] : tog(d.dts, v).sort() });
      } else if (a === "dow" && Number.isInteger(num) && num >= 0 && num <= 6) {
        this.mark({ rd: tog(d.rd, num, 1) });
      } else if (a === "wks" && (num === 2 || num === 4)) {
        this.mark({ rw: num });
      } else if (a === "win" && isWin(v)) {
        this.mark({ et: "", wins: d.et ? [v] : tog(d.wins, v, 1) });
      } else if (a === "hol") {
        this.mark({
          ro: true,
          ry: formatYuan(Math.max(100, Math.round((d.drf * 1.2) / 100) * 100)),
        });
      } else if (a === "rst") {
        this.mark({ ro: false, ry: formatYuan(d.drf) });
      } else if (a === "st" && Number.isFinite(num)) {
        const cur = Math.round(yuanToFen(d.ry) / 100) || 1;
        this.mark({ ro: true, ry: String(Math.max(1, cur + num)) });
      } else if (a === "pd") {
        this.mark({ pd: v === "1" });
      } else if (a === "clrx") {
        this.mark({ et: "" });
      }
    },
    onClose() {
      const d = this.data;

      if (d.sub || d.qas) {
        return;
      }

      if (d.dir) {
        this.setData({ dis: true });
      } else {
        this.triggerEvent("close");
      }
    },
    onD(e: WechatMiniprogram.BaseEvent) {
      const ok = e.type === "confirm";
      this.setData({ ...(ok ? { dir: false } : {}), dis: false });

      if (ok) {
        this.triggerEvent("close");
      }
    },
    onEmptyQa() {
      this.setData({ qa: true });
    },
    onEmptyShare() {
      this.triggerEvent("shareintake", { fromBooking: true });
    },
    onInp(e: ValEv) {
      const f = e.currentTarget.dataset.f ?? "";
      const v = e.detail.value;

      if (f === "q") {
        this.patch({ sq: v });
      } else if (f === "r") {
        this.mark({ ro: true, ry: v });
      } else if (f === "n") {
        this.mark({ nt: v });
      } else if (f === "e" && v) {
        tapFeedback();
        this.mark({ et: v });
      } else {
        const key = QA_KEYS[f];

        if (key) {
          this.setData({ [key]: v });
        }
      }
    },
    async onSubmit() {
      const d = this.data;

      if (d.cd || d.sub) {
        return;
      }

      const dates = this.eDates();
      const base = {
        clientId: d.cid,
        dates,
        petIds: d.pids,
        rateFen: yuanToFen(d.ry),
        service: d.svc,
        slots: this.eSlots(),
      };
      const chk = validateVisitBatchInput(base);

      if (!chk.valid) {
        this.toast(chk.error);
        return;
      }

      tapFeedback();
      this.setData({ sub: true });

      try {
        const res = await createVisitBatch({
          ...base,
          note: d.nt.trim(),
          paid: d.pd,
        });
        this.setData({ dir: false, sub: false });
        this.triggerEvent("booked", {
          batchId: res.batchId,
          dates,
          trip: res.trip,
          visits: res.visits,
        });
      } catch (err) {
        this.setData({ sub: false });
        this.toast(getErrorMessage(err, "保存排单失败，请重试"));
      }
    },
    patch(next: Record<string, unknown>) {
      this.setData(next, () => {
        this.refresh();
      });
    },
    pickC(c: SitterClient) {
      const svc = this.pickSvc(c);
      const drf = this.rateFor(c, svc);
      this.mark({
        cid: c.id,
        drf,
        pids: c.pets.map((p) => p.id),
        qa: false,
        ...(!this.data.ro ? { ry: formatYuan(drf) } : {}),
        sq: "",
        svc,
      });
    },
    pickSvc(c: null | SitterClient) {
      return (
        c?.lastService ||
        (c?.pets[0]?.species === "dog"
          ? "上门遛狗"
          : (this.data.services[0]?.name ?? "上门喂猫"))
      );
    },
    rateFor(c: null | SitterClient, svc: string) {
      const svs = this.data.services;
      const cr = c && c.defaultRateFen > 0 ? c.defaultRateFen : 0;

      return (
        (c?.lastService === svc ? cr : 0) ||
        svs.find((s) => s.name === svc)?.rateFen ||
        cr ||
        svs[0]?.rateFen ||
        6800
      );
    },
    refresh() {
      const d = this.data;
      const all = this.allC();
      const c = this.findC(d.cid);
      const q = d.sq.trim().toLowerCase();
      const td = d.todayIso || getTodayIso();
      const dts = this.eDates();
      const sls = this.eSlots();
      const cs = d.cs || startOfWeek(td);
      const exW = d.et ? getWindowForTime(d.et).id : null;
      const rf = yuanToFen(d.ry);
      const n = dts.length * sls.length;
      const cd = d.sub || !c || d.pids.length === 0 || n === 0;
      const cl = d.sub
        ? "保存中..."
        : !c
          ? "请先选择客户"
          : d.pids.length === 0 || n === 0
            ? "请选择宠物与日期"
            : `保存 ${String(n)} 次上门 · ¥${formatYuan(n * rf)}`;

      this.setData({
        cc: buildTwoWeekGrid(cs, d.dts, td),
        cd,
        cfl:
          detectWindowConflict(d.visits, dts, sls, c?.compound)?.message ?? "",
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
              c: d.pids.includes(p.id),
              id: p.id,
              n: p.name,
              sp: p.species === "cat" ? "猫" : "狗",
            }))
          : [],
        rc: all.slice(0, 6).map((x) => ({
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
        sc: d.services.map((s) => ({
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
      });
    },
    async saveQa() {
      const d = this.data;

      if (d.qas) {
        return;
      }

      const owner = d.qao.trim();
      const pn = d.qapt.trim();
      const sp = d.qasp;
      const cat = sp === "cat";
      const svc = cat ? "上门喂猫" : "上门遛狗";
      const rateFen = this.rateFor(null, svc);
      const chk = validateClientInput({
        defaultRateFen: rateFen,
        owner,
        pets: [{ name: pn, species: sp }],
        phone: d.qap,
      });

      if (!chk.valid) {
        this.toast(chk.error);
        return;
      }

      this.setData({ qas: true });
      const pts = d.qaa.trim().split(/\s+/).filter(Boolean);

      try {
        const created = await createScheduleClient({
          compound: pts[0] ?? "",
          defaultChecklist: cat
            ? ["喂粮换水", "铲猫砂", "拍视频反馈"]
            : ["遛弯30分钟", "换水擦爪", "拍视频反馈"],
          defaultRateFen: rateFen,
          lastService: svc,
          owner,
          pets: [{ name: pn, species: sp }],
          phone: d.qap.trim(),
          unit: pts.slice(1).join(" "),
        });
        locs.set(this, created);
        this.setData(QA_RST);
        this.triggerEvent("clientcreated", { client: created });
        this.pickC(created);
        this.toast(`已建档并选中 ${created.owner}`);
      } catch (err) {
        this.setData({ qas: false });
        this.toast(getErrorMessage(err, "快速建档失败，请重试"));
      }
    },
    toast(message: string) {
      this.triggerEvent("toast", { message });
    },
  },
  observers: {
    "clients, services, visits"() {
      if (this.data.open) {
        this.refresh();
      }
    },
    open(o: boolean) {
      if (o) {
        this.initDraft();
      } else {
        this.setData({ dis: false });
      }
    },
  },
  properties: {
    clients: { type: Array, value: list<SitterClient>() },
    open: { type: Boolean, value: false },
    prefillClientId: { type: String, value: "" },
    prefillDate: { type: String, value: "" },
    services: { type: Array, value: list<SitterServiceRate>() },
    todayIso: { type: String, value: "" },
    visits: { type: Array, value: list<SitterVisit>() },
  },
});
