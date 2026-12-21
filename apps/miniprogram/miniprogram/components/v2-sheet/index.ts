import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { buildViewportClass } from "../../utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

type Det = "auto" | "large" | "medium";

const off = new WeakMap<object, () => void>();
const d0 = (): Det => "large";
const norm = (v: string): Det => (v === "medium" || v === "auto" ? v : "large");
const lay = (m: ViewportMetrics) => {
  const vc = buildViewportClass(m);
  const ks = vc.split(" ");
  const wd = ks.includes("vp-md");
  const l = Math.max(wd ? 24 : 16, m.safeAreaLeft);
  const r = Math.max(wd ? 24 : 16, m.safeAreaRight);
  const b = (wd ? 18 : 16) + m.safeAreaBottom;
  const v = ks.includes("vp-compact-h") ? 14 : 24;

  return {
    bb: `padding-bottom:${String(b + 8)}px;`,
    fp: `padding-left:${String(l)}px;padding-right:${String(r)}px;padding-bottom:${String(b)}px;`,
    mp: wd
      ? `padding:${String(v)}px ${String(r)}px ${String(v)}px ${String(l)}px;`
      : "",
    vc,
    wd,
  };
};

Component({
  data: {
    bb: "padding-bottom:24px;",
    cd: d0(),
    fp: "padding-left:16px;padding-right:16px;padding-bottom:16px;",
    mp: "",
    vc: "",
    wd: false,
  },
  lifetimes: {
    attached() {
      this.setData({ cd: norm(this.data.detent) });
      this.sync();
      off.set(
        this,
        subscribeWindowResize((m) => this.apply(lay(m))),
      );
    },
    detached() {
      off.get(this)?.();
      off.delete(this);
    },
  },
  methods: {
    apply(nx: ReturnType<typeof lay>) {
      const d = this.data;

      if (
        d.bb !== nx.bb ||
        d.fp !== nx.fp ||
        d.wd !== nx.wd ||
        d.mp !== nx.mp ||
        d.vc !== nx.vc
      ) {
        this.setData(nx);
      }
    },
    noop() {
      // WHY: Stops backdrop tap propagation inside the sheet panel.
    },
    onLeftTap() {
      this.triggerEvent(this.data.leftClose ? "close" : "lefttap");
    },
    onMaskTap() {
      if (this.data.maskClosable) {
        this.triggerEvent("close");
      }
    },
    onRightTap() {
      if (!this.data.rightDisabled) {
        this.triggerEvent("righttap");
      }
    },
    onToggleDetent() {
      if (!this.data.resizable || this.data.cd === "auto") {
        return;
      }

      const cd: Det = this.data.cd === "large" ? "medium" : "large";
      this.setData({ cd });
      this.triggerEvent("detentchange", { detent: cd });
    },
    sync(w?: number, h?: number) {
      this.apply(
        lay(
          w !== undefined && h !== undefined
            ? getViewportMetrics({ windowHeight: h, windowWidth: w })
            : getViewportMetrics(),
        ),
      );
    },
  },
  observers: {
    "open, detent"(open: boolean, detent: string) {
      if (open) {
        this.setData({ cd: norm(detent) });
      }
    },
  },
  options: { multipleSlots: true },
  pageLifetimes: {
    resize(s) {
      this.sync(s.size.windowWidth, s.size.windowHeight);
    },
    show() {
      this.sync();
    },
  },
  properties: {
    detent: { type: String, value: "large" },
    hasFooter: { type: Boolean, value: false },
    leftClose: { type: Boolean, value: false },
    leftText: { type: String, value: "" },
    maskClosable: { type: Boolean, value: true },
    open: { type: Boolean, value: false },
    resizable: { type: Boolean, value: true },
    rightDisabled: { type: Boolean, value: false },
    rightPill: { type: Boolean, value: false },
    rightText: { type: String, value: "" },
    scrollTop: { type: Number, value: 0 },
    title: { type: String, value: "" },
  },
});
