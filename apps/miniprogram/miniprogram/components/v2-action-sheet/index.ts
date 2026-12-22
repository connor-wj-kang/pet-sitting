import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { bindViewportMetrics, isWideViewport } from "../../utils/skyline.js";
import { getViewportMetrics } from "../../utils/wx-compat.js";

type ActionSheetLayoutState = {
  isWide: boolean;
  scrimPaddingStyle: string;
};

const viewportUnbinders = new WeakMap<object, () => void>();

const computeActionSheetLayout = (
  metrics: ViewportMetrics,
): ActionSheetLayoutState => {
  const left = Math.max(16, metrics.safeAreaLeft);
  const right = Math.max(16, metrics.safeAreaRight);
  const bottom = Math.max(24, metrics.safeAreaBottom + 16);

  return {
    isWide: isWideViewport(metrics),
    scrimPaddingStyle: `padding-left:${String(left)}px;padding-right:${String(right)}px;padding-bottom:${String(bottom)}px;`,
  };
};

Component({
  data: {
    isWide: false,
    scrimPaddingStyle:
      "padding-left:16px;padding-right:16px;padding-bottom:24px;",
  },
  lifetimes: {
    attached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.set(
        this,
        bindViewportMetrics((metrics) => {
          this.applyLayout(computeActionSheetLayout(metrics));
        }),
      );
    },
    detached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.delete(this);
    },
  },
  methods: {
    applyLayout(nextLayout: ActionSheetLayoutState) {
      if (
        this.data.isWide !== nextLayout.isWide ||
        this.data.scrimPaddingStyle !== nextLayout.scrimPaddingStyle
      ) {
        this.setData(nextLayout);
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
