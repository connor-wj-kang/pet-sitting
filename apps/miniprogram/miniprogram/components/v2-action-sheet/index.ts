import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { buildViewportClass } from "../../utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

type ActionSheetLayoutState = {
  isWide: boolean;
  scrimPaddingStyle: string;
};

type ActionSheetRuntimeState = {
  unsubscribeResize: (() => void) | null;
};

const runtimeStates = new WeakMap<object, ActionSheetRuntimeState>();

const getRuntimeState = (instance: object): ActionSheetRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: ActionSheetRuntimeState = {
    unsubscribeResize: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

const computeActionSheetLayout = (
  metrics: ViewportMetrics,
): ActionSheetLayoutState => {
  const isWide = buildViewportClass(metrics).split(" ").includes("vp-md");
  const left = Math.max(12, metrics.safeAreaLeft);
  const right = Math.max(12, metrics.safeAreaRight);
  const bottom = Math.max(20, metrics.safeAreaBottom + 12);

  return {
    isWide,
    scrimPaddingStyle: `padding-left: ${String(left)}px; padding-right: ${String(right)}px; padding-bottom: ${String(bottom)}px;`,
  };
};

Component({
  data: {
    isWide: false,
    scrimPaddingStyle:
      "padding-left: 12px; padding-right: 12px; padding-bottom: 24px;",
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.syncLayout();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.applyLayout(computeActionSheetLayout(metrics));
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
    applyLayout(next: ActionSheetLayoutState) {
      if (
        this.data.isWide === next.isWide &&
        this.data.scrimPaddingStyle === next.scrimPaddingStyle
      ) {
        return;
      }

      this.setData(next);
    },
    noop() {
      // WHY: Prevents taps inside action sheet cards from bubbling to the backdrop cancel handler.
    },
    onCancelTap() {
      this.triggerEvent("cancel");
    },
    onConfirmTap() {
      this.triggerEvent("confirm");
    },
    syncLayout(overrideWindowWidth?: number, overrideWindowHeight?: number) {
      const metrics =
        overrideWindowWidth !== undefined && overrideWindowHeight !== undefined
          ? getViewportMetrics({
              windowHeight: overrideWindowHeight,
              windowWidth: overrideWindowWidth,
            })
          : getViewportMetrics();
      this.applyLayout(computeActionSheetLayout(metrics));
    },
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
    cancelText: { type: String, value: "取消" },
    confirmText: { type: String, value: "确认" },
    danger: { type: Boolean, value: true },
    message: { type: String, value: "" },
    open: { type: Boolean, value: false },
  },
});
