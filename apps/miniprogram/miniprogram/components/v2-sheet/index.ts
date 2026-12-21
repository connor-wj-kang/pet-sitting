import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { buildViewportClass } from "../../utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

type SheetDetent = "auto" | "large" | "medium";

type SheetLayoutState = {
  bodyBottomStyle: string;
  footerPaddingStyle: string;
  isWide: boolean;
  maskPaddingStyle: string;
  viewportClass: string;
};

type SheetRuntimeState = {
  unsubscribeResize: (() => void) | null;
};

const getDefaultDetent = (): SheetDetent => "large";

const runtimeStates = new WeakMap<object, SheetRuntimeState>();

const getRuntimeState = (instance: object): SheetRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: SheetRuntimeState = {
    unsubscribeResize: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

const normalizeDetent = (value: string): SheetDetent => {
  if (value === "medium" || value === "auto") {
    return value;
  }

  return "large";
};

const computeSheetLayout = (metrics: ViewportMetrics): SheetLayoutState => {
  const viewportClass = buildViewportClass(metrics);
  const tokens = viewportClass.split(" ");
  const isWide = tokens.includes("vp-md");
  const isCompactWide = tokens.includes("vp-compact-h");
  const left = Math.max(isWide ? 24 : 16, metrics.safeAreaLeft);
  const right = Math.max(isWide ? 24 : 16, metrics.safeAreaRight);
  const bottomPad = (isWide ? 18 : 16) + metrics.safeAreaBottom;

  let maskPaddingStyle = "";

  if (isWide) {
    const vertical = isCompactWide ? 14 : 24;
    maskPaddingStyle = `padding: ${String(vertical)}px ${String(right)}px ${String(vertical)}px ${String(left)}px;`;
  }

  return {
    bodyBottomStyle: `padding-bottom: ${String(bottomPad + 8)}px;`,
    footerPaddingStyle: `padding-left: ${String(left)}px; padding-right: ${String(right)}px; padding-bottom: ${String(bottomPad)}px;`,
    isWide,
    maskPaddingStyle,
    viewportClass,
  };
};

Component({
  data: {
    bodyBottomStyle: "padding-bottom: 24px;",
    currentDetent: getDefaultDetent(),
    footerPaddingStyle:
      "padding-left: 16px; padding-right: 16px; padding-bottom: 16px;",
    isWide: false,
    maskPaddingStyle: "",
    viewportClass: "",
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.setData({
        currentDetent: normalizeDetent(this.data.detent),
      });
      this.syncLayout();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.applyLayout(computeSheetLayout(metrics));
      });
    },
    detached() {
      const state = runtimeStates.get(this);

      if (!state) {
        return;
      }

      state.unsubscribeResize?.();
      state.unsubscribeResize = null;
      runtimeStates.delete(this);
    },
  },
  methods: {
    applyLayout(next: SheetLayoutState) {
      if (
        this.data.bodyBottomStyle === next.bodyBottomStyle &&
        this.data.footerPaddingStyle === next.footerPaddingStyle &&
        this.data.isWide === next.isWide &&
        this.data.maskPaddingStyle === next.maskPaddingStyle &&
        this.data.viewportClass === next.viewportClass
      ) {
        return;
      }

      this.setData(next);
    },
    noop() {
      // WHY: Stops backdrop tap propagation when interacting inside the sheet panel.
    },
    onLeftTap() {
      if (this.data.leftClose) {
        this.triggerEvent("close");
        return;
      }

      this.triggerEvent("lefttap");
    },
    onMaskTap() {
      if (this.data.maskClosable) {
        this.triggerEvent("close");
      }
    },
    onRightTap() {
      if (this.data.rightDisabled) {
        return;
      }

      this.triggerEvent("righttap");
    },
    onToggleDetent() {
      if (!this.data.resizable || this.data.currentDetent === "auto") {
        return;
      }

      const nextDetent: SheetDetent =
        this.data.currentDetent === "large" ? "medium" : "large";
      this.setData({ currentDetent: nextDetent });
      this.triggerEvent("detentchange", { detent: nextDetent });
    },
    syncLayout(overrideWindowWidth?: number, overrideWindowHeight?: number) {
      const metrics =
        overrideWindowWidth !== undefined && overrideWindowHeight !== undefined
          ? getViewportMetrics({
              windowHeight: overrideWindowHeight,
              windowWidth: overrideWindowWidth,
            })
          : getViewportMetrics();
      this.applyLayout(computeSheetLayout(metrics));
    },
  },
  observers: {
    "open, detent"(isOpen: boolean, nextDetent: string) {
      if (isOpen) {
        this.setData({ currentDetent: normalizeDetent(nextDetent) });
      }
    },
  },
  options: {
    multipleSlots: true,
  },
  pageLifetimes: {
    resize(size) {
      this.syncLayout(size.size.windowWidth, size.size.windowHeight);
    },
    show() {
      this.syncLayout();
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
