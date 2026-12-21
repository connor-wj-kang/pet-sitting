import type {
  ClientPetInput,
  PetSpecies,
  SitterClient,
  SitterVisit,
} from "../../utils/v2/types.js";

import { getErrorMessage } from "../../utils/api.js";
import { tapFeedback } from "../../utils/format.js";
import {
  createScheduleClient,
  deleteScheduleClient,
  updateScheduleClient,
  uploadSchedulePhoto,
} from "../../utils/v2/api.js";
import {
  formatYuan,
  validateClientInput,
  yuanToFen,
} from "../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  getSystemTheme,
  subscribeThemeChange,
} from "../../utils/wx-compat.js";

type CMode = "" | "delete" | "discard";
type DPet = { b: string; id?: string; k: string; n: string; s: PetSpecies };
type Ds = { a?: string; f?: string; i?: number | string };
type Tap = WechatMiniprogram.TouchEvent<object, object, Ds>;
type ValEv = WechatMiniprogram.CustomEvent<{ value: string }, object, Ds>;

const CLR_C: { cm: CMode; cmsg: string; ct: string } = {
  cm: "",
  cmsg: "",
  ct: "",
};
const FIELD_KEYS: Record<
  string,
  "ac" | "ah" | "cl" | "cmp" | "ry" | "tel" | "un" | "vet"
> = {
  ac: "ac",
  ah: "ah",
  cl: "cl",
  cmp: "cmp",
  ry: "ry",
  tel: "tel",
  un: "un",
  vet: "vet",
};
const keys = new WeakMap<object, string>();
const list = <T>(): T[] => [];
const nullClient = (): null | SitterClient => null;
const okIdx = (i: number, len: number) =>
  Number.isInteger(i) && i >= 0 && i < len;
const okSave = (o: string, pts: readonly DPet[]) =>
  o.trim().length > 0 && pts.some((p) => p.n.trim().length > 0);
const ph = (t = getSystemTheme()) =>
  t === "dark" ? "color: #a89d93;" : "color: #786b62;";
const unsubs = new WeakMap<object, () => void>();

const mkEdit = (c: null | SitterClient = null) => {
  const pts: DPet[] =
    c && c.pets.length > 0
      ? c.pets.map((p, i) => ({
          b: p.breed,
          id: p.id,
          k: p.id || `e_${String(i)}`,
          n: p.name,
          s: p.species,
        }))
      : [{ b: "", k: `n_${String(Date.now())}`, n: "", s: "cat" }];

  return {
    ...CLR_C,
    ac: "",
    ah: c?.accessHint ?? "",
    ao: Boolean(c),
    cl: c ? c.defaultChecklist.join("\n") : "",
    cmp: c?.compound ?? "",
    cph: c?.hasAccessCode
      ? "已加密保存，留空则保持不变"
      : "输入门禁密码或取钥匙说明",
    dir: false,
    eid: c?.id ?? "",
    ie: Boolean(c),
    lat: c ? c.latitude : null,
    lng: c ? c.longitude : null,
    ok: c ? okSave(c.owner, pts) : false,
    ow: c?.owner ?? "",
    pp: c?.photoPath ?? "",
    pts,
    pu: c?.photoUrl ?? "",
    ry: c ? formatYuan(c.defaultRateFen || 6800) : "68",
    sc: false,
    sp: pts[0]?.s ?? "cat",
    sv: false,
    tel: c?.phone ?? "",
    un: c?.unit ?? "",
    up: false,
    vet: c?.vet ?? "",
  };
};

Component({
  data: { ...mkEdit(), ph: ph() },
  lifetimes: {
    attached() {
      this.setData({ ph: ph() });
      unsubs.set(
        this,
        subscribeThemeChange((t) => {
          this.setData({ ph: ph(t) });
        }),
      );
    },
    detached() {
      keys.delete(this);
      unsubs.get(this)?.();
      unsubs.delete(this);
    },
  },
  methods: {
    closeSelf() {
      this.triggerEvent("close", {
        returnToProfileId: this.data.ie ? this.data.eid : "",
      });
    },
    onAct(e: Tap) {
      const d = this.data;
      const [a, p] = (e.currentTarget.dataset.a ?? "").split(":");
      const i = Number(e.currentTarget.dataset.i);
      tapFeedback();

      if (a === "sh") {
        this.triggerEvent("shareintake", { fromBooking: false });
      } else if (a === "ph" && !d.up) {
        chooseCompressedImages({
          count: 1,
          onSelect: (paths) => {
            const fp = paths[0];

            if (!fp) {
              return;
            }

            void (async () => {
              this.setData({ up: true });

              try {
                const r = await uploadSchedulePhoto(fp);
                this.setData({ dir: true, pp: r.path, pu: r.url, up: false });
              } catch (err) {
                this.setData({ up: false });
                this.toast(getErrorMessage(err, "头像上传失败，请重试"));
              }
            })();
          },
          onUnsupported: () => {
            this.toast("当前环境暂不支持选择照片");
          },
          sourceType: ["album", "camera"],
        });
      } else if (a === "rmph") {
        this.setData({ dir: true, pp: "", pu: "" });
      } else if (a === "loc") {
        wx.chooseLocation({
          fail: (err) => {
            if (!err.errMsg.toLowerCase().includes("cancel")) {
              this.toast("选择位置失败，请检查定位权限");
            }
          },
          success: (res) => {
            this.setData({
              cmp: (res.name || res.address || "").trim() || d.cmp,
              dir: true,
              lat: res.latitude,
              lng: res.longitude,
            });
          },
        });
      } else if (a === "addp") {
        const last = d.pts[d.pts.length - 1]?.s ?? "cat";
        this.setPts([
          ...d.pts,
          {
            b: "",
            k: `p_${String(Date.now())}_${String(d.pts.length)}`,
            n: "",
            s: last,
          },
        ]);
      } else if (a === "rmp" && okIdx(i, d.pts.length) && d.pts.length > 1) {
        this.setPts(d.pts.filter((_, k) => k !== i));
      } else if (a === "sp" && okIdx(i, d.pts.length)) {
        const next: PetSpecies = p === "dog" ? "dog" : "cat";
        this.setPts(d.pts.map((x, k) => (k === i ? { ...x, s: next } : x)));
      } else if (a === "tog") {
        this.setData({ ao: !d.ao });
      } else if (a === "vis") {
        this.setData({ sc: !d.sc });
      } else if (a === "del" && d.ie && d.eid && !d.sv) {
        const ow = d.ow.trim() || "该客户";
        const up = d.visits.filter(
          (v) => v.clientId === d.eid && v.status !== "done",
        ).length;
        this.setData({
          cm: "delete",
          cmsg:
            up > 0
              ? `删除「${ow}」并移除 ${String(up)} 条待上门记录？已完成历史保留。`
              : `确定删除客户「${ow}」？未完成安排将一并移除，已完成历史保留。`,
          ct: "删除客户",
        });
      }
    },
    async onC(e: WechatMiniprogram.BaseEvent) {
      const d = this.data;
      const m = d.cm;
      this.setData(CLR_C);

      if (e.type !== "confirm") {
        return;
      }

      if (m === "discard") {
        this.closeSelf();
      } else if (m === "delete" && d.eid) {
        this.setData({ sv: true });
        const owner = d.ow.trim();

        try {
          const res = await deleteScheduleClient(d.eid);
          this.setData({ dir: false, sv: false });
          this.triggerEvent("clientdeleted", {
            deletedClientId: res.deletedClientId || d.eid,
            owner,
            removedTripIds: res.removedTripIds,
            removedVisitIds: res.removedVisitIds,
          });
        } catch (err) {
          this.setData({ sv: false });
          this.toast(getErrorMessage(err, "删除客户失败，请重试"));
        }
      }
    },
    onClose() {
      const d = this.data;

      if (d.sv) {
        return;
      }

      if (d.dir) {
        this.setData({
          cm: "discard",
          cmsg: "放弃未保存的客户资料修改？",
          ct: "放弃修改",
        });
      } else {
        this.closeSelf();
      }
    },
    onInp(e: ValEv) {
      const d = this.data;
      const f = e.currentTarget.dataset.f ?? "";
      const v = e.detail.value;

      if (f === "ow") {
        this.setData({ dir: true, ok: okSave(v, d.pts), ow: v });
      } else if (f === "pn" || f === "pb") {
        const idx = Number(e.currentTarget.dataset.i);

        if (okIdx(idx, d.pts.length)) {
          this.setPts(
            d.pts.map((p, k) =>
              k === idx ? { ...p, ...(f === "pb" ? { b: v } : { n: v }) } : p,
            ),
          );
        }
      } else {
        const key = FIELD_KEYS[f];

        if (key) {
          this.setData({ dir: true, [key]: v });
        }
      }
    },
    async onSave() {
      const d = this.data;

      if (d.sv || d.up) {
        return;
      }

      const owner = d.ow.trim();
      const pets: ClientPetInput[] = d.pts
        .filter((p) => p.n.trim().length > 0)
        .map((p) => ({
          ...(p.b.trim() ? { breed: p.b.trim() } : {}),
          ...(p.id ? { id: p.id } : {}),
          name: p.n.trim(),
          species: p.s,
        }));
      const sp: PetSpecies = pets[0]?.species ?? "cat";
      const cat = sp === "cat";
      const rateFen = yuanToFen(d.ry) || (cat ? 6800 : 8800);
      const chk = validateClientInput({
        defaultRateFen: rateFen,
        owner,
        pets,
        phone: d.tel,
      });

      if (!chk.valid) {
        this.toast(chk.error);
        return;
      }

      const lines = d.cl
        .split(/\r?\n+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const code = d.ac.trim();
      const base = {
        ...(code ? { accessCode: code } : {}),
        accessHint: d.ah.trim(),
        compound: d.cmp.trim(),
        defaultChecklist:
          lines.length > 0
            ? lines
            : d.ie
              ? []
              : cat
                ? ["喂粮换水", "铲猫砂", "拍视频反馈"]
                : ["遛弯30分钟", "换水擦爪", "拍视频反馈"],
        defaultRateFen: rateFen,
        latitude: d.lat,
        longitude: d.lng,
        owner,
        pets,
        phone: d.tel.trim(),
        photoPath: d.pp || null,
        unit: d.un.trim(),
        vet: d.vet.trim(),
      };

      tapFeedback();
      this.setData({ sv: true });

      try {
        const isEdit = Boolean(d.ie && d.eid);
        const res = isEdit
          ? await updateScheduleClient(d.eid, base)
          : {
              client: await createScheduleClient({
                ...base,
                lastService: cat ? "上门喂猫" : "上门遛狗",
              }),
              updatedVisitIds: list<string>(),
            };
        this.setData({ dir: false, sv: false });
        this.triggerEvent("clientsaved", {
          client: res.client,
          isEdit,
          updatedVisitIds: res.updatedVisitIds,
        });
      } catch (err) {
        this.setData({ sv: false });
        this.toast(getErrorMessage(err, "保存客户资料失败，请重试"));
      }
    },
    setPts(pts: DPet[]) {
      this.setData({
        dir: true,
        ok: okSave(this.data.ow, pts),
        pts,
        sp: pts[0]?.s ?? "cat",
      });
    },
    toast(message: string) {
      this.triggerEvent("toast", { message });
    },
  },
  observers: {
    "open, client"(o: boolean, c: null | SitterClient) {
      if (o) {
        const key = c ? `e:${c.id}` : "new";

        if (keys.get(this) !== key) {
          keys.set(this, key);
          this.setData(mkEdit(c));
        }
      } else {
        keys.delete(this);
        this.setData(CLR_C);
      }
    },
  },
  properties: {
    client: { type: null, value: nullClient() },
    open: { type: Boolean, value: false },
    visits: { type: Array, value: list<SitterVisit>() },
  },
});
