import { bindViewportMetrics } from "../../utils/skyline.js";
import { getNavBarMetrics } from "../../utils/wx-compat.js";

const viewportUnbinders = new WeakMap<object, () => void>();

Component({
  data: {
    topStyle: "top: 72px;",
  },
  lifetimes: {
    attached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.set(
        this,
        bindViewportMetrics((metrics) => {
          this.syncTopOffset(metrics.windowWidth);
        }),
      );
    },
    detached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.delete(this);
    },
  },
  methods: {
    onActionTap() {
      this.triggerEvent("action");
    },
    onDismissTap() {
      this.triggerEvent("dismiss");
    },
    syncTopOffset(overrideWindowWidth?: number) {
      const topStyle = `top: ${String(getNavBarMetrics(20, overrideWindowWidth).totalHeight + 8)}px;`;

      if (topStyle !== this.data.topStyle) {
        this.setData({ topStyle });
      }
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncTopOffset(size.size.windowWidth);
    },
    show() {
      this.syncTopOffset();
    },
  },
  properties: {
    actionText: { type: String, value: "" },
    message: { type: String, value: "" },
    visible: { type: Boolean, value: false },
  },
});
