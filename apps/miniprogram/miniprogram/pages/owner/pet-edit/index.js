import { request, upload } from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";

const FLAGS = [
  "温顺粘人",
  "慢热怕生",
  "爱玩互动",
  "有点护食",
  "需要喂药",
  "老年慢养",
];
const CAT_BREEDS = ["英短", "美短", "布偶", "橘猫", "狸花猫", "银渐层"];
const DOG_BREEDS = ["柯基", "泰迪", "比熊", "柴犬", "博美", "金毛"];
const AGE_PRESETS = ["1 岁以内", "1–3 岁", "3–7 岁", "7 岁以上"];

Page({
  choosePhoto() {
    if (!wx.chooseMedia && !wx.chooseImage) {
      wx.showToast({ icon: "none", title: "当前微信版本不支持选择图片" });
      return;
    }
    const options = {
      count: 1,
      mediaType: ["image"],
      sizeType: ["compressed"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const file = result.tempFiles ? result.tempFiles[0] : null;
        const path = file ? file.tempFilePath : (result.tempFilePaths || [])[0];
        if (path) {
          this.setData({ imagePath: path });
        }
      },
    };
    if (wx.chooseMedia) {
      wx.chooseMedia(options);
    } else {
      wx.chooseImage(options);
    }
  },

  data: {
    age: "",
    agePresets: AGE_PRESETS,
    breed: "",
    breedPresets: CAT_BREEDS,
    flagOptions: FLAGS.map((value) => ({ selected: false, value })),
    imagePath: "",
    name: "",
    note: "",
    selectedFlags: [],
    species: "猫",
    submitting: false,
  },

  onAgeInput(event) {
    this.setData({ age: event.detail.value });
  },

  onBreedInput(event) {
    this.setData({ breed: event.detail.value });
  },

  onNameInput(event) {
    this.setData({ name: event.detail.value });
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  pickAge(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    this.setData({ age: this.data.age === value ? "" : value });
  },

  pickBreed(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    this.setData({ breed: this.data.breed === value ? "" : value });
  },

  selectSpecies(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    this.setData({
      breedPresets: value === "狗" ? DOG_BREEDS : CAT_BREEDS,
      species: value,
    });
  },

  async submit() {
    if (this.data.submitting) {
      return;
    }
    const name = this.data.name.trim();
    if (!name) {
      wx.showToast({ icon: "none", title: "先给毛孩子填个名字吧" });
      return;
    }
    this.setData({ submitting: true });
    try {
      let image = "";
      if (this.data.imagePath) {
        image = (await upload(this.data.imagePath)).path;
      }
      await request("/v1/pets", {
        data: {
          age: this.data.age,
          breed: this.data.breed,
          flags: this.data.selectedFlags,
          image,
          name,
          note: this.data.note,
          species: this.data.species,
        },
        method: "POST",
      });
      tapFeedback();
      wx.showToast({ icon: "success", title: "毛孩子名片已保存" });
      setTimeout(() => {
        const pages = getCurrentPages();
        if (pages.length > 1) {
          wx.navigateBack();
        } else {
          wx.reLaunch({ url: "/pages/owner/home/index" });
        }
      }, 500);
    } catch (error) {
      this.setData({ submitting: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  toggleFlag(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;
    const flagOptions = this.data.flagOptions.map((item) =>
      item.value === value ? { ...item, selected: !item.selected } : item,
    );
    this.setData({
      flagOptions,
      selectedFlags: flagOptions
        .filter((item) => item.selected)
        .map((item) => item.value),
    });
  },
});
