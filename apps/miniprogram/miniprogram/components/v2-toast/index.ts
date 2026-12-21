import {
  getNavBarMetrics,
  subscribeMenuButtonChange,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

type ToastRuntimeState = {
  unsubscribeMenuButton: (() => void) | null;
  unsubscribeResize: (() => void) | null;
};

const runtimeStates = new WeakMap<object, ToastRuntimeState>();

const getRuntimeState = (instance: object): ToastRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: ToastRuntimeState = {
    unsubscribeMenuButton: null,
    unsubscribeResize: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

const computeTopPx = (overrideWindowWidth?: number): number => {
  const metrics = getNavBarMetrics(20, overrideWindowWidth);

  return metrics.totalHeight + 8;
};

Component({
  data: {
    topStyle: "top: 72px;",
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.syncTopInset();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.syncTopInset(metrics.windowWidth);
      });
      state.unsubscribeMenuButton = subscribeMenuButtonChange(() => {
        this.syncTopInset();
      });
    },
    detached() {
      const state = runtimeStates.get(this);

      if (!state) {
        return;
      }

      state.unsubscribeResize?.();
      state.unsubscribeResize = null;
      state.unsubscribeMenuButton?.();
      state.unsubscribeMenuButton = null;
      runtimeStates.delete(this);
    },
  },
  methods: {
    onActionTap() {
      this.triggerEvent("action");
    },
    onDismissTap() {
      this.triggerEvent("dismiss");
    },
    syncTopInset(overrideWindowWidth?: number) {
      const nextStyle = `top: ${String(computeTopPx(overrideWindowWidth))}px;`;

      if (nextStyle !== this.data.topStyle) {
        this.setData({ topStyle: nextStyle });
      }
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncTopInset(size.size.windowWidth);
    },
    show() {
      this.syncTopInset();
    },
  },
  properties: {
    actionText: { type: String, value: "" },
    message: { type: String, value: "" },
    visible: { type: Boolean, value: false },
  },
});
