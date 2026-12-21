import type { PetSpecies, SitterClient } from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import { fetchClientAccess } from "../../../utils/v2/api.js";
import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  bindModalShell,
  consumePendingModalToast,
  createModalPageData,
  getClientById,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuanLabel,
  sortVisitsChronologically,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type PData = ReturnType<typeof createModalPageData> & {
  ac: string;
  ad: string;
  ah: string;
  al: boolean;
  ar: boolean;
  client: null | SitterClient;
  ps: Array<{ id: string; n: string; s: string; sp: PetSpecies }>;
  rt: string;
  sp: PetSpecies;
  up: Array<{ d: string; id: string; p: string; s: string; t: string }>;
  ut: number;
};
type PInst = { data: PData; setData: (p: Partial<PData>) => void };
type Rt = {
  cid: string;
  req: number;
  sh: null | ReturnType<typeof bindModalShell>;
  unsub: (() => void) | null;
};

const RST = { ac: "", al: false, ar: false };
const rts = new WeakMap<object, Rt>();
const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = { cid: "", req: 0, sh: null, unsub: null };
  rts.set(o, nx);

  return nx;
};
const bump = (o: object) => (getRt(o).req += 1);
const cpTxt = (p: PInst, data: string, ok: string, fail: string) => {
  const sh = getRt(p).sh;

  if (!data) {
    sh?.showToast(fail);
    return;
  }

  void wx.setClipboardData({
    data,
    fail: () => sh?.showToast(fail),
    success: () => sh?.showToast(ok),
  });
};
const syncC = (p: PInst, rst: boolean) => {
  const c = getClientById(getRt(p).cid);

  if (!c) {
    bump(p);
    p.setData({ ...RST, client: null, ps: [], up: [], ut: 0 });
    return;
  }

  if (rst) {
    bump(p);
  }

  const up = sortVisitsChronologically(
    getScheduleSnapshot().visits.filter(
      (v) => v.clientId === c.id && v.status !== "done",
    ),
  );
  p.setData({
    ...(rst ? RST : {}),
    ad: `${c.compound} ${c.unit}`.trim() || "未填写地址",
    ah: c.accessHint || "入户方式待补充",
    client: c,
    ps: c.pets.map((pt, i) => ({
      id: pt.id || `p_${String(i)}`,
      n: pt.name,
      s: pt.breed || (pt.species === "cat" ? "猫咪" : "狗狗"),
      sp: pt.species,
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
};
const togAcc = async (p: PInst, cid: string) => {
  const d = p.data;

  if (d.al) {
    return;
  }

  if (d.ar) {
    bump(p);
    p.setData({ ac: "", ar: false });
    return;
  }

  const req = bump(p);
  p.setData({ al: true });

  try {
    const s = await fetchClientAccess(cid);

    if (getRt(p).req === req) {
      p.setData({
        ac: s.accessCode,
        ah: s.accessHint || d.ah,
        al: false,
        ar: true,
      });
    }
  } catch (e) {
    if (getRt(p).req === req) {
      p.setData({ al: false });
      getRt(p).sh?.showToast(getErrorMessage(e, "读取门禁信息失败"));
    }
  }
};
const boot = (p: PInst) =>
  void getRt(p).sh?.runBoot("加载客户档案失败，请重试", () => syncC(p, true));

const pData: PData = {
  ...createModalPageData(),
  ...RST,
  ad: "",
  ah: "",
  client: null,
  ps: [],
  rt: "¥68",
  sp: "cat",
  up: [],
  ut: 0,
};

Page({
  data: pData,

  onAct(e: { currentTarget: { dataset: { a?: string; id?: string } } }) {
    const c = this.data.client;

    if (!c) {
      return;
    }

    const { a, id } = e.currentTarget.dataset;
    tapFeedback();

    if (a === "bk") {
      navigateToModalPage(
        `/pages/v2/booking/index?clientId=${encodeURIComponent(c.id)}&nested=1`,
        { nested: true },
      );
    } else if (a === "ph") {
      cpTxt(this, c.phone.trim(), "已复制联系方式", "复制联系方式失败");
    } else if (a === "nav") {
      const ad = `${c.compound} ${c.unit}`.trim();
      const cp = () =>
        cpTxt(
          this,
          ad,
          "已复制地址，可粘贴到地图导航",
          "该客户暂未填写小区地址",
        );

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
      void togAcc(this, c.id);
    } else if (a === "v" && id) {
      navigateToModalPage(
        `/pages/v2/visit-detail/index?id=${encodeURIComponent(id)}&nested=1`,
        { nested: true },
      );
    }
  },

  onClose() {
    tapFeedback();
    navigateBackModal(1);
  },

  onEdit() {
    const c = this.data.client;

    if (c) {
      tapFeedback();
      navigateToModalPage(
        `/pages/v2/client-edit/index?id=${encodeURIComponent(c.id)}&nested=1`,
        { nested: true },
      );
    }
  },

  onLoad(opts) {
    const rt = getRt(this);
    rt.cid = safeDecodeParam(opts.id);
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);
    rt.unsub?.();
    rt.unsub = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncC(this, false);
      }
    });

    if (getScheduleSnapshot().loaded) {
      syncC(this, true);
    } else if (rt.cid) {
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

  onShow() {
    const rt = getRt(this);
    rt.sh?.onShow();

    if (!this.data.loading && getScheduleSnapshot().loaded) {
      syncC(this, false);
    }

    const m = consumePendingModalToast();

    if (m) {
      rt.sh?.showToast(m);
    }
  },

  onToastDismiss() {
    getRt(this).sh?.dismissToast();
  },

  onUnload() {
    const rt = rts.get(this);

    if (rt) {
      rt.req += 1;
      rt.sh?.unbind();
      rt.unsub?.();
      rts.delete(this);
    }
  },
});
