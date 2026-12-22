import type { PetSpecies, SitterVisit } from "../../../utils/v2/types.js";

import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  bindModalShell,
  consumePendingModalToast,
  createModalPageData,
  createModalPageRuntime,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import { filterVisitsByQuery } from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type SearchPageData = ReturnType<typeof createModalPageData> & {
  query: string;
  visitRows: VisitSearchRow[];
};
type SearchPageInstance = {
  data: SearchPageData;
  setData: (patch: Partial<SearchPageData>) => void;
};
type SearchRuntime = {
  shell: null | ReturnType<typeof bindModalShell>;
  unsubscribeStore: (() => void) | null;
};
type VisitSearchRow = {
  area: string;
  dateLabel: string;
  id: string;
  isDone: boolean;
  owner: string;
  pet: string;
  photoUrl: string;
  service: string;
  species: PetSpecies;
  startTime: string;
};
type VisitTapEvent = WechatMiniprogram.TouchEvent<
  object,
  object,
  { id?: string }
>;

const runtime = createModalPageRuntime<SearchRuntime>(() => ({
  shell: null,
  unsubscribeStore: null,
}));

const mapVisitRows = (
  visits: readonly SitterVisit[],
  query: string,
): VisitSearchRow[] =>
  filterVisitsByQuery(visits, query).map((visit) => ({
    area: visit.area,
    dateLabel: formatCnDate(visit.date),
    id: visit.id,
    isDone: visit.status === "done",
    owner: visit.owner,
    pet: visit.pet,
    photoUrl: visit.photoUrl,
    service: visit.service,
    species: visit.species,
    startTime: visit.start,
  }));

const syncVisitRows = (
  page: SearchPageInstance,
  query = page.data.query,
): void => {
  page.setData({
    visitRows: mapVisitRows(getScheduleSnapshot().visits, query),
  });
};

const bootSearch = (page: SearchPageInstance): void => {
  void runtime.get(page).shell?.runBoot("加载日程数据失败，请重试", () => {
    syncVisitRows(page);
  });
};

const initialSearchData: SearchPageData = {
  ...createModalPageData(),
  query: "",
  visitRows: [],
};

Page({
  data: initialSearchData,

  onClear() {
    tapFeedback();
    this.setData({
      query: "",
      visitRows: mapVisitRows(getScheduleSnapshot().visits, ""),
    });
  },

  onClose() {
    tapFeedback();
    navigateBackModal(1);
  },

  onInput(event: WechatMiniprogram.Input) {
    const query = event.detail.value;
    this.setData({
      query,
      visitRows: mapVisitRows(getScheduleSnapshot().visits, query),
    });
  },

  onLoad() {
    const pageRuntime = runtime.get(this);
    pageRuntime.shell?.unbind();
    pageRuntime.shell = bindModalShell(this);
    pageRuntime.unsubscribeStore?.();
    pageRuntime.unsubscribeStore = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncVisitRows(this);
      }
    });

    if (getScheduleSnapshot().loaded) {
      syncVisitRows(this, this.data.query);
    } else {
      bootSearch(this);
    }
  },

  onOpenVisit(event: VisitTapEvent) {
    const visitId = event.currentTarget.dataset.id;

    if (visitId) {
      tapFeedback();
      navigateToModalPage(
        `/pages/v2/visit-detail/index?id=${encodeURIComponent(visitId)}&nested=1`,
        { nested: true },
      );
    }
  },

  onReady() {
    runtime.peek(this)?.shell?.sync();
  },

  onRetry() {
    tapFeedback();
    bootSearch(this);
  },

  onShow() {
    const pageRuntime = runtime.peek(this);
    pageRuntime?.shell?.onShow();

    if (!this.data.loading && getScheduleSnapshot().loaded) {
      syncVisitRows(this);
    }

    const toastMessage = consumePendingModalToast();

    if (toastMessage) {
      pageRuntime?.shell?.showToast(toastMessage);
    }
  },

  onToastDismiss() {
    runtime.peek(this)?.shell?.dismissToast();
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (pageRuntime) {
      pageRuntime.shell?.unbind();
      pageRuntime.unsubscribeStore?.();
      runtime.delete(this);
    }
  },
});
