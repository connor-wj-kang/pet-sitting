import type { PetSpecies, SitterVisit } from "../../../utils/v2/types.js";

import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  bindModalShell,
  consumePendingModalToast,
  createModalPageData,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import { filterVisitsByQuery } from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type Row = {
  ar: string;
  dl: string;
  dn: boolean;
  id: string;
  ow: string;
  pt: string;
  pu: string;
  sp: PetSpecies;
  st: string;
  sv: string;
};
type Rt = {
  sh: null | ReturnType<typeof bindModalShell>;
  unsub: (() => void) | null;
};
type SData = ReturnType<typeof createModalPageData> & {
  q: string;
  rows: Row[];
};
type SInst = { data: SData; setData: (p: Partial<SData>) => void };
type Tap = WechatMiniprogram.TouchEvent<object, object, { id?: string }>;

const rts = new WeakMap<object, Rt>();
const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = { sh: null, unsub: null };
  rts.set(o, nx);

  return nx;
};

const mapRows = (xs: readonly SitterVisit[], q: string): Row[] =>
  filterVisitsByQuery(xs, q).map((v) => ({
    ar: v.area,
    dl: formatCnDate(v.date),
    dn: v.status === "done",
    id: v.id,
    ow: v.owner,
    pt: v.pet,
    pu: v.photoUrl,
    sp: v.species,
    st: v.start,
    sv: v.service,
  }));

const syncRows = (p: SInst, query = p.data.q): void => {
  p.setData({ rows: mapRows(getScheduleSnapshot().visits, query) });
};

const boot = (p: SInst): void => {
  void getRt(p).sh?.runBoot("加载日程数据失败，请重试", () => syncRows(p));
};

const sData: SData = {
  ...createModalPageData(),
  q: "",
  rows: [],
};

Page({
  data: sData,

  onClear() {
    tapFeedback();
    this.setData({ q: "", rows: mapRows(getScheduleSnapshot().visits, "") });
  },

  onClose() {
    tapFeedback();
    navigateBackModal(1);
  },

  onInput(e: WechatMiniprogram.Input) {
    const q = e.detail.value;
    this.setData({ q, rows: mapRows(getScheduleSnapshot().visits, q) });
  },

  onLoad() {
    const rt = getRt(this);
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);
    rt.unsub?.();
    rt.unsub = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncRows(this);
      }
    });

    if (getScheduleSnapshot().loaded) {
      syncRows(this, this.data.q);
    } else {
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
      syncRows(this);
    }

    const msg = consumePendingModalToast();

    if (msg) {
      rt.sh?.showToast(msg);
    }
  },

  onTap(e: Tap) {
    const visitId = e.currentTarget.dataset.id;

    if (visitId) {
      tapFeedback();
      navigateToModalPage(
        `/pages/v2/visit-detail/index?id=${encodeURIComponent(visitId)}&nested=1`,
        { nested: true },
      );
    }
  },

  onToastDismiss() {
    getRt(this).sh?.dismissToast();
  },

  onUnload() {
    const rt = rts.get(this);

    if (rt) {
      rt.sh?.unbind();
      rt.unsub?.();
      rts.delete(this);
    }
  },
});
