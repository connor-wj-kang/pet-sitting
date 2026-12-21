import {
  getNavBarMetrics,
  subscribeMenuButtonChange,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

const offs = new WeakMap<object, Array<() => void>>();

Component({
  data: { topStyle: "top:72px;" },
  lifetimes: {
    attached() {
      this.sync();
      offs.set(this, [
        subscribeWindowResize((m) => this.sync(m.windowWidth)),
        subscribeMenuButtonChange(() => this.sync()),
      ]);
    },
    detached() {
      offs.get(this)?.forEach((fn) => fn());
      offs.delete(this);
    },
  },
  methods: {
    onActionTap() {
      this.triggerEvent("action");
    },
    onDismissTap() {
      this.triggerEvent("dismiss");
    },
    sync(w?: number) {
      const topStyle = `top:${String(getNavBarMetrics(20, w).totalHeight + 8)}px;`;

      if (topStyle !== this.data.topStyle) {
        this.setData({ topStyle });
      }
    },
  },
  pageLifetimes: {
    resize(s) {
      this.sync(s.size.windowWidth);
    },
    show() {
      this.sync();
    },
  },
  properties: {
    actionText: { type: String, value: "" },
    message: { type: String, value: "" },
    visible: { type: Boolean, value: false },
  },
});
