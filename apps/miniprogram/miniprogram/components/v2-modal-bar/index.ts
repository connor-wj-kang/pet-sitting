Component({
  methods: {
    onL() {
      this.triggerEvent("lefttap");
    },
    onR() {
      if (!this.data.rightDisabled && !this.data.rightLoading) {
        this.triggerEvent("righttap");
      }
    },
  },
  properties: {
    embedded: { type: Boolean, value: false },
    leftClose: { type: Boolean, value: true },
    leftLabel: { type: String, value: "关闭" },
    leftText: { type: String, value: "" },
    ml: {
      type: Object,
      value: {
        grabberStyle: "height:36px;",
        headerRowStyle: "padding-left:16px;padding-right:16px;",
        isWide: false,
        shellTopStyle: "",
        showGrabber: true,
      },
    },
    rightDisabled: { type: Boolean, value: false },
    rightLabel: { type: String, value: "保存" },
    rightLoading: { type: Boolean, value: false },
    rightPill: { type: Boolean, value: false },
    rightText: { type: String, value: "" },
    rightTone: { type: String, value: "accent" },
    rightType: { type: String, value: "" },
    title: { type: String, value: "" },
    titleAlign: { type: String, value: "center" },
    wide: { type: Boolean, value: false },
  },
});
