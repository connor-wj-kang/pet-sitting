import { tapFeedback } from "../../utils/format.js";

Component({
  methods: {
    onActionTap() {
      tapFeedback();
      this.triggerEvent("action");
    },
    onSecondaryTap() {
      tapFeedback();
      this.triggerEvent("secondary");
    },
  },
  properties: {
    actionLabel: { type: String, value: "" },
    description: { type: String, value: "" },
    icon: { type: String, value: "" },
    secondaryLabel: { type: String, value: "" },
    spacing: { type: String, value: "canvas" },
    title: { type: String, value: "" },
  },
});
