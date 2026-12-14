import { buildViewportClass } from "../../utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

type BackdropRuntimeState = {
  unsubscribeResize: (() => void) | null;
};

const runtimeStates = new WeakMap<object, BackdropRuntimeState>();

const getRuntimeState = (instance: object): BackdropRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: BackdropRuntimeState = {
    unsubscribeResize: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

Component({
  data: {
    isWide: false,
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.syncViewport();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.applyWideState(
          buildViewportClass(metrics).split(" ").includes("vp-md"),
        );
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
      this.applyWideState(
        buildViewportClass(metrics).split(" ").includes("vp-md"),
      );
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
