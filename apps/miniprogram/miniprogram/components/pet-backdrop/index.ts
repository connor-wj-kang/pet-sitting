import { bindViewportMetrics, isWideViewport } from "../../utils/skyline.js";
import { getViewportMetrics } from "../../utils/wx-compat.js";

const viewportUnbinders = new WeakMap<object, () => void>();

Component({
  data: {
    isWide: false,
  },
  lifetimes: {
    attached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.set(
        this,
        bindViewportMetrics((metrics) => {
          this.applyWideState(isWideViewport(metrics));
        }),
      );
    },
    detached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.delete(this);
    },
  },
  methods: {
    applyWideState(isWide: boolean) {
      if (this.data.isWide === isWide) {
        return;
      }

      this.setData({ isWide });
    },
    syncViewport(overrideWindowWidth?: number, overrideWindowHeight?: number) {
      const metrics =
        overrideWindowWidth !== undefined && overrideWindowHeight !== undefined
          ? getViewportMetrics({
              windowHeight: overrideWindowHeight,
              windowWidth: overrideWindowWidth,
            })
          : getViewportMetrics();
      this.applyWideState(isWideViewport(metrics));
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncViewport(size.size.windowWidth, size.size.windowHeight);
    },
    show() {
      this.syncViewport();
    },
  },
  properties: {
    variant: { type: String, value: "soft" },
  },
});
