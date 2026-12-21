import type { SitterTrip, SitterVisit } from "../../utils/v2/types.js";

import { getErrorMessage } from "../../utils/api.js";
import { tapFeedback } from "../../utils/format.js";
import {
  deleteScheduleVisit,
  fetchVisitAccess,
  updateScheduleVisit,
  uploadSchedulePhoto,
} from "../../utils/v2/api.js";
import { formatCnDate } from "../../utils/v2/calendar.js";
import { formatYuan, yuanToFen } from "../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  getSystemTheme,
  subscribeThemeChange,
} from "../../utils/wx-compat.js";

type Ds = { a?: string; f?: string; i?: number | string };
type Tap = WechatMiniprogram.TouchEvent<object, object, Ds>;
type ValEv = WechatMiniprogram.CustomEvent<{ value: string }, object, Ds>;

const bump = (o: object) => {
  const n = (reqs.get(o) ?? 0) + 1;
  reqs.set(o, n);

  return n;
};
const lids = new WeakMap<object, string>();
const MAX_PH = 6;
const nullTrip = (): null | SitterTrip => null;
const nullVisit = (): null | SitterVisit => null;
const okIdx = (i: number, len: number) =>
  Number.isInteger(i) && i >= 0 && i < len;
const ph = (t = getSystemTheme()) =>
  t === "dark" ? "color: #a89d93;" : "color: #786b62;";
const reqs = new WeakMap<object, number>();
const RST_ACC = { ac: "", al: false, ar: false, do: false };
const unsubs = new WeakMap<object, () => void>();
const VAL_KEYS: Record<string, "ed" | "en" | "es" | "rd"> = {
  d: "ed",
  n: "en",
  r: "rd",
  t: "es",
};

Component({
  data: {
    ...RST_ACC,
    ah: "",
    dc: 0,
    dl: "",
    dm: "",
    ed: "",
    en: "",
    es: "",
    idn: false,
    ph: ph(),
    rd: "",
    re: false,
    rt: "¥0",
    se: false,
    sv: false,
    ts: "",
    up: false,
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
      lids.delete(this);
      reqs.delete(this);
    },
  },
  methods: {
    copyAd(data: string) {
      if (!data) {
        this.toast("该上门记录暂无地址");
        return;
      }

      void wx.setClipboardData({
        data,
        fail: () => {
          this.toast("复制地址失败");
        },
        success: () => {
          this.toast("已复制地址，可粘贴到地图导航");
        },
      });
    },
    onAct(e: Tap) {
      const d = this.data;
      const v = d.visit;

      if (!v) {
        return;
      }

      const ds = e.currentTarget.dataset;
      const [a, p] = (ds.a ?? "").split(":");
      const i = Number(ds.i);
      tapFeedback();

      if (a === "nav") {
        const ad = (v.address || v.area).trim();
        const cp = () => {
          this.copyAd(ad);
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
      } else if (a === "pd" && !d.sv) {
        void this.patchV(
          v.id,
          { paid: !v.paid },
          !v.paid ? "已标记为已收款" : "已改回待收款",
        );
      } else if (a === "re" && v.status !== "done") {
        this.setData({ rd: formatYuan(v.rateFen), re: !d.re });
      } else if (a === "st" && Number.isFinite(Number(p))) {
        const cur = Math.round(yuanToFen(d.rd) / 100) || 1;
        this.setData({ rd: String(Math.max(1, cur + Number(p))) });
      } else if (a === "svr" && !d.sv && v.status !== "done") {
        const rateFen = yuanToFen(d.rd);

        if (rateFen < 100) {
          this.toast("单次价格需不低于 1 元");
          return;
        }

        void this.patchV(
          v.id,
          { rateFen },
          `已调整 ${v.pet} 单价为 ¥${formatYuan(rateFen)}`,
          { re: false },
        );
      } else if (a === "svs" && !d.sv) {
        const date = d.ed.trim();
        const start = d.es.trim();

        if (!date || !start) {
          this.toast("请选择上门日期与时间");
          return;
        }

        void this.patchV(
          v.id,
          { date, note: d.en.trim(), start },
          "已更新上门时间与备注",
          { se: false },
        );
      } else if (a === "chk" && !d.sv && okIdx(i, v.checklist.length)) {
        void this.patchV(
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
          this.toast(`最多上传 ${String(MAX_PH)} 张打卡照片`);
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

                this.setData({ up: false });
                await this.patchV(
                  v.id,
                  { photoPaths: [...v.photoPaths, ...added].slice(0, MAX_PH) },
                  `已添加 ${String(added.length)} 张现场照片`,
                );
              } catch (err) {
                this.setData({ up: false });
                this.toast(getErrorMessage(err, "上传照片失败，请重试"));
              }
            })();
          },
          onUnsupported: () => {
            this.toast("当前环境暂不支持选择照片");
          },
          sourceType: ["camera", "album"],
        });
      } else if (a === "prv" && v.photoUrls[i]) {
        void wx.previewImage({ current: v.photoUrls[i], urls: v.photoUrls });
      } else if (a === "rmp" && !d.sv && okIdx(i, v.photoPaths.length)) {
        void this.patchV(
          v.id,
          { photoPaths: v.photoPaths.filter((_, k) => k !== i) },
          "已移除照片",
        );
      } else if (a === "acc") {
        void this.togAcc(v.id);
      } else if (a === "rep") {
        this.triggerEvent("sharereport", { visitId: v.id });
      } else if (a === "del" && !d.sv) {
        this.setData({
          dm: `确定删除「${v.pet}」${formatCnDate(v.date)} ${v.start} 的上门安排？`,
          do: true,
        });
      }
    },
    onClose() {
      if (!this.data.sv) {
        this.triggerEvent("close");
      }
    },
    async onD(e: WechatMiniprogram.BaseEvent) {
      const d = this.data;
      const v = d.visit;
      this.setData({ do: false });

      if (e.type !== "confirm" || !v || d.sv) {
        return;
      }

      tapFeedback();
      this.setData({ sv: true });

      try {
        const res = await deleteScheduleVisit(v.id);
        this.setData({ sv: false });
        this.triggerEvent("visitdeleted", {
          deletedVisitId: res.deletedVisitId || v.id,
          toastMessage: `已删除 ${v.pet} 的上门安排`,
          trip: res.trip,
        });
      } catch (err) {
        this.setData({ sv: false });
        this.toast(getErrorMessage(err, "删除上门安排失败"));
      }
    },
    async onDone() {
      const d = this.data;
      const v = d.visit;

      if (!v || d.sv) {
        return;
      }

      tapFeedback();
      const done = v.status !== "done";
      await this.patchV(
        v.id,
        { status: done ? "done" : "upcoming" },
        `${v.pet}${done ? " 已完成" : " 已重开"}`,
      );
    },
    onVal(e: ValEv) {
      const key = VAL_KEYS[e.currentTarget.dataset.f ?? ""];

      if (key) {
        this.setData({ [key]: e.detail.value });
      }
    },
    async patchV(
      id: string,
      input: Parameters<typeof updateScheduleVisit>[1],
      toastMessage: string,
      extra?: Record<string, unknown>,
    ) {
      this.setData({ sv: true });

      try {
        const res = await updateScheduleVisit(id, input);
        this.setData({ ...extra, sv: false });
        this.triggerEvent("visitupdated", {
          toastMessage,
          trip: res.trip,
          visit: res.visit,
        });
      } catch (err) {
        this.setData({ sv: false });
        this.toast(getErrorMessage(err, "更新上门记录失败"));
      }
    },
    sync() {
      const { trip, visit: v } = this.data;

      if (!v) {
        lids.delete(this);
        bump(this);
        this.setData(RST_ACC);
        return;
      }

      const sw = lids.get(this) !== v.id;

      if (sw) {
        lids.set(this, v.id);
        bump(this);
      }

      const y = formatYuan(v.rateFen);
      this.setData({
        ...(sw
          ? {
              ...RST_ACC,
              ed: v.date,
              en: v.note,
              es: v.start,
              rd: y,
              re: false,
              se: false,
            }
          : {}),
        ah: v.accessHint || "入户方式待补充",
        dc: v.checklist.filter((c) => c.done).length,
        dl: formatCnDate(v.date),
        idn: v.status === "done",
        rt: `¥${y}`,
        ts: trip
          ? `共${String(trip.visitIds.length)}次 · 合计¥${formatYuan(trip.totalFen)}`
          : "",
      });
    },
    toast(message: string) {
      this.triggerEvent("toast", { message });
    },
    async togAcc(visitId: string) {
      const d = this.data;

      if (d.al) {
        return;
      }

      if (d.ar) {
        bump(this);
        this.setData({ ac: "", ar: false });
        return;
      }

      const req = bump(this);
      this.setData({ al: true });

      try {
        const s = await fetchVisitAccess(visitId);

        if (reqs.get(this) === req) {
          this.setData({
            ac: s.accessCode,
            ah: s.accessHint || d.ah,
            al: false,
            ar: true,
          });
        }
      } catch (err) {
        if (reqs.get(this) === req) {
          this.setData({ al: false });
          this.toast(getErrorMessage(err, "读取门禁信息失败"));
        }
      }
    },
  },
  observers: {
    "open, visit, trip"(o: boolean) {
      if (o) {
        this.sync();
      } else {
        lids.delete(this);
        bump(this);
        this.setData({ ...RST_ACC, re: false, se: false });
      }
    },
  },
  properties: {
    open: { type: Boolean, value: false },
    trip: { type: null, value: nullTrip() },
    visit: { type: null, value: nullVisit() },
  },
});
