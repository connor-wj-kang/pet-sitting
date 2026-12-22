import type { SitterTrip, SitterVisit } from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  deleteScheduleVisit,
  fetchVisitAccess,
  updateScheduleVisit,
  uploadSchedulePhoto,
} from "../../../utils/v2/api.js";
import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  applyVisitDeleted,
  applyVisitUpdated,
  bindModalShell,
  createModalPageData,
  getScheduleSnapshot,
  getTripForVisit,
  getVisitById,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import { formatYuan, yuanToFen } from "../../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type CMode = "" | "delete" | "discard";
type Ds = { a?: string; f?: string; i?: number | string };
type Rt = {
  nested: boolean;
  req: number;
  sh: null | ReturnType<typeof bindModalShell>;
  syncedId: string;
  unsub: (() => void) | null;
  vid: string;
};
type SvAct = "" | "done" | "sched";
type VData = ReturnType<typeof createModalPageData> & {
  ac: string;
  ah: string;
  al: boolean;
  ar: boolean;
  cm: CMode;
  cmsg: string;
  ct: string;
  dc: number;
  dl: string;
  ed: string;
  en: string;
  es: string;
  idn: boolean;
  rd: string;
  re: boolean;
  rt: string;
  se: boolean;
  sv: boolean;
  sva: SvAct;
  trip: null | SitterTrip;
  ts: string;
  up: boolean;
  visit: null | SitterVisit;
};
type VInst = { data: VData; setData: (p: Partial<VData>) => void };

const CLR: { cm: CMode; cmsg: string; ct: string } = {
  cm: "",
  cmsg: "",
  ct: "",
};
const EXIT = "当前有未保存的上门信息修改，确定离开吗？";
const MAX_PH = 6;
const RST_ACC = { ac: "", al: false, ar: false };
const VAL_KEYS: Record<string, "ed" | "en" | "es" | "rd"> = {
  d: "ed",
  n: "en",
  r: "rd",
  t: "es",
};
const rts = new WeakMap<object, Rt>();

const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = {
    nested: false,
    req: 0,
    sh: null,
    syncedId: "",
    unsub: null,
    vid: "",
  };
  rts.set(o, nx);

  return nx;
};

const bump = (o: object): number => {
  const rt = getRt(o);
  rt.req += 1;

  return rt.req;
};

const okIdx = (i: number, len: number): boolean =>
  Number.isInteger(i) && i >= 0 && i < len;

const toast = (p: VInst, msg: string): void => {
  getRt(p).sh?.showToast(msg);
};

const isDirty = (
  d: Pick<VData, "ed" | "en" | "es" | "rd" | "re" | "se" | "visit">,
): boolean => {
  const v = d.visit;

  if (!v) {
    return false;
  }

  const schedDirty =
    d.se && (d.ed !== v.date || d.es !== v.start || d.en !== v.note);
  const rateDirty =
    d.re && v.status !== "done" && d.rd !== formatYuan(v.rateFen);

  return schedDirty || rateDirty;
};

const syncDirty = (p: VInst): void => {
  getRt(p).sh?.setExitAlert(isDirty(p.data), EXIT);
};

const setDirtyAlert = (p: VInst, on: boolean): void => {
  getRt(p).sh?.setExitAlert(on, EXIT);
};

const copyAd = (p: VInst, data: string): void => {
  if (!data) {
    toast(p, "该上门记录暂无地址");
    return;
  }

  void wx.setClipboardData({
    data,
    fail: () => {
      toast(p, "复制地址失败");
    },
    success: () => {
      toast(p, "已复制地址，可粘贴到地图导航");
    },
  });
};

const syncV = (p: VInst, rst: boolean): void => {
  const rt = getRt(p);
  const v = getVisitById(rt.vid);

  if (!v) {
    rt.syncedId = "";
    bump(p);
    setDirtyAlert(p, false);
    p.setData({
      ...CLR,
      ...RST_ACC,
      ah: "",
      dc: 0,
      dl: "",
      idn: false,
      re: false,
      rt: "¥0",
      se: false,
      trip: null,
      ts: "",
      visit: null,
    });
    return;
  }

  const trip = getTripForVisit(v);
  const sw = rst || rt.syncedId !== v.id;

  if (sw) {
    rt.syncedId = v.id;
    bump(p);
  }

  const y = formatYuan(v.rateFen);
  const idn = v.status === "done";
  const keepSchedDraft = !sw && p.data.se;
  const keepRateDraft = !sw && p.data.re && !idn;

  p.setData({
    ...(sw ? { ...CLR, ...RST_ACC, re: false, se: false } : {}),
    ...(keepSchedDraft ? {} : { ed: v.date, en: v.note, es: v.start }),
    ...(keepRateDraft ? {} : { rd: y, ...(idn ? { re: false } : {}) }),
    ah:
      v.accessHint ||
      (!sw && p.data.ar && p.data.ah ? p.data.ah : "入户方式待补充"),
    dc: v.checklist.filter((c) => c.done).length,
    dl: formatCnDate(v.date),
    idn,
    rt: `¥${y}`,
    trip,
    ts: trip
      ? `共${String(trip.visitIds.length)}次 · 合计¥${formatYuan(trip.totalFen)}`
      : "",
    visit: v,
  });
  syncDirty(p);
};

const patchV = async (
  p: VInst,
  id: string,
  input: Parameters<typeof updateScheduleVisit>[1],
  toastMessage: string,
  extra?: Partial<VData>,
  act: SvAct = "",
): Promise<void> => {
  p.setData({ sv: true, sva: act });

  try {
    const res = await updateScheduleVisit(id, input);

    if (rts.has(p)) {
      p.setData({ ...extra, sv: false, sva: "" });
    }

    applyVisitUpdated({ trip: res.trip, visit: res.visit });

    if (rts.has(p)) {
      if (toastMessage) {
        toast(p, toastMessage);
      }

      syncDirty(p);
    }
  } catch (err) {
    if (rts.has(p)) {
      p.setData({ sv: false, sva: "" });
      toast(p, getErrorMessage(err, "更新上门记录失败"));
    }
  }
};

const togAcc = async (p: VInst, visitId: string): Promise<void> => {
  const d = p.data;

  if (d.al) {
    return;
  }

  if (d.ar) {
    bump(p);
    p.setData({ ac: "", ar: false });
    return;
  }

  const req = bump(p);
  p.setData({ al: true });

  try {
    const s = await fetchVisitAccess(visitId);

    if (rts.has(p) && getRt(p).req === req) {
      p.setData({
        ac: s.accessCode,
        ah: s.accessHint || d.ah,
        al: false,
        ar: true,
      });
    }
  } catch (err) {
    if (rts.has(p) && getRt(p).req === req) {
      p.setData({ al: false });
      toast(p, getErrorMessage(err, "读取门禁信息失败"));
    }
  }
};

const boot = (p: VInst): void => {
  void getRt(p).sh?.runBoot("加载上门详情失败，请重试", () => {
    syncV(p, true);
  });
};

const vData: VData = {
  ...createModalPageData(),
  ...CLR,
  ...RST_ACC,
  ah: "",
  dc: 0,
  dl: "",
  ed: "",
  en: "",
  es: "",
  idn: false,
  rd: "",
  re: false,
  rt: "¥0",
  se: false,
  sv: false,
  sva: "",
  trip: null,
  ts: "",
  up: false,
  visit: null,
};

Page({
  data: vData,

  onAct(e: { currentTarget: { dataset: Ds } }) {
    const d = this.data;
    const v = d.visit;

    if (!v) {
      return;
    }

    const ds = e.currentTarget.dataset;
    const parts = (ds.a ?? "").split(":");
    const a = parts[0] ?? "";
    const p = parts[1] ?? "";
    const i = Number(ds.i);
    tapFeedback();

    if (a === "nav") {
      const ad = (v.address || v.area).trim();
      const cp = () => {
        copyAd(this, ad);
      };

      if (typeof v.latitude === "number" && typeof v.longitude === "number") {
        void wx.openLocation({
          address: ad || v.area,
          fail: cp,
          latitude: v.latitude,
          longitude: v.longitude,
          name: v.area || v.owner,
        });
      } else {
        cp();
      }
    } else if (a === "se") {
      const next = !d.se;
      this.setData({
        ...(next ? { ed: v.date, en: v.note, es: v.start } : {}),
        se: next,
      });
      syncDirty(this);
    } else if (a === "pd" && !d.sv) {
      void patchV(
        this,
        v.id,
        { paid: !v.paid },
        !v.paid ? "已标记为已收款" : "已改回待收款",
      );
    } else if (a === "re" && v.status !== "done") {
      this.setData({ rd: formatYuan(v.rateFen), re: !d.re });
      syncDirty(this);
    } else if (a === "st" && Number.isFinite(Number(p))) {
      const cur = Math.round(yuanToFen(d.rd) / 100) || 1;
      this.setData({ rd: String(Math.max(1, cur + Number(p))) });
      syncDirty(this);
    } else if (a === "svr" && !d.sv && v.status !== "done") {
      const rateFen = yuanToFen(d.rd);

      if (rateFen < 100) {
        toast(this, "单次价格需不低于 1 元");
        return;
      }

      void patchV(
        this,
        v.id,
        { rateFen },
        `已调整 ${v.pet} 单价为 ¥${formatYuan(rateFen)}`,
        { re: false },
      );
    } else if (a === "svs" && !d.sv) {
      const date = d.ed.trim();
      const start = d.es.trim();

      if (!date || !start) {
        toast(this, "请选择上门日期与时间");
        return;
      }

      void patchV(
        this,
        v.id,
        { date, note: d.en.trim(), start },
        "已更新上门时间与备注",
        { se: false },
        "sched",
      );
    } else if (a === "chk" && !d.sv && okIdx(i, v.checklist.length)) {
      void patchV(
        this,
        v.id,
        {
          checklist: v.checklist.map((x, k) =>
            k === i ? { ...x, done: !x.done } : x,
          ),
        },
        "",
      );
    } else if (a === "aph" && !d.up && !d.sv) {
      const left = MAX_PH - v.photoPaths.length;

      if (left <= 0) {
        toast(this, `最多上传 ${String(MAX_PH)} 张打卡照片`);
        return;
      }

      chooseCompressedImages({
        count: left,
        onSelect: (paths) => {
          if (paths.length === 0) {
            return;
          }

          void (async () => {
            this.setData({ up: true });

            try {
              const added: string[] = [];

              for (const fp of paths) {
                added.push((await uploadSchedulePhoto(fp)).path);
              }

              if (!rts.has(this)) {
                return;
              }

              this.setData({ up: false });
              const basePaths = this.data.visit?.photoPaths ?? v.photoPaths;
              await patchV(
                this,
                v.id,
                { photoPaths: [...basePaths, ...added].slice(0, MAX_PH) },
                `已添加 ${String(added.length)} 张现场照片`,
              );
            } catch (err) {
              if (rts.has(this)) {
                this.setData({ up: false });
                toast(this, getErrorMessage(err, "上传照片失败，请重试"));
              }
            }
          })();
        },
        onUnsupported: () => {
          toast(this, "当前环境暂不支持选择照片");
        },
        sourceType: ["camera", "album"],
      });
    } else if (a === "prv") {
      const current = v.photoUrls[i];

      if (current) {
        void wx.previewImage({ current, urls: v.photoUrls });
      }
    } else if (a === "rmp" && !d.sv && okIdx(i, v.photoPaths.length)) {
      void patchV(
        this,
        v.id,
        { photoPaths: v.photoPaths.filter((_, k) => k !== i) },
        "已移除照片",
      );
    } else if (a === "acc") {
      void togAcc(this, v.id);
    } else if (a === "rep") {
      navigateToModalPage(
        `/pages/v2/share/index?kind=report&id=${encodeURIComponent(v.id)}&nested=1`,
        { nested: true },
      );
    } else if (a === "del" && !d.sv && !d.up) {
      this.setData({
        cm: "delete",
        cmsg: `确定删除「${v.pet}」${formatCnDate(v.date)} ${v.start} 的上门安排？`,
        ct: "删除此次上门",
      });
    }
  },

  onClose() {
    if (this.data.sv || this.data.up) {
      return;
    }

    tapFeedback();

    if (isDirty(this.data)) {
      this.setData({
        cm: "discard",
        cmsg: "放弃未保存的时间、备注或改价修改？",
        ct: "放弃修改",
      });
    } else {
      setDirtyAlert(this, false);
      navigateBackModal(1);
    }
  },

  async onConfirm(e: { type: string }) {
    const d = this.data;
    const mode = d.cm;
    const v = d.visit;
    this.setData(CLR);

    if (e.type !== "confirm") {
      return;
    }

    if (mode === "discard") {
      tapFeedback();
      setDirtyAlert(this, false);
      this.setData({ re: false, se: false });
      navigateBackModal(1);
    } else if (mode === "delete" && v && !d.sv && !d.up) {
      const nested = getRt(this).nested;
      tapFeedback();
      this.setData({ sv: true });

      try {
        const res = await deleteScheduleVisit(v.id);

        if (rts.has(this)) {
          setDirtyAlert(this, false);
          this.setData({ re: false, se: false, sv: false });
        }

        applyVisitDeleted({
          deletedVisitId: res.deletedVisitId || v.id,
          nested,
          toastMessage: `已删除 ${v.pet} 的上门安排`,
          trip: res.trip,
        });

        if (rts.has(this)) {
          navigateBackModal(1);
        }
      } catch (err) {
        if (rts.has(this)) {
          this.setData({ sv: false });
          toast(this, getErrorMessage(err, "删除上门安排失败"));
        }
      }
    }
  },

  async onDone() {
    const d = this.data;
    const v = d.visit;

    if (!v || d.sv || d.up || d.loading) {
      return;
    }

    tapFeedback();
    const done = v.status !== "done";
    await patchV(
      this,
      v.id,
      { status: done ? "done" : "upcoming" },
      `${v.pet}${done ? " 已完成" : " 已重开"}`,
      undefined,
      "done",
    );
  },

  onLoad(opts) {
    const rt = getRt(this);
    rt.vid = safeDecodeParam(opts.id);
    rt.nested = opts.nested === "1";
    rt.syncedId = "";
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);
    rt.unsub?.();
    rt.unsub = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncV(this, false);
      }
    });

    if (getScheduleSnapshot().loaded) {
      syncV(this, true);
    } else if (rt.vid) {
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

    if (!this.data.loading && getScheduleSnapshot().loaded) {
      syncV(this, false);
    }
  },

  onToastDismiss() {
    getRt(this).sh?.dismissToast();
  },

  onUnload() {
    const rt = rts.get(this);

    if (rt) {
      rt.req += 1;
      rt.sh?.unbind();
      rt.unsub?.();
      rts.delete(this);
    }
  },

  onVal(e: { currentTarget: { dataset: Ds }; detail: { value: string } }) {
    const key = VAL_KEYS[e.currentTarget.dataset.f ?? ""];

    if (key) {
      this.setData({ [key]: e.detail.value });
      syncDirty(this);
    }
  },
});
