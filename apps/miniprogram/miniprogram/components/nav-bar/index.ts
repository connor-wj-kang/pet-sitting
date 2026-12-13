import { getNavBarMetrics } from "../../utils/wx-compat.js";

Component({
  data: {
    capsuleHeight: 32,
    capsuleRightInset: 104,
    capsuleTop: 26,
    navBarHeight: 44,
    navBottomPadding: 6,
    statusBarHeight: 20,
    totalHeight: 64,
  },
  lifetimes: {
    attached() {
      this.setData(getNavBarMetrics(20));
    },
  },
  methods: {
    onBack() {
      if (this.data.customBack) {
        this.triggerEvent("back");
        return;
      }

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
    customBack: { type: Boolean, value: false },
    fallbackUrl: { type: String, value: "/pages/owner/home/index" },
    rightIcon: { type: String, value: "" },
    rightText: { type: String, value: "" },
    title: { type: String, value: "" },
  },
});
