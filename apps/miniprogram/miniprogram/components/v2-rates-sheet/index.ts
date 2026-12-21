import type {
  SitterServiceRate,
  SitterServiceRateInput,
  SitterSummary,
} from "../../utils/v2/types.js";

import { getErrorMessage } from "../../utils/api.js";
import { tapFeedback } from "../../utils/format.js";
import { saveServiceRates } from "../../utils/v2/api.js";
import {
  formatYuan,
  getSitterMonogram,
  validateServiceRateInput,
  yuanToFen,
} from "../../utils/v2/schedule-helpers.js";
import { getSystemTheme, subscribeThemeChange } from "../../utils/wx-compat.js";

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
type Tap = WechatMiniprogram.TouchEvent<object, object, Ds>;

const list = <T>(): T[] => [];
const NEW_F: Record<string, "nd" | "nn" | "nr"> = { d: "nd", n: "nn", r: "nr" };
const NEW_RST = { nd: "30", nn: "", no: false, nr: "98" };
const nullSitter = (): null | SitterSummary => null;
const ph = (t = getSystemTheme()) =>
  t === "dark" ? "color: #a89d93;" : "color: #786b62;";
const unsubs = new WeakMap<object, () => void>();

Component({
  data: {
    ...NEW_RST,
    ae: false,
    dr: list<Draft>(),
    mn: "宠",
    ph: ph(),
    sv: false,
    tt: "独立宠托师",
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
    },
  },
  methods: {
    onAct(e: Tap) {
      const d = this.data;
      const [a, p] = (e.currentTarget.dataset.a ?? "").split(":");
      const i = Number(e.currentTarget.dataset.i);

      if (a === "tog") {
        tapFeedback();
        this.setData({ no: !d.no });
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
          this.toast(chk.error);
          return;
        }

        if (d.dr.some((r) => r.n.trim() === name)) {
          this.toast("该服务名称已存在");
          return;
        }

        tapFeedback();
        this.setData({
          ...NEW_RST,
          dr: [
            ...d.dr,
            {
              c: true,
              k: `c_${String(Date.now())}_${String(d.dr.length)}`,
              m,
              n: name,
              r: formatYuan(rf),
            },
          ],
        });
      } else if (Number.isInteger(i) && i >= 0 && i < d.dr.length) {
        if (a === "del" && d.dr[i]?.c && d.dr.length > 1) {
          tapFeedback();
          this.setData({ dr: d.dr.filter((_, k) => k !== i) });
        } else if (a === "st" && Number.isFinite(Number(p))) {
          tapFeedback();
          this.setData({
            dr: d.dr.map((r, k) =>
              k === i
                ? {
                    ...r,
                    r: String(
                      Math.max(
                        1,
                        (Math.round(yuanToFen(r.r) / 100) || 1) + Number(p),
                      ),
                    ),
                  }
                : r,
            ),
          });
        }
      }
    },
    onAvErr() {
      this.setData({ ae: true });
    },
    onClose() {
      if (!this.data.sv) {
        this.triggerEvent("close");
      }
    },
    onInp(e: Inp) {
      const { f, i } = e.currentTarget.dataset;
      const v = e.detail.value;
      const key = f ? NEW_F[f] : undefined;

      if (key) {
        this.setData({ [key]: v });
      } else {
        const idx = Number(i);
        const dr = this.data.dr;

        if (Number.isInteger(idx) && idx >= 0 && idx < dr.length) {
          this.setData({
            dr: dr.map((r, k) => (k === idx ? { ...r, r: v } : r)),
          });
        }
      }
    },
    async onSave() {
      const d = this.data;

      if (d.sv || d.dr.length === 0) {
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
          this.toast(`${r.n || "服务项目"}：${chk.error}`);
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
        this.setData({ sv: false });
        this.triggerEvent("servicessaved", { services: res.services });
      } catch (err) {
        this.setData({ sv: false });
        this.toast(getErrorMessage(err, "保存价目表失败，请重试"));
      }
    },
    onToggleAdd() {
      this.setData({ no: !this.data.no });
    },
    toast(message: string) {
      this.triggerEvent("toast", { message });
    },
  },
  observers: {
    open(o: boolean) {
      if (o) {
        this.setData({
          ...NEW_RST,
          ae: false,
          dr: this.data.services.map((s, idx) => ({
            c: s.isCustom,
            id: s.id,
            k: s.id || `s_${String(idx)}`,
            m: s.durationMinutes,
            n: s.name,
            r: formatYuan(s.rateFen),
          })),
          sv: false,
        });
      }
    },
    sitter(s: null | SitterSummary) {
      const name = s?.name.trim() ?? "";
      this.setData({
        ae: false,
        mn: getSitterMonogram(name),
        tt: name ? `${name} · 独立宠托师` : "独立宠托师",
      });
    },
  },
  properties: {
    open: { type: Boolean, value: false },
    services: { type: Array, value: list<SitterServiceRate>() },
    sitter: { type: null, value: nullSitter() },
  },
});
