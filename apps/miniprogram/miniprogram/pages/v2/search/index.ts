import type {
  BillingSearchRow,
  ClientSearchRow,
  EmptySearchState,
  ScheduleSearchRow,
  SearchFilterChip,
  SearchFilterId,
  SearchScope,
  SearchScopeMeta,
} from "../../../utils/v2/search-helpers.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  updateOfflineInvoice,
  updateScheduleVisit,
  updateTripPaid,
} from "../../../utils/v2/api.js";
import { getTodayIso } from "../../../utils/v2/calendar.js";
import {
  bindModalShell,
  consumePendingModalToast,
  createModalPageData,
  createModalPageRuntime,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
  subscribeScheduleStore,
  syncScheduleSnapshot,
  upsertById,
} from "../../../utils/v2/modal-route.js";
import {
  buildBillingSearchResult,
  buildClientSearchResult,
  buildEmptySearchState,
  buildScheduleSearchResult,
  clearRecentSearches,
  getSearchScopeMeta,
  normalizeSearchFilter,
  parseSearchScope,
  readRecentSearches,
  saveRecentSearch,
} from "../../../utils/v2/search-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type BillingTapEvent = WechatMiniprogram.TouchEvent<
  object,
  object,
  { id?: string; kind?: string }
>;
type CompositionEvent = WechatMiniprogram.CustomEvent<{ value?: string }>;
type FilterTapEvent = WechatMiniprogram.TouchEvent<
  object,
  object,
  { filter?: string }
>;
type IdTapEvent = WechatMiniprogram.TouchEvent<object, object, { id?: string }>;
type KeyboardHeightEvent = WechatMiniprogram.CustomEvent<{ height?: number }>;
type RecentTapEvent = WechatMiniprogram.TouchEvent<
  object,
  object,
  { query?: string }
>;

type SearchPageData = ReturnType<typeof createModalPageData> & {
  activeFilter: SearchFilterId;
  billingRows: BillingSearchRow[];
  busyBillingId: string;
  clientRows: ClientSearchRow[];
  countSummaryText: string;
  emptyState: EmptySearchState;
  filterChips: SearchFilterChip[];
  focusInput: boolean;
  hasResults: boolean;
  inputFocused: boolean;
  keyboardInset: number;
  query: string;
  recentQueries: string[];
  scope: SearchScope;
  scopeMeta: SearchScopeMeta;
  sectionTitle: string;
  showRecents: boolean;
  unpaidSummaryText: string;
  visitRows: ScheduleSearchRow[];
};

type SearchPageInstance = {
  data: SearchPageData;
  setData: (patch: Partial<SearchPageData>) => void;
};

type SearchRuntime = {
  composing: boolean;
  focusTimer: null | ReturnType<typeof setTimeout>;
  lastKeyboardHeight: number;
  shell: null | ReturnType<typeof bindModalShell>;
  unsubscribeStore: (() => void) | null;
};

const FOCUS_DEFER_MS = 180;

const runtime = createModalPageRuntime<SearchRuntime>(() => ({
  composing: false,
  focusTimer: null,
  lastKeyboardHeight: 0,
  shell: null,
  unsubscribeStore: null,
}));

const clearFocusTimer = (pageRuntime: SearchRuntime): void => {
  if (pageRuntime.focusTimer !== null) {
    clearTimeout(pageRuntime.focusTimer);
    pageRuntime.focusTimer = null;
  }
};

const computeDerivedPatch = (
  scope: SearchScope,
  query: string,
  rawFilter: SearchFilterId,
  recentQueries: readonly string[],
  loading: boolean,
  loadError: string,
): Partial<SearchPageData> => {
  const snapshot = getScheduleSnapshot();
  const activeFilter = normalizeSearchFilter(scope, rawFilter);
  const scopeMeta = getSearchScopeMeta(scope);
  const trimmedQuery = query.trim();
  const todayIso = getTodayIso();
  const isFiltered = trimmedQuery.length > 0 || activeFilter !== "all";
  const sectionTitle = isFiltered
    ? scopeMeta.matchSectionTitle
    : scopeMeta.defaultSectionTitle;
  const showRecents =
    !trimmedQuery && recentQueries.length > 0 && !loading && !loadError;

  if (scope === "clients") {
    const summary = buildClientSearchResult(
      snapshot.clients,
      snapshot.visits,
      query,
      activeFilter,
      todayIso,
    );

    return {
      activeFilter,
      billingRows: [],
      clientRows: summary.rows,
      countSummaryText: summary.countSummaryText,
      emptyState: buildEmptySearchState({
        filter: activeFilter,
        query,
        scope,
        totalSourceCount: snapshot.clients.length,
      }),
      filterChips: summary.filterChips,
      hasResults: summary.rows.length > 0,
      query,
      recentQueries: recentQueries.slice(),
      scope,
      scopeMeta,
      sectionTitle,
      showRecents,
      unpaidSummaryText: "",
      visitRows: [],
    };
  }

  if (scope === "billing") {
    const summary = buildBillingSearchResult(
      snapshot.visits,
      snapshot.trips,
      query,
      activeFilter,
      snapshot.offlineInvoices,
    );
    const totalSourceCount =
      snapshot.visits.length +
      snapshot.trips.length +
      snapshot.offlineInvoices.length;

    return {
      activeFilter,
      billingRows: summary.rows,
      clientRows: [],
      countSummaryText: summary.countSummaryText,
      emptyState: buildEmptySearchState({
        filter: activeFilter,
        query,
        scope,
        totalSourceCount,
      }),
      filterChips: summary.filterChips,
      hasResults: summary.rows.length > 0,
      query,
      recentQueries: recentQueries.slice(),
      scope,
      scopeMeta,
      sectionTitle,
      showRecents,
      unpaidSummaryText: summary.unpaidSummaryText,
      visitRows: [],
    };
  }

  const summary = buildScheduleSearchResult(
    snapshot.visits,
    snapshot.trips,
    query,
    activeFilter,
    todayIso,
  );

  return {
    activeFilter,
    billingRows: [],
    clientRows: [],
    countSummaryText: summary.countSummaryText,
    emptyState: buildEmptySearchState({
      filter: activeFilter,
      query,
      scope,
      totalSourceCount: snapshot.visits.length,
    }),
    filterChips: summary.filterChips,
    hasResults: summary.rows.length > 0,
    query,
    recentQueries: recentQueries.slice(),
    scope,
    scopeMeta,
    sectionTitle,
    showRecents,
    unpaidSummaryText: "",
    visitRows: summary.rows,
  };
};

const syncSearchResults = (
  page: SearchPageInstance,
  overrides?: {
    activeFilter?: SearchFilterId;
    query?: string;
    recentQueries?: readonly string[];
    scope?: SearchScope;
  },
): void => {
  const scope = overrides?.scope ?? page.data.scope;
  const query = overrides?.query ?? page.data.query;
  const activeFilter = overrides?.activeFilter ?? page.data.activeFilter;
  const recentQueries = overrides?.recentQueries ?? page.data.recentQueries;

  page.setData(
    computeDerivedPatch(
      scope,
      query,
      activeFilter,
      recentQueries,
      page.data.loading,
      page.data.loadError,
    ),
  );
};

const commitCurrentQueryToRecents = (page: SearchPageInstance): string[] => {
  const trimmed = page.data.query.trim();

  if (!trimmed) {
    return page.data.recentQueries;
  }

  const updated = saveRecentSearch(page.data.scope, trimmed);
  page.setData({ recentQueries: updated });

  return updated;
};

const bootSearch = (page: SearchPageInstance): void => {
  const fallbackError = getSearchScopeMeta(page.data.scope).loadErrorFallback;

  void runtime.get(page).shell?.runBoot(fallbackError, () => {
    syncSearchResults(page);
  });
};

const defaultScope: SearchScope = "today";
const defaultScopeMeta = getSearchScopeMeta(defaultScope);

const initialSearchData: SearchPageData = {
  ...createModalPageData(),
  activeFilter: "all",
  billingRows: [],
  busyBillingId: "",
  clientRows: [],
  countSummaryText: "0 条",
  emptyState: buildEmptySearchState({
    filter: "all",
    query: "",
    scope: defaultScope,
    totalSourceCount: 0,
  }),
  filterChips: buildScheduleSearchResult([], [], "", "all", getTodayIso())
    .filterChips,
  focusInput: false,
  hasResults: false,
  inputFocused: false,
  keyboardInset: 0,
  query: "",
  recentQueries: [],
  scope: defaultScope,
  scopeMeta: defaultScopeMeta,
  sectionTitle: defaultScopeMeta.defaultSectionTitle,
  showRecents: false,
  unpaidSummaryText: "",
  visitRows: [],
};

Page({
  data: initialSearchData,

  onClear() {
    tapFeedback();
    runtime.get(this).composing = false;
    syncSearchResults(this, { query: "" });
  },

  onClearRecents() {
    tapFeedback();
    const cleared = clearRecentSearches(this.data.scope);
    this.setData({
      recentQueries: cleared,
      showRecents: false,
    });
  },

  onClose() {
    tapFeedback();
    clearFocusTimer(runtime.get(this));
    navigateBackModal(1);
  },

  onCompositionEnd(event: CompositionEvent) {
    runtime.get(this).composing = false;
    const nextQuery =
      typeof event.detail.value === "string"
        ? event.detail.value
        : this.data.query;
    syncSearchResults(this, { query: nextQuery });
  },

  onCompositionStart() {
    runtime.get(this).composing = true;
  },

  onConfirm(event: WechatMiniprogram.InputConfirm) {
    runtime.get(this).composing = false;
    const nextQuery =
      typeof event.detail.value === "string"
        ? event.detail.value
        : this.data.query;
    const recentQueries = nextQuery.trim()
      ? saveRecentSearch(this.data.scope, nextQuery)
      : this.data.recentQueries;
    syncSearchResults(this, { query: nextQuery, recentQueries });
  },

  onEmptyAction() {
    const kind = this.data.emptyState.actionKind;

    if (!kind) {
      return;
    }

    tapFeedback();
    runtime.get(this).composing = false;

    if (kind === "reset-filter") {
      syncSearchResults(this, { activeFilter: "all" });
    } else {
      syncSearchResults(this, { activeFilter: "all", query: "" });
    }
  },

  onEmptySecondary() {
    if (!this.data.emptyState.secondaryKind) {
      return;
    }

    tapFeedback();
    runtime.get(this).composing = false;
    syncSearchResults(this, { activeFilter: "all", query: "" });
  },

  onInput(event: WechatMiniprogram.Input) {
    const query = event.detail.value;

    if (runtime.get(this).composing) {
      this.setData({ query, showRecents: false });
      return;
    }

    syncSearchResults(this, { query });
  },

  onInputBlur() {
    clearFocusTimer(runtime.get(this));
    this.setData({ focusInput: false, inputFocused: false });
  },

  onInputFocus() {
    this.setData({ inputFocused: true });
  },

  onKeyboardHeightChange(event: KeyboardHeightEvent) {
    const rawHeight =
      typeof event.detail.height === "number" &&
      Number.isFinite(event.detail.height)
        ? Math.max(0, Math.round(event.detail.height))
        : 0;
    const pageRuntime = runtime.get(this);

    if (rawHeight === pageRuntime.lastKeyboardHeight) {
      return;
    }

    pageRuntime.lastKeyboardHeight = rawHeight;
    this.setData({ keyboardInset: rawHeight });
  },

  onLoad(options?: Record<string, string | undefined>) {
    const pageRuntime = runtime.get(this);
    clearFocusTimer(pageRuntime);
    pageRuntime.composing = false;
    pageRuntime.lastKeyboardHeight = 0;
    pageRuntime.shell?.unbind();
    pageRuntime.shell = bindModalShell(this);
    pageRuntime.unsubscribeStore?.();
    pageRuntime.unsubscribeStore = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncSearchResults(this);
      }
    });

    const scope = parseSearchScope(safeDecodeParam(options?.scope));
    const scopeMeta = getSearchScopeMeta(scope);
    const recentQueries = readRecentSearches(scope);

    this.setData({
      activeFilter: "all",
      busyBillingId: "",
      focusInput: false,
      inputFocused: false,
      keyboardInset: 0,
      query: "",
      recentQueries,
      scope,
      scopeMeta,
    });

    if (getScheduleSnapshot().loaded) {
      syncSearchResults(this, {
        activeFilter: "all",
        query: "",
        recentQueries,
        scope,
      });
    } else {
      bootSearch(this);
    }
  },

  onOpenClient(event: IdTapEvent) {
    const clientId = event.currentTarget.dataset.id;

    if (clientId) {
      tapFeedback();
      commitCurrentQueryToRecents(this);
      navigateToModalPage(
        `/pages/v2/client-profile/index?id=${encodeURIComponent(clientId)}`,
        { nested: true },
      );
    }
  },

  onOpenInvoiceShare(event: BillingTapEvent) {
    const billingId = event.currentTarget.dataset.id;
    const billKind = event.currentTarget.dataset.kind;

    if (billingId) {
      tapFeedback();
      commitCurrentQueryToRecents(this);
      const kindParam = billKind
        ? `&billKind=${encodeURIComponent(billKind)}`
        : "";
      navigateToModalPage(
        `/pages/v2/share/index?kind=invoice&id=${encodeURIComponent(billingId)}${kindParam}`,
        { nested: true },
      );
    }
  },

  onOpenOfflineInvoice(event: IdTapEvent) {
    const invoiceId = event.currentTarget.dataset.id;

    if (invoiceId) {
      tapFeedback();
      commitCurrentQueryToRecents(this);
      navigateToModalPage(
        `/pages/v2/offline-invoice/index?id=${encodeURIComponent(invoiceId)}&nested=1`,
        { nested: true },
      );
    }
  },

  onOpenVisit(event: IdTapEvent) {
    const visitId = event.currentTarget.dataset.id;

    if (visitId) {
      tapFeedback();
      commitCurrentQueryToRecents(this);
      navigateToModalPage(
        `/pages/v2/visit-detail/index?id=${encodeURIComponent(visitId)}&nested=1`,
        { nested: true },
      );
    }
  },

  onReady() {
    const pageRuntime = runtime.peek(this);
    pageRuntime?.shell?.sync();

    if (pageRuntime) {
      clearFocusTimer(pageRuntime);
      pageRuntime.focusTimer = setTimeout(() => {
        pageRuntime.focusTimer = null;
        this.setData({ focusInput: true });
      }, FOCUS_DEFER_MS);
    }
  },

  onRetry() {
    tapFeedback();
    bootSearch(this);
  },

  onSelectFilter(event: FilterTapEvent) {
    const nextFilter = normalizeSearchFilter(
      this.data.scope,
      event.currentTarget.dataset.filter,
    );

    if (nextFilter === this.data.activeFilter) {
      return;
    }

    tapFeedback();
    syncSearchResults(this, { activeFilter: nextFilter });
  },

  onSelectRecent(event: RecentTapEvent) {
    const nextQuery = (event.currentTarget.dataset.query ?? "").trim();

    if (!nextQuery) {
      return;
    }

    tapFeedback();
    runtime.get(this).composing = false;
    const recentQueries = saveRecentSearch(this.data.scope, nextQuery);
    syncSearchResults(this, { query: nextQuery, recentQueries });
  },

  onShow() {
    const pageRuntime = runtime.peek(this);
    pageRuntime?.shell?.onShow();

    if (!this.data.loading && getScheduleSnapshot().loaded) {
      syncSearchResults(this);
    }

    const toastMessage = consumePendingModalToast();

    if (toastMessage) {
      pageRuntime?.shell?.showToast(toastMessage);
    }
  },

  onToastDismiss() {
    runtime.peek(this)?.shell?.dismissToast();
  },

  async onTogglePaid(event: BillingTapEvent) {
    const billingId = event.currentTarget.dataset.id ?? "";
    const billingKind = event.currentTarget.dataset.kind ?? "";
    const item = this.data.billingRows.find(
      (entry) => entry.id === billingId && entry.kind === billingKind,
    );

    if (!item || this.data.busyBillingId) {
      return;
    }

    tapFeedback();
    commitCurrentQueryToRecents(this);
    const nextPaid = !item.paid;
    this.setData({ busyBillingId: billingId });

    try {
      const snapshot = getScheduleSnapshot();

      if (item.kind === "offline") {
        const updated = await updateOfflineInvoice(item.id, { paid: nextPaid });
        syncScheduleSnapshot({
          loaded: true,
          offlineInvoices: upsertById(snapshot.offlineInvoices, updated, true),
        });
      } else if (item.kind === "trip") {
        const result = await updateTripPaid(item.id, nextPaid);
        const updatedVisitIds = new Set(result.visitIds);
        syncScheduleSnapshot({
          loaded: true,
          trips: upsertById(snapshot.trips, result.trip, true),
          visits: snapshot.visits.map((visit) =>
            updatedVisitIds.has(visit.id)
              ? { ...visit, paid: nextPaid }
              : visit,
          ),
        });
      } else {
        const result = await updateScheduleVisit(item.id, { paid: nextPaid });
        syncScheduleSnapshot({
          loaded: true,
          trips: upsertById(snapshot.trips, result.trip, true),
          visits: upsertById(snapshot.visits, result.visit),
        });
      }

      runtime
        .peek(this)
        ?.shell?.showToast(
          nextPaid
            ? `已标记 ${item.owner} 已收款 ¥${item.totalYuanText}`
            : `已标记 ${item.owner} 为待收款`,
        );
    } catch (error) {
      runtime
        .peek(this)
        ?.shell?.showToast(getErrorMessage(error, "更新收款状态失败"));
    } finally {
      this.setData({ busyBillingId: "" });
    }
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (pageRuntime) {
      clearFocusTimer(pageRuntime);
      pageRuntime.shell?.unbind();
      pageRuntime.unsubscribeStore?.();
      runtime.delete(this);
    }
  },
});
