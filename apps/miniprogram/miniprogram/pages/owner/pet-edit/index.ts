import { getErrorMessage, request, upload } from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";

type FlagOption = {
  selected: boolean;
  value: string;
};

type PetEditPageCustom = {
  choosePhoto: () => void;
  onAgeInput: (event: WechatMiniprogram.Input) => void;
  onBreedInput: (event: WechatMiniprogram.Input) => void;
  onNameInput: (event: WechatMiniprogram.Input) => void;
  onNoteInput: (event: WechatMiniprogram.Input) => void;
  pickAge: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  pickBreed: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectSpecies: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  submit: () => Promise<void>;
  toggleFlag: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
};

type PetEditPageData = {
  age: string;
  agePresets: string[];
  breed: string;
  breedPresets: string[];
  flagOptions: FlagOption[];
  imagePath: string;
  name: string;
  note: string;
  selectedFlags: string[];
  species: string;
  submitting: boolean;
};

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

Page<PetEditPageData, PetEditPageCustom>({
  choosePhoto() {
    if (
      typeof wx.chooseMedia !== "function" &&
      typeof wx.chooseImage !== "function"
    ) {
      void wx.showToast({ icon: "none", title: "当前微信版本不支持选择图片" });
      return;
    }

    if (typeof wx.chooseMedia === "function") {
      wx.chooseMedia({
        count: 1,
        mediaType: ["image"],
        sizeType: ["compressed"],
        sourceType: ["album", "camera"],
        success: (result) => {
          const path = result.tempFiles[0]?.tempFilePath;

          if (path) {
            this.setData({ imagePath: path });
          }
        },
      });
    } else {
      wx.chooseImage({
        count: 1,
        sizeType: ["compressed"],
        sourceType: ["album", "camera"],
        success: (result) => {
          const path = result.tempFilePaths[0];

          if (path) {
            this.setData({ imagePath: path });
          }
        },
      });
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
    const value = event.currentTarget.dataset.value || "";
    this.setData({ age: this.data.age === value ? "" : value });
  },

  pickBreed(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "";
    this.setData({ breed: this.data.breed === value ? "" : value });
  },

  selectSpecies(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "猫";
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
      void wx.showToast({ icon: "none", title: "先给毛孩子填个名字吧" });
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
      void wx.showToast({ icon: "success", title: "毛孩子名片已保存" });
      setTimeout(() => {
        const pages = getCurrentPages();

        if (pages.length > 1) {
          void wx.navigateBack();
        } else {
          void wx.reLaunch({ url: "/pages/owner/home/index" });
        }
      }, 500);
    } catch (error) {
      this.setData({ submitting: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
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
