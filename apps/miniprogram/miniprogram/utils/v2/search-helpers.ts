import type {
  BillingFilter,
  BillingItem,
  PetSpecies,
  ScheduleTab,
  SitterClient,
  SitterClientPet,
  SitterOfflineInvoice,
  SitterTrip,
  SitterVisit,
} from "./types.js";

import {
  addDays,
  formatCnDate,
  formatMonthLabel,
  timeToMinutes,
} from "./calendar.js";
import {
  buildAllBillingItems,
  formatYuan,
  formatYuanLabel,
  sortVisitsChronologically,
} from "./schedule-helpers.js";

type BillingSearchRow = {
  countText: string;
  id: string;
  kind: "offline" | "trip" | "visit";
  kindLabel: string;
  owner: string;
  paid: boolean;
  periodParts: HighlightSegment[];
  pet: string;
  statusLabel: string;
  titleParts: HighlightSegment[];
  totalYuanText: string;
};

type BillingSearchSummary = {
  countSummaryText: string;
  filterChips: SearchFilterChip[];
  rows: BillingSearchRow[];
  unpaidSummaryText: string;
};

type ClientPetPill = {
  key: string;
  label: string;
  parts: HighlightSegment[];
  species: PetSpecies;
};

type ClientSearchFilter = "all" | "cat" | "dog" | "scheduled";

type ClientSearchRow = {
  addressParts: HighlightSegment[];
  defaultRateText: string;
  hasAddress: boolean;
  hasPhone: boolean;
  hasScheduled: boolean;
  id: string;
  nextVisitLabel: string;
  overflowCount: number;
  owner: string;
  ownerParts: HighlightSegment[];
  petPills: ClientPetPill[];
  phone: string;
  phoneParts: HighlightSegment[];
  photoUrl: string;
  primarySpecies: PetSpecies;
};

type ClientSearchSummary = {
  countSummaryText: string;
  filterChips: SearchFilterChip[];
  rows: ClientSearchRow[];
};

type EmptySearchState = {
  actionKind: "" | "clear" | "reset-filter";
  actionLabel: string;
  description: string;
  icon: "calendar" | "card" | "paw" | "search";
  secondaryKind: "" | "clear";
  secondaryLabel: string;
  title: string;
};

type HighlightSegment = {
  key: string;
  match: boolean;
  text: string;
};

type ScheduleSearchFilter = "all" | "done" | "meds" | "upcoming";

type ScheduleSearchRow = {
  area: string;
  dateLabel: string;
  id: string;
  isDone: boolean;
  note: string;
  noteParts: HighlightSegment[];
  owner: string;
  pet: string;
  petParts: HighlightSegment[];
  photoUrl: string;
  pillLabel: string;
  pillTone: "" | "amber" | "sage" | "warm";
  service: string;
  species: PetSpecies;
  startTime: string;
  subParts: HighlightSegment[];
};

type ScheduleSearchSummary = {
  countSummaryText: string;
  filterChips: SearchFilterChip[];
  rows: ScheduleSearchRow[];
};

type SearchFilterChip = {
  active: boolean;
  id: SearchFilterId;
  label: string;
};

type SearchFilterId = BillingFilter | ClientSearchFilter | ScheduleSearchFilter;

type SearchScope = ScheduleTab;

type SearchScopeMeta = {
  defaultSectionTitle: string;
  emptyAllDescription: string;
  emptyAllIcon: "calendar" | "card" | "paw";
  emptyAllTitle: string;
  footnote: string;
  loadErrorFallback: string;
  loadErrorTitle: string;
  matchSectionTitle: string;
  placeholder: string;
  scope: SearchScope;
  searchHint: string;
  title: string;
  zeroTitle: string;
};

const MAX_RECENT_SEARCHES = 5;
const RECENT_STORAGE_PREFIX = "v2_search_recents_";
const YEAR_PREFIX_PATTERN = /^(\d{4})-/;

const SCOPE_META_MAP: Record<SearchScope, SearchScopeMeta> = {
  billing: {
    defaultSectionTitle: "近期账单",
    emptyAllDescription: "排单或新建线下账单后将在此显示",
    emptyAllIcon: "card",
    emptyAllTitle: "暂无账单",
    footnote: "",
    loadErrorFallback: "加载账单数据失败，请重试",
    loadErrorTitle: "暂时无法加载账单",
    matchSectionTitle: "跨月匹配结果",
    placeholder: "搜索家长、宠物、项目、备注或月份",
    scope: "billing",
    searchHint: "可尝试搜索家长姓名、宠物昵称、服务项目或月份",
    title: "搜索账单",
    zeroTitle: "未找到匹配账单",
  },
  clients: {
    defaultSectionTitle: "全部客户",
    emptyAllDescription: "添加客户后可在此快速检索",
    emptyAllIcon: "paw",
    emptyAllTitle: "暂无客户",
    footnote: "支持按家长姓名、宠物昵称、品种、手机号或小区检索",
    loadErrorFallback: "加载客户数据失败，请重试",
    loadErrorTitle: "暂时无法加载客户",
    matchSectionTitle: "匹配结果",
    placeholder: "搜索家长、宠物、手机号或小区",
    scope: "clients",
    searchHint: "可尝试搜索家长姓名、手机号或小区",
    title: "搜索客户",
    zeroTitle: "未找到匹配客户",
  },
  today: {
    defaultSectionTitle: "近期日程",
    emptyAllDescription: "新增排单后可在此快速检索",
    emptyAllIcon: "calendar",
    emptyAllTitle: "暂无日程",
    footnote: "点按任意日程查看上门详情、喂养清单与打卡记录",
    loadErrorFallback: "加载日程数据失败，请重试",
    loadErrorTitle: "暂时无法加载日程",
    matchSectionTitle: "匹配结果",
    placeholder: "搜索宠物、家长、小区或备注",
    scope: "today",
    searchHint: "可尝试搜索宠物昵称、家长姓名、小区或备注",
    title: "搜索日程",
    zeroTitle: "未找到匹配日程",
  },
};

const SCHEDULE_FILTER_DEFINITIONS: ReadonlyArray<{
  id: ScheduleSearchFilter;
  label: string;
}> = [
  { id: "all", label: "全部" },
  { id: "upcoming", label: "待上门" },
  { id: "meds", label: "需喂药" },
  { id: "done", label: "已完成" },
];

const CLIENT_FILTER_DEFINITIONS: ReadonlyArray<{
  id: ClientSearchFilter;
  label: string;
}> = [
  { id: "all", label: "全部" },
  { id: "cat", label: "猫咪" },
  { id: "dog", label: "狗狗" },
  { id: "scheduled", label: "已排单" },
];

const FILTER_LABELS: Record<SearchFilterId, string> = {
  all: "全部",
  cat: "猫咪",
  dog: "狗狗",
  done: "已完成",
  meds: "需喂药",
  paid: "已收款",
  scheduled: "已排单",
  unpaid: "待收款",
  upcoming: "待上门",
};

const parseSearchScope = (raw?: null | string): SearchScope => {
  const normalized = (raw ?? "").trim().toLowerCase();

  if (normalized === "clients") {
    return "clients";
  }

  if (normalized === "billing") {
    return "billing";
  }

  return "today";
};

const normalizeScheduleFilter = (raw?: null | string): ScheduleSearchFilter => {
  if (raw === "upcoming" || raw === "meds" || raw === "done") {
    return raw;
  }

  return "all";
};

const normalizeClientFilter = (raw?: null | string): ClientSearchFilter => {
  if (raw === "cat" || raw === "dog" || raw === "scheduled") {
    return raw;
  }

  return "all";
};

const normalizeBillingFilter = (raw?: null | string): BillingFilter => {
  if (raw === "unpaid" || raw === "paid") {
    return raw;
  }

  return "all";
};

const normalizeSearchFilter = (
  scope: SearchScope,
  raw?: null | string,
): SearchFilterId => {
  if (scope === "clients") {
    return normalizeClientFilter(raw);
  }

  if (scope === "billing") {
    return normalizeBillingFilter(raw);
  }

  return normalizeScheduleFilter(raw);
};

const getSearchScopeMeta = (scope: SearchScope): SearchScopeMeta =>
  SCOPE_META_MAP[scope];

const getRecentStorageKey = (scope: SearchScope): string =>
  `${RECENT_STORAGE_PREFIX}${scope}`;

const tokenizeHighlight = (text: string, query: string): HighlightSegment[] => {
  if (!text) {
    return [];
  }

  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    return [{ key: "0", match: false, text }];
  }

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmedQuery.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const matchIndex = lowerText.indexOf(lowerQuery, cursor);

    if (matchIndex < 0) {
      segments.push({
        key: String(segments.length),
        match: false,
        text: text.slice(cursor),
      });
      break;
    }

    if (matchIndex > cursor) {
      segments.push({
        key: String(segments.length),
        match: false,
        text: text.slice(cursor, matchIndex),
      });
    }

    const matchEnd = matchIndex + trimmedQuery.length;
    segments.push({
      key: String(segments.length),
      match: true,
      text: text.slice(matchIndex, matchEnd),
    });
    cursor = matchEnd;
  }

  return segments;
};

const formatRelativeScheduleDate = (iso: string, todayIso: string): string => {
  if (iso === todayIso) {
    return "今天";
  }

  if (iso === addDays(todayIso, 1)) {
    return "明天";
  }

  if (iso === addDays(todayIso, -1)) {
    return "昨天";
  }

  return formatCnDate(iso);
};

const formatInvoicePeriod = (
  item: Pick<BillingItem, "dateSpan" | "primaryDate">,
): string => {
  const yearMatch = YEAR_PREFIX_PATTERN.exec(item.primaryDate.trim());
  const year = yearMatch?.[1] ?? "";
  const span = item.dateSpan.trim();

  if (!span) {
    return year ? `${year}年` : "";
  }

  if (!year || span.startsWith(`${year}年`)) {
    return span;
  }

  return `${year}年${span}`;
};

const buildTripOrderMap = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
): Map<string, string[]> => {
  const tripIds = new Set(trips.map((trip) => trip.id));
  const grouped = new Map<string, SitterVisit[]>();

  for (const visit of visits) {
    if (!visit.tripId || !tripIds.has(visit.tripId)) {
      continue;
    }

    const bucket = grouped.get(visit.tripId);

    if (bucket) {
      bucket.push(visit);
    } else {
      grouped.set(visit.tripId, [visit]);
    }
  }

  const ordered = new Map<string, string[]>();

  for (const [tripId, list] of grouped.entries()) {
    ordered.set(
      tripId,
      sortVisitsChronologically(list).map((visit) => visit.id),
    );
  }

  return ordered;
};

const compareScheduleSearchVisits = (
  left: SitterVisit,
  right: SitterVisit,
): number => {
  const leftDone = left.status === "done";
  const rightDone = right.status === "done";

  if (leftDone !== rightDone) {
    return leftDone ? 1 : -1;
  }

  const dateDiff = leftDone
    ? right.date.localeCompare(left.date)
    : left.date.localeCompare(right.date);

  if (dateDiff !== 0) {
    return dateDiff;
  }

  const timeDiff = leftDone
    ? timeToMinutes(right.start) - timeToMinutes(left.start)
    : timeToMinutes(left.start) - timeToMinutes(right.start);

  if (timeDiff !== 0) {
    return timeDiff;
  }

  return left.id.localeCompare(right.id);
};

const matchesScheduleQuery = (
  visit: SitterVisit,
  normalizedQuery: string,
  todayIso: string,
): boolean => {
  if (!normalizedQuery) {
    return true;
  }

  const statusKeywords =
    visit.status === "done"
      ? "已完成"
      : visit.status === "live"
        ? "进行中 服务中 待上门"
        : "待上门";
  const tagKeywords = visit.tags.includes("meds") ? "需喂药 喂药" : "";
  const haystack = [
    visit.pet,
    visit.owner,
    visit.area,
    visit.address,
    visit.service,
    visit.note,
    visit.date,
    formatCnDate(visit.date),
    formatRelativeScheduleDate(visit.date, todayIso),
    visit.start,
    statusKeywords,
    tagKeywords,
    ...visit.tags,
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(normalizedQuery);
};

const buildScheduleSearchResult = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
  query: string,
  rawFilter: SearchFilterId,
  todayIso: string,
): ScheduleSearchSummary => {
  const filter = normalizeScheduleFilter(rawFilter);
  const normalizedQuery = query.trim().toLowerCase();
  const tripOrderMap = buildTripOrderMap(visits, trips);

  const matched = visits
    .filter((visit) => {
      if (!matchesScheduleQuery(visit, normalizedQuery, todayIso)) {
        return false;
      }

      if (filter === "upcoming") {
        return visit.status !== "done";
      }

      if (filter === "meds") {
        return visit.tags.includes("meds");
      }

      if (filter === "done") {
        return visit.status === "done";
      }

      return true;
    })
    .sort(compareScheduleSearchVisits);

  const rows: ScheduleSearchRow[] = matched.map((visit) => {
    const isDone = visit.status === "done";
    const tripOrder = visit.tripId
      ? (tripOrderMap.get(visit.tripId) ?? [])
      : [];
    const tripIndex =
      tripOrder.length > 0 ? tripOrder.indexOf(visit.id) + 1 : 0;
    const tripTotal = tripOrder.length;

    let pillLabel = "";
    let pillTone: "" | "amber" | "sage" | "warm" = "";

    if (isDone) {
      pillLabel = "已完成";
      pillTone = "sage";
    } else if (visit.status === "live") {
      pillLabel = "进行中";
      pillTone = "warm";
    } else if (visit.tags.includes("meds")) {
      pillLabel = "需喂药";
      pillTone = "amber";
    } else if (tripIndex > 0 && tripTotal > 1) {
      pillLabel = `行程 ${String(tripIndex)}/${String(tripTotal)}`;
      pillTone = "warm";
    }

    const subText = `${visit.service} · ${visit.owner}${visit.area ? ` · ${visit.area}` : ""}`;
    const trimmedNote = visit.note.trim();
    const showNote =
      trimmedNote.length > 0 &&
      (visit.tags.includes("meds") ||
        (normalizedQuery.length > 0 &&
          trimmedNote.toLowerCase().includes(normalizedQuery)));

    return {
      area: visit.area,
      dateLabel: formatRelativeScheduleDate(visit.date, todayIso),
      id: visit.id,
      isDone,
      note: showNote ? trimmedNote : "",
      noteParts: showNote ? tokenizeHighlight(trimmedNote, query) : [],
      owner: visit.owner,
      pet: visit.pet,
      petParts: tokenizeHighlight(visit.pet, query),
      photoUrl: visit.photoUrl,
      pillLabel,
      pillTone,
      service: visit.service,
      species: visit.species,
      startTime: visit.start,
      subParts: tokenizeHighlight(subText, query),
    };
  });

  return {
    countSummaryText: `${String(rows.length)} 条`,
    filterChips: SCHEDULE_FILTER_DEFINITIONS.map((item) => ({
      active: item.id === filter,
      id: item.id,
      label: item.label,
    })),
    rows,
  };
};

const buildClientPetPills = (
  pets: readonly SitterClientPet[],
  query: string,
): { overflowCount: number; pills: ClientPetPill[] } => {
  if (pets.length === 0) {
    return { overflowCount: 0, pills: [] };
  }

  if (pets.length === 1) {
    const onlyPet = pets[0];

    if (!onlyPet) {
      return { overflowCount: 0, pills: [] };
    }

    const trimmedBreed = onlyPet.breed.trim();
    const label = trimmedBreed
      ? `${onlyPet.name} · ${trimmedBreed}`
      : onlyPet.name;

    return {
      overflowCount: 0,
      pills: [
        {
          key: onlyPet.id || "0",
          label,
          parts: tokenizeHighlight(label, query),
          species: onlyPet.species,
        },
      ],
    };
  }

  return {
    overflowCount: Math.max(0, pets.length - 2),
    pills: pets.slice(0, 2).map((pet, idx) => ({
      key: pet.id || String(idx),
      label: pet.name,
      parts: tokenizeHighlight(pet.name, query),
      species: pet.species,
    })),
  };
};

const buildClientSearchResult = (
  clients: readonly SitterClient[],
  visits: readonly SitterVisit[],
  query: string,
  rawFilter: SearchFilterId,
  todayIso: string,
): ClientSearchSummary => {
  const filter = normalizeClientFilter(rawFilter);
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedDigits = normalizedQuery.replace(/\D/g, "");
  const upcomingByClient = new Map<string, SitterVisit>();

  for (const visit of sortVisitsChronologically(visits)) {
    if (visit.status !== "done" && !upcomingByClient.has(visit.clientId)) {
      upcomingByClient.set(visit.clientId, visit);
    }
  }

  const enriched = clients
    .map((client, index) => {
      const nextVisit = upcomingByClient.get(client.id) ?? null;
      const hasScheduled = nextVisit !== null;
      const nextVisitLabel = nextVisit
        ? nextVisit.date === todayIso
          ? `今天 ${nextVisit.start}`
          : nextVisit.date === addDays(todayIso, 1)
            ? `明天 ${nextVisit.start}`
            : formatCnDate(nextVisit.date)
        : "未排单";

      return { client, hasScheduled, index, nextVisit, nextVisitLabel };
    })
    .filter(({ client, hasScheduled }) => {
      if (filter === "cat" && !client.pets.some((p) => p.species === "cat")) {
        return false;
      }

      if (filter === "dog" && !client.pets.some((p) => p.species === "dog")) {
        return false;
      }

      if (filter === "scheduled" && !hasScheduled) {
        return false;
      }

      if (!normalizedQuery) {
        return true;
      }

      const speciesWords = client.pets
        .map((pet) => (pet.species === "dog" ? "狗狗 狗" : "猫咪 猫"))
        .join(" ");
      const haystack = [
        client.owner,
        client.phone,
        client.compound,
        client.unit,
        client.vet,
        client.lastService,
        speciesWords,
        ...client.pets.map((pet) => `${pet.name} ${pet.breed}`),
      ]
        .join(" ")
        .toLowerCase();

      if (haystack.includes(normalizedQuery)) {
        return true;
      }

      if (normalizedDigits.length >= 3) {
        const phoneDigits = client.phone.replace(/\D/g, "");

        if (phoneDigits.includes(normalizedDigits)) {
          return true;
        }
      }

      return false;
    })
    .sort((left, right) => {
      if (left.hasScheduled !== right.hasScheduled) {
        return left.hasScheduled ? -1 : 1;
      }

      if (left.nextVisit && right.nextVisit) {
        const dateDiff = left.nextVisit.date.localeCompare(
          right.nextVisit.date,
        );

        if (dateDiff !== 0) {
          return dateDiff;
        }

        const timeDiff =
          timeToMinutes(left.nextVisit.start) -
          timeToMinutes(right.nextVisit.start);

        if (timeDiff !== 0) {
          return timeDiff;
        }
      }

      return left.index - right.index;
    });

  const rows: ClientSearchRow[] = enriched.map(
    ({ client, hasScheduled, nextVisitLabel }) => {
      const firstPet = client.pets[0];
      const { overflowCount, pills } = buildClientPetPills(client.pets, query);
      const addressText = [client.compound.trim(), client.unit.trim()]
        .filter(Boolean)
        .join(" ");
      const phoneText = client.phone.trim();

      return {
        addressParts: addressText ? tokenizeHighlight(addressText, query) : [],
        defaultRateText: `${formatYuanLabel(client.defaultRateFen)}/次`,
        hasAddress: addressText.length > 0,
        hasPhone: phoneText.length > 0,
        hasScheduled,
        id: client.id,
        nextVisitLabel,
        overflowCount,
        owner: client.owner,
        ownerParts: tokenizeHighlight(client.owner, query),
        petPills: pills,
        phone: phoneText,
        phoneParts: phoneText ? tokenizeHighlight(phoneText, query) : [],
        photoUrl: client.photoUrl,
        primarySpecies: firstPet ? firstPet.species : "cat",
      };
    },
  );

  return {
    countSummaryText: `${String(rows.length)} 位客户`,
    filterChips: CLIENT_FILTER_DEFINITIONS.map((item) => ({
      active: item.id === filter,
      id: item.id,
      label: item.label,
    })),
    rows,
  };
};

const buildBillingSearchResult = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
  query: string,
  rawFilter: SearchFilterId,
  offlineInvoices: readonly SitterOfflineInvoice[] = [],
): BillingSearchSummary => {
  const filter = normalizeBillingFilter(rawFilter);
  const normalizedQuery = query.trim().toLowerCase();
  const visitMap = new Map<string, SitterVisit>();
  const offlineInvoiceMap = new Map<string, SitterOfflineInvoice>();

  for (const visit of visits) {
    visitMap.set(visit.id, visit);
  }

  for (const invoice of offlineInvoices) {
    offlineInvoiceMap.set(invoice.id, invoice);
  }

  const allItems = buildAllBillingItems(visits, trips, offlineInvoices);
  const queryMatched = allItems.filter((item) => {
    if (!normalizedQuery) {
      return true;
    }

    const joinedAreas = item.visitIds
      .map((visitId) => {
        const visit = visitMap.get(visitId);

        return visit ? `${visit.area} ${visit.address}` : "";
      })
      .join(" ");
    const offlineInvoice =
      item.kind === "offline" ? offlineInvoiceMap.get(item.id) : undefined;
    const offlineExtras = offlineInvoice
      ? `${offlineInvoice.note} ${offlineInvoice.items.map((line) => line.name).join(" ")}`
      : "";
    const periodText = formatInvoicePeriod(item);
    const statusKeywords = item.paid ? "已收款 已付" : "待收款 未收款 未付";
    const kindKeywords =
      item.kind === "offline"
        ? "线下 线下账单 手动账单"
        : item.kind === "trip"
          ? "行程 行程账单"
          : "单次 单次账单 单次上门";
    const haystack = [
      item.owner,
      item.pet,
      item.service,
      item.dateSpan,
      periodText,
      item.monthKey,
      formatMonthLabel(item.monthKey),
      item.totalYuanText,
      `¥${item.totalYuanText}`,
      statusKeywords,
      kindKeywords,
      item.invoiceShareCode,
      joinedAreas,
      offlineExtras,
    ]
      .join(" ")
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });

  const allCount = queryMatched.length;
  const unpaidItems = queryMatched.filter((item) => !item.paid);
  const paidItems = queryMatched.filter((item) => item.paid);

  const visibleItems =
    filter === "unpaid"
      ? unpaidItems
      : filter === "paid"
        ? paidItems
        : queryMatched;

  const unpaidVisibleFen = visibleItems
    .filter((item) => !item.paid)
    .reduce((sum, item) => sum + item.totalFen, 0);

  const rows: BillingSearchRow[] = visibleItems.map((item) => {
    const titleText = `${item.owner} · ${item.pet}`;
    const periodText = `${formatInvoicePeriod(item)} · ${item.service}`;
    const countText =
      item.kind === "offline"
        ? `线下账单 · 共 ${String(item.totalCount)} 项`
        : item.kind === "trip"
          ? `共 ${String(item.totalCount)} 次（已完成 ${String(item.doneCount)} 次）`
          : `单次上门${item.doneCount === 1 ? "（已完成）" : ""}`;

    return {
      countText,
      id: item.id,
      kind: item.kind,
      kindLabel:
        item.kind === "offline"
          ? "线下账单"
          : item.kind === "trip"
            ? "行程账单"
            : "单次账单",
      owner: item.owner,
      paid: item.paid,
      periodParts: tokenizeHighlight(periodText, query),
      pet: item.pet,
      statusLabel: item.paid ? "已收款" : "待收款",
      titleParts: tokenizeHighlight(titleText, query),
      totalYuanText: item.totalYuanText,
    };
  });

  return {
    countSummaryText: `${String(rows.length)} 笔`,
    filterChips: [
      {
        active: filter === "all",
        id: "all",
        label: `全部 ${String(allCount)}`,
      },
      {
        active: filter === "unpaid",
        id: "unpaid",
        label: `待收款 ${String(unpaidItems.length)}`,
      },
      {
        active: filter === "paid",
        id: "paid",
        label: `已收款 ${String(paidItems.length)}`,
      },
    ],
    rows,
    unpaidSummaryText:
      unpaidVisibleFen > 0 ? `待收 ¥${formatYuan(unpaidVisibleFen)}` : "",
  };
};

const buildEmptySearchState = (params: {
  filter: SearchFilterId;
  query: string;
  scope: SearchScope;
  totalSourceCount: number;
}): EmptySearchState => {
  const meta = getSearchScopeMeta(params.scope);
  const trimmedQuery = params.query.trim();
  const normalizedFilter = normalizeSearchFilter(params.scope, params.filter);
  const filterLabel = FILTER_LABELS[normalizedFilter];

  if (
    params.totalSourceCount === 0 &&
    !trimmedQuery &&
    normalizedFilter === "all"
  ) {
    return {
      actionKind: "",
      actionLabel: "",
      description: meta.emptyAllDescription,
      icon: meta.emptyAllIcon,
      secondaryKind: "",
      secondaryLabel: "",
      title: meta.emptyAllTitle,
    };
  }

  if (trimmedQuery && normalizedFilter !== "all") {
    return {
      actionKind: "reset-filter",
      actionLabel: "在「全部」中查看",
      description: `在「${filterLabel}」分类中未找到「${trimmedQuery}」，${meta.searchHint}`,
      icon: "search",
      secondaryKind: "clear",
      secondaryLabel: "清空搜索",
      title: meta.zeroTitle,
    };
  }

  if (trimmedQuery) {
    return {
      actionKind: "clear",
      actionLabel: "清空搜索",
      description: `未找到包含「${trimmedQuery}」的记录，${meta.searchHint}`,
      icon: "search",
      secondaryKind: "",
      secondaryLabel: "",
      title: meta.zeroTitle,
    };
  }

  return {
    actionKind: "reset-filter",
    actionLabel: "在「全部」中查看",
    description: `当前没有符合「${filterLabel}」条件的记录`,
    icon: "search",
    secondaryKind: "",
    secondaryLabel: "",
    title: `暂无「${filterLabel}」记录`,
  };
};

const sanitizeRecentList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const entry of raw) {
    if (typeof entry !== "string") {
      continue;
    }

    const trimmed = entry.trim();

    if (!trimmed) {
      continue;
    }

    const key = trimmed.toLowerCase();

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    cleaned.push(trimmed);

    if (cleaned.length >= MAX_RECENT_SEARCHES) {
      break;
    }
  }

  return cleaned;
};

const readRecentSearches = (scope: SearchScope): string[] => {
  if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") {
    return [];
  }

  try {
    const stored: unknown = wx.getStorageSync(getRecentStorageKey(scope));

    return sanitizeRecentList(stored);
  } catch {
    return [];
  }
};

const saveRecentSearch = (scope: SearchScope, rawQuery: string): string[] => {
  const trimmed = rawQuery.trim();
  const existing = readRecentSearches(scope);

  if (!trimmed) {
    return existing;
  }

  const lower = trimmed.toLowerCase();
  const next = [
    trimmed,
    ...existing.filter((item) => item.toLowerCase() !== lower),
  ].slice(0, MAX_RECENT_SEARCHES);

  if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
    try {
      wx.setStorageSync(getRecentStorageKey(scope), next);
    } catch {
      return next;
    }
  }

  return next;
};

const clearRecentSearches = (scope: SearchScope): string[] => {
  if (typeof wx !== "undefined") {
    try {
      if (typeof wx.removeStorageSync === "function") {
        wx.removeStorageSync(getRecentStorageKey(scope));
      } else if (typeof wx.setStorageSync === "function") {
        wx.setStorageSync(getRecentStorageKey(scope), []);
      }
    } catch {
      return [];
    }
  }

  return [];
};

export type {
  BillingSearchRow,
  ClientPetPill,
  ClientSearchRow,
  EmptySearchState,
  HighlightSegment,
  ScheduleSearchRow,
  SearchFilterChip,
  SearchFilterId,
  SearchScope,
  SearchScopeMeta,
};

export {
  buildBillingSearchResult,
  buildClientPetPills,
  buildClientSearchResult,
  buildEmptySearchState,
  buildScheduleSearchResult,
  clearRecentSearches,
  formatInvoicePeriod,
  formatRelativeScheduleDate,
  getSearchScopeMeta,
  normalizeSearchFilter,
  parseSearchScope,
  readRecentSearches,
  saveRecentSearch,
  tokenizeHighlight,
};
