import { getStatusBarHeight } from "../../utils/wx-compat.js";

Component({
  data: { statusBarHeight: 20 },
  lifetimes: {
    attached() {
      this.setData({ statusBarHeight: getStatusBarHeight(20) });
    },
  },
  methods: {
    onBack() {
      const pages = getCurrentPages();

      if (pages.length > 1) {
        void wx.navigateBack();
      } else {
        void wx.reLaunch({
          url: this.data.fallbackUrl || "/pages/owner/home/index",
        });
      }
    },
    onRight() {
      this.triggerEvent("right");
    },
  },
  properties: {
    back: { type: Boolean, value: false },
    fallbackUrl: { type: String, value: "/pages/owner/home/index" },
    rightIcon: { type: String, value: "" },
    rightText: { type: String, value: "" },
    title: { type: String, value: "" },
  },
});
