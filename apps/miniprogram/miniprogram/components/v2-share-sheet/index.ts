import { tapFeedback } from "../../utils/wx-compat.js";

type Row = { accent?: boolean; label: string; value: string };
type Tap = WechatMiniprogram.TouchEvent<object, object, { url?: string }>;

const list = <T>(): T[] => [];

Component({
  data: { pics: list<string>() },
  methods: {
    onClose() {
      this.triggerEvent("close");
    },
    onPhoto(e: Tap) {
      const current = e.currentTarget.dataset.url;

      if (current && this.data.pics.length > 0) {
        void wx.previewImage({ current, urls: this.data.pics });
      }
    },
    onPreview() {
      const path = this.data.previewPath.trim();

      if (path) {
        tapFeedback();
        this.triggerEvent("openpreview", { path });
      }
    },
    onRetry() {
      tapFeedback();
      this.triggerEvent("retry");
    },
  },
  observers: {
    "open, photoUrls"() {
      this.setData({ pics: this.data.photoUrls.filter(Boolean).slice(0, 3) });
    },
  },
  properties: {
    checklistLines: { type: Array, value: list<string>() },
    ctaLabel: { type: String, value: "转发到微信" },
    description: { type: String, value: "" },
    error: { type: String, value: "" },
    headline: { type: String, value: "" },
    kicker: { type: String, value: "" },
    loading: { type: Boolean, value: false },
    open: { type: Boolean, value: false },
    photoUrls: { type: Array, value: list<string>() },
    previewPath: { type: String, value: "" },
    rows: { type: Array, value: list<Row>() },
    title: { type: String, value: "转发到微信" },
  },
});
