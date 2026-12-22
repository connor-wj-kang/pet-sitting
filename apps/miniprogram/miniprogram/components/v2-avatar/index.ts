Component({
  data: {
    loadFailed: false,
  },
  methods: {
    onImageError() {
      if (!this.data.loadFailed) {
        this.setData({ loadFailed: true });
      }
    },
  },
  observers: {
    photoUrl() {
      if (this.data.loadFailed) {
        this.setData({ loadFailed: false });
      }
    },
  },
  properties: {
    muted: { type: Boolean, value: false },
    photoUrl: { type: String, value: "" },
    size: { type: String, value: "md" },
    species: { type: String, value: "cat" },
  },
});

export {};
