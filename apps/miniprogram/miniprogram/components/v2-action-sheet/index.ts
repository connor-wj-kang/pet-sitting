import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { buildViewportClass } from "../../utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

const off = new WeakMap<object, () => void>();
const lay = (m: ViewportMetrics) => ({
  isWide: buildViewportClass(m).split(" ").includes("vp-md"),
  scrimPaddingStyle: `padding-left:${String(Math.max(12, m.safeAreaLeft))}px;padding-right:${String(Math.max(12, m.safeAreaRight))}px;padding-bottom:${String(Math.max(20, m.safeAreaBottom + 12))}px;`,
});

Component({
  data: {
    isWide: false,
    scrimPaddingStyle:
      "padding-left:12px;padding-right:12px;padding-bottom:24px;",
  },
  lifetimes: {
    attached() {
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
      if (
        this.data.isWide !== nx.isWide ||
        this.data.scrimPaddingStyle !== nx.scrimPaddingStyle
      ) {
        this.setData(nx);
      }
    },
    noop() {
      // WHY: Prevents taps inside action sheet cards from bubbling to the backdrop.
    },
    onCancelTap() {
      this.triggerEvent("cancel");
    },
    onConfirmTap() {
      this.triggerEvent("confirm");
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
  pageLifetimes: {
    resize(s) {
      this.sync(s.size.windowWidth, s.size.windowHeight);
    },
    show() {
      this.sync();
    },
  },
  properties: {
    cancelText: { type: String, value: "取消" },
    confirmText: { type: String, value: "确认" },
    danger: { type: Boolean, value: true },
    message: { type: String, value: "" },
    open: { type: Boolean, value: false },
  },
});
