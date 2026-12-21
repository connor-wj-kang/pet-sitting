Component({
  methods: {
    onL() {
      this.triggerEvent("lefttap");
    },
    onR() {
      if (!this.data.rightDisabled) {
        this.triggerEvent("righttap");
      }
    },
  },
  properties: {
    embedded: { type: Boolean, value: false },
    leftClose: { type: Boolean, value: false },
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
    rightPill: { type: Boolean, value: false },
    rightText: { type: String, value: "" },
    title: { type: String, value: "" },
    wide: { type: Boolean, value: false },
  },
});
