import { tapFeedback } from "../../utils/format.js";

Component({
  methods: {
    onActionTap() {
      tapFeedback();
      this.triggerEvent("action");
    },
  },
  properties: {
    actionLabel: { type: String, value: "" },
    description: { type: String, value: "" },
    icon: { type: String, value: "" },
    spacing: { type: String, value: "canvas" },
    title: { type: String, value: "" },
  },
});

export {};
