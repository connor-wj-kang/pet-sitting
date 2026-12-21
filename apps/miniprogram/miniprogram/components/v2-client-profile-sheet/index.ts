import type {
  PetSpecies,
  SitterClient,
  SitterVisit,
} from "../../utils/v2/types.js";

import { getErrorMessage } from "../../utils/api.js";
import { tapFeedback } from "../../utils/format.js";
import { fetchClientAccess } from "../../utils/v2/api.js";
import { formatCnDate } from "../../utils/v2/calendar.js";
import {
  formatYuanLabel,
  sortVisitsChronologically,
} from "../../utils/v2/schedule-helpers.js";

type PChip = { id: string; n: string; s: string };
type Tap = WechatMiniprogram.TouchEvent<
  object,
  object,
  { a?: string; id?: string }
>;
type UpV = { d: string; id: string; p: string; s: string; t: string };

const bump = (o: object) => {
  const n = (reqIds.get(o) ?? 0) + 1;
  reqIds.set(o, n);

  return n;
};
const defSp = (): PetSpecies => "cat";
const lids = new WeakMap<object, string>();
const list = <T>(): T[] => [];
const nullClient = (): null | SitterClient => null;
const reqIds = new WeakMap<object, number>();
const RST = { ac: "", al: false, ar: false };

Component({
  data: {
    ...RST,
    ad: "",
    ah: "",
    ps: list<PChip>(),
    rt: "¥68",
    sp: defSp(),
    up: list<UpV>(),
    ut: 0,
  },
  lifetimes: {
    detached() {
      lids.delete(this);
      reqIds.delete(this);
    },
  },
  methods: {
    copy(data: string, ok: string, fail: string) {
      if (!data) {
        this.toast(fail);
        return;
      }

      void wx.setClipboardData({
        data,
        fail: () => {
          this.toast(fail);
        },
        success: () => {
          this.toast(ok);
        },
      });
    },
    onAct(e: Tap) {
      const c = this.data.client;

      if (!c) {
        return;
      }

      const { a, id } = e.currentTarget.dataset;
      tapFeedback();

      if (a === "bk") {
        this.triggerEvent("book", { clientId: c.id });
      } else if (a === "ph") {
        this.copy(c.phone.trim(), "已复制联系方式", "复制联系方式失败");
      } else if (a === "nav") {
        const ad = `${c.compound} ${c.unit}`.trim();
        const cp = () => {
          this.copy(
            ad,
            "已复制地址，可粘贴到地图导航",
            "该客户暂未填写小区地址",
          );
        };

        if (typeof c.latitude === "number" && typeof c.longitude === "number") {
          void wx.openLocation({
            address: ad || c.compound,
            fail: cp,
            latitude: c.latitude,
            longitude: c.longitude,
            name: c.compound || c.owner,
          });
        } else {
          cp();
        }
      } else if (a === "acc") {
        void this.togAcc(c.id);
      } else if (a === "v" && id) {
        this.triggerEvent("openvisit", { visitId: id });
      }
    },
    onClose() {
      this.triggerEvent("close");
    },
    onEdit() {
      const c = this.data.client;

      if (c) {
        tapFeedback();
        this.triggerEvent("edit", { clientId: c.id });
      }
    },
    sync(reset: boolean) {
      const { client: c, visits } = this.data;

      if (!c) {
        bump(this);
        this.setData(RST);
        return;
      }

      if (reset) {
        bump(this);
      }

      const up = sortVisitsChronologically(
        visits.filter((v) => v.clientId === c.id && v.status !== "done"),
      );
      this.setData({
        ...(reset ? RST : {}),
        ad: `${c.compound} ${c.unit}`.trim() || "未填写地址",
        ah: c.accessHint || "入户方式待补充",
        ps: c.pets.map((p, i) => ({
          id: p.id || `p_${String(i)}`,
          n: p.name,
          s: p.breed || (p.species === "cat" ? "猫咪" : "狗狗"),
        })),
        rt: formatYuanLabel(c.defaultRateFen),
        sp: c.pets[0]?.species ?? "cat",
        up: up.slice(0, 6).map((v) => ({
          d: formatCnDate(v.date),
          id: v.id,
          p: v.pet,
          s: v.service,
          t: v.start,
        })),
        ut: up.length,
      });
    },
    toast(message: string) {
      this.triggerEvent("toast", { message });
    },
    async togAcc(cid: string) {
      const d = this.data;

      if (d.al) {
        return;
      }

      if (d.ar) {
        bump(this);
        this.setData({ ac: "", ar: false });
        return;
      }

      const req = bump(this);
      this.setData({ al: true });

      try {
        const s = await fetchClientAccess(cid);

        if (reqIds.get(this) === req) {
          this.setData({
            ac: s.accessCode,
            ah: s.accessHint || d.ah,
            al: false,
            ar: true,
          });
        }
      } catch (err) {
        if (reqIds.get(this) === req) {
          this.setData({ al: false });
          this.toast(getErrorMessage(err, "读取门禁信息失败"));
        }
      }
    },
  },
  observers: {
    "open, client"(o: boolean, c: null | SitterClient) {
      if (o) {
        const id = c?.id ?? "";
        const sw = lids.get(this) !== id;

        if (id) {
          lids.set(this, id);
        } else {
          lids.delete(this);
        }

        this.sync(sw);
      } else {
        lids.delete(this);
        bump(this);
        this.setData(RST);
      }
    },
    visits() {
      if (this.data.open && this.data.client) {
        this.sync(false);
      }
    },
  },
  properties: {
    client: { type: null, value: nullClient() },
    open: { type: Boolean, value: false },
    visits: { type: Array, value: list<SitterVisit>() },
  },
});
