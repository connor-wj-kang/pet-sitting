import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";
import type {
  ClientPetInput,
  IntakeInviteStatus,
  PetSpecies,
  SubmitPublicIntakeInput,
} from "../../../utils/v2/types.js";

import { getErrorMessage, getErrorStatusCode } from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  fetchPublicIntake,
  submitPublicIntake,
  uploadSchedulePhoto,
} from "../../../utils/v2/api.js";
import {
  getSitterMonogram,
  validateClientInput,
  validatePhoneInput,
} from "../../../utils/v2/schedule-helpers.js";
import { chooseCompressedImages } from "../../../utils/wx-compat.js";

type FKey =
  | "accessCode"
  | "accessHint"
  | "checklistText"
  | "compound"
  | "owner"
  | "phone"
  | "unit"
  | "vet";

type IntakeCustom = {
  loadInvite: () => Promise<void>;
  onAct: (
    e: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { a?: string; i?: number; s?: string }
    >,
  ) => void;
  onInp: (
    e: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { f?: string; i?: number }
    >,
  ) => void;
  onSitterErr: () => void;
  onSubmit: () => Promise<void>;
};

type IntakeData = {
  accessCode: string;
  accessHint: string;
  accOpen: boolean;
  avErr: boolean;
  back: boolean;
  canSub: boolean;
  checklistText: string;
  code: string;
  compound: string;
  err: string;
  fErr: string;
  lat: null | number;
  lng: null | number;
  loading: boolean;
  mono: string;
  owner: string;
  pets: PetDraft[];
  phone: string;
  photoPath: string;
  photoUrl: string;
  sAv: string;
  showCode: boolean;
  skyline: SkylineShellState;
  sName: string;
  st: "" | IntakeInviteStatus;
  sub: boolean;
  unit: string;
  up: boolean;
  vet: string;
};

type IntakeRt = {
  sky: null | SkylineShellBinding;
  upReq: number;
};

type PetDraft = { breed: string; k: number; name: string; species: PetSpecies };

const rts = new WeakMap<object, IntakeRt>();
let nextK = 2;

const getRt = (inst: object): IntakeRt => {
  const hit = rts.get(inst);

  if (hit) {
    return hit;
  }

  const next: IntakeRt = { sky: null, upReq: 0 };
  rts.set(inst, next);

  return next;
};

const isFKey = (v: unknown): v is FKey =>
  v === "accessCode" ||
  v === "accessHint" ||
  v === "checklistText" ||
  v === "compound" ||
  v === "owner" ||
  v === "phone" ||
  v === "unit" ||
  v === "vet";

const canSubmit = (owner: string, phone: string, pets: readonly PetDraft[]) =>
  owner.trim().length > 0 &&
  phone.trim().length > 0 &&
  pets.some((p) => p.name.trim().length > 0);

Page<IntakeData, IntakeCustom>({
  data: {
    accessCode: "",
    accessHint: "",
    accOpen: false,
    avErr: false,
    back: false,
    canSub: false,
    checklistText: "",
    code: "",
    compound: "",
    err: "",
    fErr: "",
    lat: null,
    lng: null,
    loading: true,
    mono: "宠",
    owner: "",
    pets: [{ breed: "", k: 1, name: "", species: "cat" }],
    phone: "",
    photoPath: "",
    photoUrl: "",
    sAv: "",
    showCode: false,
    skyline: createSkylineShellDefaults(),
    sName: "",
    st: "",
    sub: false,
    unit: "",
    up: false,
    vet: "",
  },

  async loadInvite() {
    if (!this.data.code) {
      this.setData({
        err: "建档链接无效，请联系宠托师重新发送",
        loading: false,
      });
      return;
    }

    this.setData({ err: "", loading: true });

    try {
      const info = await fetchPublicIntake(this.data.code);
      this.setData({
        avErr: false,
        err: "",
        loading: false,
        mono: getSitterMonogram(info.sitterName),
        sAv: info.sitterAvatar,
        sName: info.sitterName || "宠托师",
        st: info.status,
      });
    } catch (error) {
      this.setData({
        err: getErrorMessage(error, "该建档链接不可用或已失效"),
        loading: false,
      });
    }
  },

  onAct(e) {
    const ds = e.currentTarget.dataset;
    const a = ds.a ?? "";
    tapFeedback();

    if (a === "retry") {
      void this.loadInvite();
    } else if (a === "acc") {
      this.setData({ accOpen: !this.data.accOpen });
    } else if (a === "code") {
      this.setData({ showCode: !this.data.showCode });
    } else if (a === "add") {
      if (this.data.pets.length >= 10) {
        void wx.showToast({ icon: "none", title: "最多添加 10 只宠物" });
        return;
      }

      nextK += 1;
      const pets: PetDraft[] = [
        ...this.data.pets,
        { breed: "", k: nextK, name: "", species: "cat" },
      ];
      this.setData({
        canSub: canSubmit(this.data.owner, this.data.phone, pets),
        pets,
      });
    } else if (a === "rem") {
      const idx = Number(ds.i ?? -1);

      if (this.data.pets.length <= 1 || idx < 0) {
        return;
      }

      const pets = this.data.pets.filter((_, i) => i !== idx);
      this.setData({
        canSub: canSubmit(this.data.owner, this.data.phone, pets),
        pets,
      });
    } else if (a === "sp") {
      const idx = Number(ds.i ?? -1);
      const species: PetSpecies = ds.s === "dog" ? "dog" : "cat";

      if (idx >= 0) {
        this.setData({
          pets: this.data.pets.map((p, i) =>
            i === idx ? { ...p, species } : p,
          ),
        });
      }
    } else if (a === "photo") {
      if (this.data.up) {
        return;
      }

      chooseCompressedImages({
        count: 1,
        onSelect: (paths) => {
          const filePath = paths[0];

          if (!filePath) {
            return;
          }

          const rt = getRt(this);
          const req = rt.upReq + 1;
          rt.upReq = req;
          this.setData({ fErr: "", up: true });
          void uploadSchedulePhoto(filePath)
            .then((uploaded) => {
              if (rt.upReq !== req || this.data.st !== "OPEN") {
                return;
              }

              this.setData({
                photoPath: uploaded.path,
                photoUrl: uploaded.url,
                up: false,
              });
            })
            .catch((error: unknown) => {
              if (rt.upReq !== req) {
                return;
              }

              this.setData({ up: false });
              void wx.showToast({
                icon: "none",
                title: getErrorMessage(error, "照片上传失败，可跳过后提交"),
              });
            });
        },
        sourceType: ["album", "camera"],
      });
    } else if (a === "clrPhoto") {
      getRt(this).upReq += 1;
      this.setData({ photoPath: "", photoUrl: "", up: false });
    } else if (a === "poi") {
      wx.chooseLocation({
        fail: (err) => {
          if (!err.errMsg.toLowerCase().includes("cancel")) {
            void wx.showToast({
              icon: "none",
              title: "未获取到定位，请直接输入小区名称",
            });
          }
        },
        success: (res) => {
          this.setData({
            compound: (res.name || res.address).trim() || this.data.compound,
            lat: Number.isFinite(res.latitude) ? res.latitude : null,
            lng: Number.isFinite(res.longitude) ? res.longitude : null,
          });
        },
      });
    }
  },

  onInp(e) {
    const ds = e.currentTarget.dataset;
    const f = ds.f;

    if (ds.i !== undefined) {
      const idx = Number(ds.i);
      const k = f === "breed" ? "breed" : "name";
      const pets = this.data.pets.map((p, i) =>
        i === idx ? { ...p, [k]: e.detail.value } : p,
      );
      this.setData({
        canSub: canSubmit(this.data.owner, this.data.phone, pets),
        fErr: "",
        pets,
      });
      return;
    }

    if (!isFKey(f)) {
      return;
    }

    const v = e.detail.value;
    this.setData({
      canSub: canSubmit(
        f === "owner" ? v : this.data.owner,
        f === "phone" ? v : this.data.phone,
        this.data.pets,
      ),
      [f]: v,
      fErr: "",
      ...(f === "compound" ? { lat: null, lng: null } : {}),
    });
  },

  onLoad(options) {
    const rt = getRt(this);
    rt.sky?.();
    rt.sky = bindSkylineShell(this);
    this.setData({
      back: getCurrentPages().length > 1,
      code: options.code ? decodeURIComponent(options.code).trim() : "",
    });
    void this.loadInvite();
  },

  onShareAppMessage() {
    return {
      path: `/pages/v2/intake/index?code=${encodeURIComponent(this.data.code)}`,
      title: `${this.data.sName || "宠托师"} 邀请你填写宠物档案`,
    };
  },

  onSitterErr() {
    if (!this.data.avErr) {
      this.setData({ avErr: true });
    }
  },

  async onSubmit() {
    const d = this.data;

    if (d.sub || d.up || d.st !== "OPEN") {
      return;
    }

    const owner = d.owner.trim();
    const phone = d.phone.trim();
    const err = !owner
      ? "请填写家长称呼"
      : !phone
        ? "请填写微信或手机号"
        : !validatePhoneInput(phone).valid
          ? validatePhoneInput(phone).error
          : validateClientInput({ owner, pets: d.pets, phone }).error;

    if (err) {
      this.setData({ fErr: err });
      return;
    }

    const pets: ClientPetInput[] = d.pets
      .map((p) => ({
        ...(p.breed.trim() ? { breed: p.breed.trim() } : {}),
        name: p.name.trim(),
        species: p.species,
      }))
      .filter((p) => p.name.length > 0);
    const list = d.checklistText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const payload: SubmitPublicIntakeInput = {
      ...(d.accessCode.trim() ? { accessCode: d.accessCode.trim() } : {}),
      ...(d.accessHint.trim() ? { accessHint: d.accessHint.trim() } : {}),
      ...(d.compound.trim() ? { compound: d.compound.trim() } : {}),
      ...(list.length > 0 ? { defaultChecklist: list } : {}),
      ...(d.lat !== null ? { latitude: d.lat } : {}),
      ...(d.lng !== null ? { longitude: d.lng } : {}),
      owner,
      pets,
      phone,
      ...(d.photoPath ? { photoPath: d.photoPath } : {}),
      ...(d.unit.trim() ? { unit: d.unit.trim() } : {}),
      ...(d.vet.trim() ? { vet: d.vet.trim() } : {}),
    };

    tapFeedback();
    this.setData({ fErr: "", sub: true });

    try {
      await submitPublicIntake(d.code, payload);
      getRt(this).upReq += 1;
      this.setData({
        accessCode: "",
        accessHint: "",
        checklistText: "",
        compound: "",
        owner: "",
        pets: [],
        phone: "",
        photoPath: "",
        photoUrl: "",
        showCode: false,
        st: "SUBMITTED",
        sub: false,
        unit: "",
        up: false,
        vet: "",
      });
    } catch (error) {
      if (getErrorStatusCode(error) === 409) {
        this.setData({ sub: false });
        await this.loadInvite();
        return;
      }

      this.setData({
        fErr: getErrorMessage(error, "提交失败，请检查后重试"),
        sub: false,
      });
    }
  },

  onUnload() {
    const rt = rts.get(this);

    if (!rt) {
      return;
    }

    rt.upReq += 1;
    rt.sky?.();
    rts.delete(this);
  },
});
