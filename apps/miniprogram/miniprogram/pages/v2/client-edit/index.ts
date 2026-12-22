import type {
  ClientPetInput,
  PetSpecies,
  SitterClient,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  createScheduleClient,
  deleteScheduleClient,
  updateScheduleClient,
  uploadSchedulePhoto,
} from "../../../utils/v2/api.js";
import {
  applyClientCreated,
  applyClientDeleted,
  applyClientSaved,
  bindModalShell,
  createModalPageData,
  getClientById,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  validateClientInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type CMode = "" | "delete" | "discard";
type DPet = { b: string; id?: string; k: string; n: string; s: PetSpecies };
type Ds = { a?: string; f?: string; i?: number | string };
type EData = ReturnType<typeof createModalPageData> &
  ReturnType<typeof mkEdit> & { notFound: boolean };
type EInst = { data: EData; setData: (p: Partial<EData>) => void };
type Rt = {
  cid: string;
  nested: boolean;
  pick: boolean;
  prefillOwner: string;
  sh: null | ReturnType<typeof bindModalShell>;
};

const CLR: { cm: CMode; cmsg: string; ct: string } = {
  cm: "",
  cmsg: "",
  ct: "",
};
const FK: Record<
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
const EXIT = "当前有未保存的客户资料修改，确定离开吗？";
const rts = new WeakMap<object, Rt>();
const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = {
    cid: "",
    nested: false,
    pick: false,
    prefillOwner: "",
    sh: null,
  };
  rts.set(o, nx);

  return nx;
};
const ids0 = (): string[] => [];
const okI = (i: number, n: number) => Number.isInteger(i) && i >= 0 && i < n;
const okS = (o: string, pts: readonly DPet[]) =>
  o.trim().length > 0 && pts.some((p) => p.n.trim().length > 0);
const dirty = (p: EInst, on: boolean) => getRt(p).sh?.setExitAlert(on, EXIT);
const toast = (p: EInst, m: string) => getRt(p).sh?.showToast(m);
const mkEdit = (c: null | SitterClient = null, prefillOwner = "") => {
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
  const ow = c?.owner ?? prefillOwner;

  return {
    ...CLR,
    ac: "",
    ah: c?.accessHint ?? "",
    ao: Boolean(c),
    avErr: false,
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
    ok: okS(ow, pts),
    ow,
    pk: false,
    pp: c?.photoPath ?? "",
    pts,
    pu: c?.photoUrl ?? "",
    ry: c ? formatYuan(c.defaultRateFen || 6800) : "68",
    sc: false,
    sv: false,
    tel: c?.phone ?? "",
    un: c?.unit ?? "",
    up: false,
    vet: c?.vet ?? "",
  };
};
const setPts = (p: EInst, pts: DPet[]) => {
  dirty(p, true);
  p.setData({
    dir: true,
    ok: okS(p.data.ow, pts),
    pts,
  });
};
const initForm = (p: EInst) => {
  const rt = getRt(p);
  const cid = rt.cid;
  dirty(p, false);
  const c = cid ? getClientById(cid) : null;
  p.setData(
    !cid || c
      ? {
          ...mkEdit(c, cid ? "" : rt.prefillOwner),
          err: "",
          loading: false,
          notFound: false,
          pk: rt.pick,
        }
      : { err: "", ie: true, loading: false, notFound: true, pk: false },
  );
};
const boot = (p: EInst) => {
  p.setData({ notFound: false });
  void getRt(p).sh?.runBoot("加载客户资料失败，请重试", () => initForm(p));
};

const eData: EData = { ...createModalPageData(), ...mkEdit(), notFound: false };

Page({
  data: eData,

  onAct(e: { currentTarget: { dataset: Ds } }) {
    const d = this.data;
    const [a, p] = (e.currentTarget.dataset.a ?? "").split(":");
    const i = Number(e.currentTarget.dataset.i);
    tapFeedback();

    if (a === "sh") {
      navigateToModalPage("/pages/v2/share/index?kind=intake&nested=1", {
        nested: true,
      });
    } else if (a === "ph" && !d.up) {
      chooseCompressedImages({
        count: 1,
        onSelect: ([fp]) => {
          if (!fp) {
            return;
          }

          void (async () => {
            this.setData({ up: true });

            try {
              const r = await uploadSchedulePhoto(fp);

              if (rts.has(this)) {
                dirty(this, true);
                this.setData({
                  avErr: false,
                  dir: true,
                  pp: r.path,
                  pu: r.url,
                  up: false,
                });
              }
            } catch (err) {
              if (rts.has(this)) {
                this.setData({ up: false });
                toast(this, getErrorMessage(err, "头像上传失败，请重试"));
              }
            }
          })();
        },
        onUnsupported: () => toast(this, "当前环境暂不支持选择照片"),
        sourceType: ["album", "camera"],
      });
    } else if (a === "rmph") {
      dirty(this, true);
      this.setData({ avErr: false, dir: true, pp: "", pu: "" });
    } else if (a === "loc") {
      wx.chooseLocation({
        fail: (err) => {
          if (!err.errMsg.toLowerCase().includes("cancel")) {
            toast(this, "选择位置失败，请检查定位权限");
          }
        },
        success: (r) => {
          dirty(this, true);
          this.setData({
            cmp: (r.name || r.address || "").trim() || d.cmp,
            dir: true,
            lat: r.latitude,
            lng: r.longitude,
          });
        },
      });
    } else if (a === "addp") {
      setPts(this, [
        ...d.pts,
        {
          b: "",
          k: `p_${String(Date.now())}_${String(d.pts.length)}`,
          n: "",
          s: d.pts[d.pts.length - 1]?.s ?? "cat",
        },
      ]);
    } else if (a === "rmp" && okI(i, d.pts.length) && d.pts.length > 1) {
      setPts(
        this,
        d.pts.filter((_, k) => k !== i),
      );
    } else if (a === "sp" && okI(i, d.pts.length)) {
      const s: PetSpecies = p === "dog" ? "dog" : "cat";
      setPts(
        this,
        d.pts.map((x, k) => (k === i ? { ...x, s } : x)),
      );
    } else if (a === "tog") {
      this.setData({ ao: !d.ao });
    } else if (a === "vis") {
      this.setData({ sc: !d.sc });
    } else if (a === "del" && d.ie && d.eid && !d.sv) {
      const ow = d.ow.trim() || "该客户";
      const up = getScheduleSnapshot().visits.filter(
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

  onAvErr() {
    if (!this.data.avErr) {
      this.setData({ avErr: true });
    }
  },

  async onC(e: { type: string }) {
    const d = this.data;
    const m = d.cm;
    this.setData(CLR);

    if (e.type !== "confirm") {
      return;
    }

    if (m === "discard") {
      dirty(this, false);
      this.setData({ dir: false });
      navigateBackModal(1);
    } else if (m === "delete" && d.eid) {
      const nested = getRt(this).nested;
      this.setData({ sv: true });

      try {
        const res = await deleteScheduleClient(d.eid);

        if (rts.has(this)) {
          dirty(this, false);
          this.setData({ dir: false, sv: false });
        }

        applyClientDeleted({
          deletedClientId: res.deletedClientId || d.eid,
          owner: d.ow.trim(),
          removedTripIds: res.removedTripIds,
          removedVisitIds: res.removedVisitIds,
        });

        if (rts.has(this)) {
          navigateBackModal(nested ? 2 : 1);
        }
      } catch (err) {
        if (rts.has(this)) {
          this.setData({ sv: false });
          toast(this, getErrorMessage(err, "删除客户失败，请重试"));
        }
      }
    }
  },

  onClose() {
    if (this.data.sv) {
      return;
    }

    tapFeedback();

    if (this.data.dir) {
      this.setData({
        cm: "discard",
        cmsg: "放弃未保存的客户资料修改？",
        ct: "放弃修改",
      });
    } else {
      navigateBackModal(1);
    }
  },

  onInp(e: { currentTarget: { dataset: Ds }; detail: { value: string } }) {
    const d = this.data;
    const f = e.currentTarget.dataset.f ?? "";
    const v = e.detail.value;

    if (f === "ow") {
      dirty(this, true);
      this.setData({ dir: true, ok: okS(v, d.pts), ow: v });
    } else if (f === "pn" || f === "pb") {
      const i = Number(e.currentTarget.dataset.i);

      if (okI(i, d.pts.length)) {
        setPts(
          this,
          d.pts.map((p, k) =>
            k === i ? { ...p, ...(f === "pb" ? { b: v } : { n: v }) } : p,
          ),
        );
      }
    } else {
      const k = FK[f];

      if (k) {
        dirty(this, true);
        this.setData({ dir: true, [k]: v });
      }
    }
  },

  onLoad(opts) {
    const rt = getRt(this);
    rt.cid = safeDecodeParam(opts.id);
    rt.nested = opts.nested === "1";
    rt.pick = !rt.cid && opts.pick === "1";
    rt.prefillOwner = rt.cid ? "" : safeDecodeParam(opts.owner);
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);

    if (!rt.cid || getScheduleSnapshot().loaded) {
      initForm(this);
    } else {
      this.setData({ ie: true, pk: false });
      boot(this);
    }
  },

  onReady() {
    getRt(this).sh?.sync();
  },

  onRetry() {
    tapFeedback();
    boot(this);
  },

  async onSave() {
    const d = this.data;

    if (d.sv || d.up || d.loading || d.notFound) {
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
    const cat = (pets[0]?.species ?? "cat") === "cat";
    const rateFen = yuanToFen(d.ry) || (cat ? 6800 : 8800);
    const chk = validateClientInput({
      defaultRateFen: rateFen,
      owner,
      pets,
      phone: d.tel,
    });

    if (!chk.valid) {
      toast(this, chk.error);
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

    const { nested, pick } = getRt(this);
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
            updatedVisitIds: ids0(),
          };

      if (rts.has(this)) {
        dirty(this, false);
        this.setData({ dir: false, sv: false });
      }

      if (!isEdit && pick) {
        applyClientCreated(res.client, { selectForBooking: true });
      } else {
        applyClientSaved({
          client: res.client,
          isEdit,
          showProfileToast: isEdit && nested,
          updatedVisitIds: res.updatedVisitIds,
        });
      }

      if (rts.has(this)) {
        navigateBackModal(1);
      }
    } catch (err) {
      if (rts.has(this)) {
        this.setData({ sv: false });
        toast(this, getErrorMessage(err, "保存客户资料失败，请重试"));
      }
    }
  },

  onShow() {
    getRt(this).sh?.onShow();
  },

  onToastDismiss() {
    getRt(this).sh?.dismissToast();
  },

  onUnload() {
    const rt = rts.get(this);

    if (rt) {
      rt.sh?.unbind();
      rts.delete(this);
    }
  },
});
