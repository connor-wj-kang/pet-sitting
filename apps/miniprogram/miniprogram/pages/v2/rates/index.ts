import type {
  SitterServiceRate,
  SitterServiceRateInput,
  SitterSummary,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import { saveServiceRates } from "../../../utils/v2/api.js";
import {
  applyServicesSaved,
  bindModalShell,
  createModalPageData,
  getScheduleSnapshot,
  navigateBackModal,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  getSitterMonogram,
  validateServiceRateInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type CMode = "" | "discard";
type Draft = {
  c: boolean;
  id?: string;
  k: string;
  m: number;
  n: string;
  r: string;
};
type Ds = { a?: string; f?: string; i?: number | string };
type Inp = WechatMiniprogram.Input & { currentTarget: { dataset: Ds } };
type RData = ReturnType<typeof createModalPageData> & {
  ae: boolean;
  cm: CMode;
  cmsg: string;
  ct: string;
  dir: boolean;
  dr: Draft[];
  mn: string;
  nd: string;
  nn: string;
  no: boolean;
  nr: string;
  sitter: null | SitterSummary;
  sv: boolean;
  tt: string;
};
type RInst = { data: RData; setData: (p: Partial<RData>) => void };
type Rt = {
  baseSig: string;
  sh: null | ReturnType<typeof bindModalShell>;
  unsub: (() => void) | null;
};
type Tap = WechatMiniprogram.TouchEvent<object, object, Ds>;

const CLR: { cm: CMode; cmsg: string; ct: string } = {
  cm: "",
  cmsg: "",
  ct: "",
};
const EXIT = "当前有未保存的价目表修改，确定离开吗？";
const NEW_F: Record<string, "nd" | "nn" | "nr"> = { d: "nd", n: "nn", r: "nr" };
const NEW_RST = { nd: "30", nn: "", no: false, nr: "98" };
const rts = new WeakMap<object, Rt>();

const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = { baseSig: "[]", sh: null, unsub: null };
  rts.set(o, nx);

  return nx;
};

const toDrafts = (services: readonly SitterServiceRate[]): Draft[] =>
  services.map((s, idx) => ({
    c: s.isCustom,
    id: s.id,
    k: s.id || `s_${String(idx)}`,
    m: s.durationMinutes,
    n: s.name,
    r: formatYuan(s.rateFen),
  }));

const sigOf = (dr: readonly Draft[]): string =>
  JSON.stringify(
    dr.map((item) => ({
      c: item.c,
      id: item.id ?? "",
      m: item.m,
      n: item.n,
      r: item.r,
    })),
  );

const sitterState = (s: null | SitterSummary, prevAvatar?: string) => {
  const name = s?.name.trim() ?? "";

  return {
    ...(s?.avatar !== prevAvatar ? { ae: false } : {}),
    mn: getSitterMonogram(name),
    sitter: s,
    tt: name ? `${name} · 独立宠托师` : "独立宠托师",
  };
};

const toast = (p: RInst, msg: string): void => {
  getRt(p).sh?.showToast(msg);
};

const setDirty = (p: RInst, on: boolean): void => {
  getRt(p).sh?.setExitAlert(on, EXIT);
};

const syncDirty = (p: RInst, dr: readonly Draft[], no: boolean, nn: string) => {
  const on = sigOf(dr) !== getRt(p).baseSig || (no && nn.trim().length > 0);
  setDirty(p, on);

  return on;
};

const initRates = (p: RInst): void => {
  const snap = getScheduleSnapshot();
  const dr = toDrafts(snap.services);
  getRt(p).baseSig = sigOf(dr);
  setDirty(p, false);
  p.setData({
    ...CLR,
    ...NEW_RST,
    ...sitterState(snap.sitter),
    ae: false,
    dir: false,
    dr,
    err: "",
    loading: false,
    sv: false,
  });
};

const boot = (p: RInst): void => {
  void getRt(p).sh?.runBoot("加载价目表失败，请重试", () => initRates(p));
};

const rData: RData = {
  ...createModalPageData(),
  ...CLR,
  ...NEW_RST,
  ae: false,
  dir: false,
  dr: [],
  mn: "宠",
  sitter: null,
  sv: false,
  tt: "独立宠托师",
};

Page({
  data: rData,

  onAct(e: Tap) {
    const d = this.data;
    const [a, p] = (e.currentTarget.dataset.a ?? "").split(":");
    const i = Number(e.currentTarget.dataset.i);

    if (a === "tog") {
      tapFeedback();
      const no = !d.no;
      this.setData({ dir: syncDirty(this, d.dr, no, d.nn), no });
    } else if (a === "add") {
      const name = d.nn.trim();
      const raw = Number(d.nd.trim());
      const m = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
      const rf = yuanToFen(d.nr);
      const chk = validateServiceRateInput({
        durationMinutes: m,
        name,
        rateFen: rf,
      });

      if (!chk.valid) {
        toast(this, chk.error);
        return;
      }

      if (d.dr.some((r) => r.n.trim() === name)) {
        toast(this, "该服务名称已存在");
        return;
      }

      tapFeedback();
      const dr: Draft[] = [
        ...d.dr,
        {
          c: true,
          k: `c_${String(Date.now())}_${String(d.dr.length)}`,
          m,
          n: name,
          r: formatYuan(rf),
        },
      ];
      this.setData({
        ...NEW_RST,
        dir: syncDirty(this, dr, false, ""),
        dr,
      });
    } else if (Number.isInteger(i) && i >= 0 && i < d.dr.length) {
      if (a === "del" && d.dr[i]?.c && d.dr.length > 1) {
        tapFeedback();
        const dr = d.dr.filter((_, k) => k !== i);
        this.setData({ dir: syncDirty(this, dr, d.no, d.nn), dr });
      } else if (a === "st" && Number.isFinite(Number(p))) {
        tapFeedback();
        const delta = Number(p);
        const dr = d.dr.map((r, k) =>
          k === i
            ? {
                ...r,
                r: String(
                  Math.max(1, (Math.round(yuanToFen(r.r) / 100) || 1) + delta),
                ),
              }
            : r,
        );
        this.setData({ dir: syncDirty(this, dr, d.no, d.nn), dr });
      }
    }
  },

  onAvErr() {
    this.setData({ ae: true });
  },

  onC(e: { type: string }) {
    const mode = this.data.cm;
    this.setData(CLR);

    if (e.type === "confirm" && mode === "discard") {
      setDirty(this, false);
      this.setData({ dir: false });
      navigateBackModal(1);
    }
  },

  onClose() {
    if (this.data.sv) {
      return;
    }

    tapFeedback();

    if (this.data.dir) {
      this.setData({
        cm: "discard",
        cmsg: "放弃未保存的价目表修改？",
        ct: "放弃修改",
      });
    } else {
      navigateBackModal(1);
    }
  },

  onInp(e: Inp) {
    const d = this.data;
    const { f, i } = e.currentTarget.dataset;
    const v = e.detail.value;
    const key = f ? NEW_F[f] : undefined;

    if (key) {
      const nn = key === "nn" ? v : d.nn;
      this.setData({
        dir: syncDirty(this, d.dr, d.no, nn),
        [key]: v,
      });
    } else {
      const idx = Number(i);

      if (Number.isInteger(idx) && idx >= 0 && idx < d.dr.length) {
        const dr = d.dr.map((r, k) => (k === idx ? { ...r, r: v } : r));
        this.setData({ dir: syncDirty(this, dr, d.no, d.nn), dr });
      }
    }
  },

  onLoad() {
    const rt = getRt(this);
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);
    rt.unsub?.();
    rt.unsub = subscribeScheduleStore((snap) => {
      if (!this.data.loading) {
        this.setData(sitterState(snap.sitter, this.data.sitter?.avatar));
      }
    });

    if (getScheduleSnapshot().loaded) {
      initRates(this);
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

  async onSave() {
    const d = this.data;

    if (d.sv || d.dr.length === 0 || d.loading || d.err) {
      return;
    }

    const payload: SitterServiceRateInput[] = [];

    for (const r of d.dr) {
      const rateFen = yuanToFen(r.r);
      const chk = validateServiceRateInput({
        durationMinutes: r.m,
        name: r.n,
        rateFen,
      });

      if (!chk.valid) {
        toast(this, `${r.n || "服务项目"}：${chk.error}`);
        return;
      }

      payload.push({
        durationMinutes: r.m,
        ...(r.id ? { id: r.id } : {}),
        isCustom: r.c,
        name: r.n.trim(),
        rateFen,
      });
    }

    tapFeedback();
    this.setData({ sv: true });

    try {
      const res = await saveServiceRates(payload);

      if (rts.has(this)) {
        setDirty(this, false);
        this.setData({ dir: false, sv: false });
      }

      applyServicesSaved(res.services);

      if (rts.has(this)) {
        navigateBackModal(1);
      }
    } catch (err) {
      if (rts.has(this)) {
        this.setData({ sv: false });
        toast(this, getErrorMessage(err, "保存价目表失败，请重试"));
      }
    }
  },

  onShow() {
    getRt(this).sh?.onShow();
  },

  onToastDismiss() {
    getRt(this).sh?.dismissToast();
  },

  onToggleAdd() {
    const d = this.data;
    const no = !d.no;
    this.setData({ dir: syncDirty(this, d.dr, no, d.nn), no });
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
