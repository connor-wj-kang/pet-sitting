import type {
  BatchVisitSlotInput,
  BillingFilter,
  BillingItem,
  ClientListItem,
  DayStats,
  DayTimelineSummary,
  MonthlyBillingSummary,
  PetSpecies,
  SitterClient,
  SitterOfflineInvoice,
  SitterOfflineInvoiceItemInput,
  SitterTrip,
  SitterVisit,
  TimelineItem,
  ValidationResult,
} from "./types.js";

import {
  formatCnDate,
  formatDateSpan,
  formatMinutesLabel,
  formatMonthLabel,
  getMonthKey,
  timeToMinutes,
} from "./calendar.js";

const PHONE_NUMERIC_ONLY_PATTERN = /^[\d+\-\s()]+$/;
const DATE_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MAX_OFFLINE_INVOICE_ITEMS = 20;
const MAX_OFFLINE_INVOICE_ITEM_NAME_CHARS = 32;
const MAX_OFFLINE_INVOICE_ITEM_QUANTITY = 99;
const MAX_OFFLINE_INVOICE_ITEM_RATE_FEN = 2_000_000;
const MAX_OFFLINE_INVOICE_TOTAL_FEN = 20_000_000;
const MAX_OFFLINE_INVOICE_NOTE_CHARS = 500;

const summarizeOfflineInvoiceService = (
  items: ReadonlyArray<{ name: string }>,
): string => {
  const names = items.map((item) => item.name.trim()).filter(Boolean);
  const first = names[0] ?? "";

  if (!first) {
    return "";
  }

  return names.length > 1 ? `${first} 等${String(names.length)}项` : first;
};

const formatYuan = (fen: number): string => {
  const safeFen = Number.isFinite(fen) ? Math.round(fen) : 0;
  const yuan = safeFen / 100;

  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2);
};

const formatYuanLabel = (fen: number): string => `¥${formatYuan(fen)}`;

const yuanToFen = (yuan: number | string): number => {
  const parsed = typeof yuan === "number" ? yuan : Number(yuan.trim());

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }

  return Math.round(parsed * 100);
};

const stepYuanText = (yuanText: string, deltaYuan: number): string => {
  const currentYuan = Math.round(yuanToFen(yuanText) / 100) || 1;
  const safeDelta = Number.isFinite(deltaYuan) ? deltaYuan : 0;

  return String(Math.max(1, currentYuan + safeDelta));
};

const sortVisitsChronologically = (
  visits: readonly SitterVisit[],
): SitterVisit[] =>
  visits.slice().sort((left, right) => {
    const dateDiff = left.date.localeCompare(right.date);

    if (dateDiff !== 0) {
      return dateDiff;
    }

    const timeDiff = timeToMinutes(left.start) - timeToMinutes(right.start);

    if (timeDiff !== 0) {
      return timeDiff;
    }

    return left.id.localeCompare(right.id);
  });

const computeDayStats = (
  visits: readonly SitterVisit[],
  date: string,
): DayStats => {
  const dayVisits = visits.filter((visit) => visit.date === date);
  const doneCount = dayVisits.filter((visit) => visit.status === "done").length;
  const totalFen = dayVisits.reduce((sum, visit) => sum + visit.rateFen, 0);

  return {
    doneCount,
    totalCount: dayVisits.length,
    totalFen,
    totalYuanText: formatYuan(totalFen),
  };
};

const buildTripVisitIndexMap = (
  visits: readonly SitterVisit[],
): Map<string, string[]> => {
  const grouped = new Map<string, SitterVisit[]>();

  for (const visit of visits) {
    if (!visit.tripId) {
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

const buildDayTimeline = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
  selectedDate: string,
  todayIso: string,
  nowMinutes: number,
): DayTimelineSummary => {
  const isToday = selectedDate === todayIso;
  const dayVisits = sortVisitsChronologically(
    visits.filter((visit) => visit.date === selectedDate),
  );
  const doneCount = dayVisits.filter((visit) => visit.status === "done").length;
  const totalFen = dayVisits.reduce((sum, visit) => sum + visit.rateFen, 0);
  const tripSet = new Set(trips.map((trip) => trip.id));
  const tripVisitOrder = buildTripVisitIndexMap(visits);
  const focusVisit =
    dayVisits.find((visit) => visit.status === "live") ??
    dayVisits.find((visit) => visit.status === "upcoming") ??
    null;

  let nowLinePlaced = false;
  const items: TimelineItem[] = dayVisits.map((visit) => {
    const visitMinutes = timeToMinutes(visit.start);
    const showNowLineBefore =
      isToday && !nowLinePlaced && visitMinutes >= nowMinutes;

    if (showNowLineBefore) {
      nowLinePlaced = true;
    }

    const isDone = visit.status === "done";
    const isLive = visit.status === "live";
    const isFocus = focusVisit !== null && focusVisit.id === visit.id;
    const tripOrder =
      visit.tripId && tripSet.has(visit.tripId)
        ? (tripVisitOrder.get(visit.tripId) ?? [])
        : [];
    const tripIndex =
      tripOrder.length > 0 ? tripOrder.indexOf(visit.id) + 1 : 0;
    const tripTotal = tripOrder.length;

    let countdownLabel = visit.service;

    if (isLive) {
      countdownLabel = "服务中";
    } else if (isToday) {
      const delta = visitMinutes - nowMinutes;

      if (delta > 0 && delta < 120) {
        countdownLabel = `${String(delta)}分钟后`;
      }
    }

    let cueLabel = "";
    let cueTone: "" | "cat" | "meds" | "trip" = "";

    if (!isDone) {
      if (visit.tags.includes("meds")) {
        cueLabel = "· 喂药";
        cueTone = "meds";
      } else if (tripIndex > 0 && tripTotal > 1) {
        cueLabel = `· 行程 ${String(tripIndex)}/${String(tripTotal)}`;
        cueTone = "trip";
      } else if (visit.species === "cat") {
        cueLabel = "· 猫咪";
        cueTone = "cat";
      }
    }

    return {
      countdownLabel,
      cueLabel,
      cueTone,
      id: visit.id,
      isDone,
      isFocus,
      isLive,
      showNowLineBefore,
      tripIndex,
      tripTotal,
      visit,
    };
  });

  const showNowLineAtEnd = isToday && dayVisits.length > 0 && !nowLinePlaced;

  return {
    doneCount,
    isToday,
    items,
    nowLabel: formatMinutesLabel(nowMinutes),
    showNowLineAtEnd,
    totalCount: dayVisits.length,
    totalFen,
    totalYuanText: formatYuan(totalFen),
  };
};

const buildAllBillingItems = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
  offlineInvoices: readonly SitterOfflineInvoice[] = [],
): BillingItem[] => {
  const visitsByTrip = new Map<string, SitterVisit[]>();
  const tripIds = new Set(trips.map((trip) => trip.id));

  for (const visit of visits) {
    if (visit.tripId && tripIds.has(visit.tripId)) {
      const bucket = visitsByTrip.get(visit.tripId);

      if (bucket) {
        bucket.push(visit);
      } else {
        visitsByTrip.set(visit.tripId, [visit]);
      }
    }
  }

  const items: BillingItem[] = [];

  for (const trip of trips) {
    const linked = sortVisitsChronologically(visitsByTrip.get(trip.id) ?? []);

    if (linked.length === 0) {
      continue;
    }

    const firstVisit = linked[0];

    if (!firstVisit) {
      continue;
    }

    const totalFen = linked.reduce((sum, visit) => sum + visit.rateFen, 0);
    const doneCount = linked.filter((visit) => visit.status === "done").length;
    const allPaid = linked.every((visit) => visit.paid);
    const primaryDate = firstVisit.date;

    items.push({
      dateSpan: formatDateSpan(linked.map((visit) => visit.date)),
      doneCount,
      id: trip.id,
      invoiceShareCode: trip.invoiceShareCode,
      kind: "trip",
      monthKey: getMonthKey(primaryDate),
      owner: trip.owner,
      paid: trip.paid && allPaid,
      pet: trip.pet,
      primaryDate,
      service: trip.service,
      totalCount: linked.length,
      totalFen,
      totalYuanText: formatYuan(totalFen),
      visitIds: linked.map((visit) => visit.id),
    });
  }

  for (const visit of visits) {
    if (visit.tripId && tripIds.has(visit.tripId)) {
      continue;
    }

    items.push({
      dateSpan: formatCnDate(visit.date),
      doneCount: visit.status === "done" ? 1 : 0,
      id: visit.id,
      invoiceShareCode: visit.invoiceShareCode,
      kind: "visit",
      monthKey: getMonthKey(visit.date),
      owner: visit.owner,
      paid: visit.paid,
      pet: visit.pet,
      primaryDate: visit.date,
      service: visit.service,
      totalCount: 1,
      totalFen: visit.rateFen,
      totalYuanText: formatYuan(visit.rateFen),
      visitIds: [visit.id],
    });
  }

  for (const invoice of offlineInvoices) {
    const spanDates =
      invoice.endDate && invoice.endDate !== invoice.serviceDate
        ? [invoice.serviceDate, invoice.endDate]
        : [invoice.serviceDate];
    const itemCount = Math.max(1, invoice.items.length);

    items.push({
      dateSpan: formatDateSpan(spanDates),
      doneCount: itemCount,
      id: invoice.id,
      invoiceShareCode: invoice.invoiceShareCode,
      kind: "offline",
      monthKey: getMonthKey(invoice.serviceDate),
      owner: invoice.owner,
      paid: invoice.paid,
      pet: invoice.pet,
      primaryDate: invoice.serviceDate,
      service: invoice.service || summarizeOfflineInvoiceService(invoice.items),
      totalCount: itemCount,
      totalFen: invoice.totalFen,
      totalYuanText: formatYuan(invoice.totalFen),
      visitIds: [],
    });
  }

  return items.sort((left, right) => {
    if (left.paid !== right.paid) {
      return left.paid ? 1 : -1;
    }

    const dateDiff = right.primaryDate.localeCompare(left.primaryDate);

    if (dateDiff !== 0) {
      return dateDiff;
    }

    return left.id.localeCompare(right.id);
  });
};

const buildMonthlyBilling = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
  monthKey: string,
  filter: BillingFilter = "all",
  offlineInvoices: readonly SitterOfflineInvoice[] = [],
): MonthlyBillingSummary => {
  const monthItems = buildAllBillingItems(
    visits,
    trips,
    offlineInvoices,
  ).filter((item) => item.monthKey === monthKey);
  const totalFen = monthItems.reduce((sum, item) => sum + item.totalFen, 0);
  const paidItems = monthItems.filter((item) => item.paid);
  const unpaidItems = monthItems.filter((item) => !item.paid);
  const paidFen = paidItems.reduce((sum, item) => sum + item.totalFen, 0);
  const unpaidFen = totalFen - paidFen;

  const filteredItems =
    filter === "paid"
      ? paidItems
      : filter === "unpaid"
        ? unpaidItems
        : monthItems;

  return {
    allCount: monthItems.length,
    items: filteredItems,
    monthKey,
    monthLabel: formatMonthLabel(monthKey),
    paidCount: paidItems.length,
    paidFen,
    paidYuanText: formatYuan(paidFen),
    totalFen,
    totalYuanText: formatYuan(totalFen),
    unpaidCount: unpaidItems.length,
    unpaidFen,
    unpaidYuanText: formatYuan(unpaidFen),
  };
};

const countUnpaidBillingItems = (
  visits: readonly SitterVisit[],
  trips: readonly SitterTrip[],
  monthKey?: string,
  offlineInvoices: readonly SitterOfflineInvoice[] = [],
): number => {
  const all = buildAllBillingItems(visits, trips, offlineInvoices);

  return all.filter(
    (item) => !item.paid && (!monthKey || item.monthKey === monthKey),
  ).length;
};

const buildClientList = (
  clients: readonly SitterClient[],
  visits: readonly SitterVisit[],
  query: string,
  todayIso: string,
): ClientListItem[] => {
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = clients.filter((client) => {
    if (!normalizedQuery) {
      return true;
    }

    const haystack = [
      client.owner,
      client.phone,
      client.compound,
      client.unit,
      ...client.pets.map((pet) => `${pet.name} ${pet.breed}`),
    ]
      .join(" ")
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });

  return filtered.map((client) => {
    const upcoming = sortVisitsChronologically(
      visits.filter(
        (visit) => visit.clientId === client.id && visit.status !== "done",
      ),
    );
    const nextVisit = upcoming[0] ?? null;
    const nextVisitLabel = nextVisit
      ? nextVisit.date === todayIso
        ? `今天 ${nextVisit.start}`
        : formatCnDate(nextVisit.date)
      : "未排单";
    const firstPet = client.pets[0];

    return {
      client,
      defaultRateText: formatYuanLabel(client.defaultRateFen),
      id: client.id,
      nextVisitLabel,
      petsLabel: client.pets.map((pet) => pet.name).join(" & "),
      primarySpecies: firstPet ? firstPet.species : "cat",
    };
  });
};

const filterVisitsByQuery = (
  visits: readonly SitterVisit[],
  query: string,
): SitterVisit[] => {
  const normalizedQuery = query.trim().toLowerCase();
  const matched = visits.filter((visit) => {
    if (!normalizedQuery) {
      return true;
    }

    const haystack = [
      visit.pet,
      visit.owner,
      visit.area,
      visit.address,
      visit.service,
      visit.note,
    ]
      .join(" ")
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });

  return sortVisitsChronologically(matched);
};

const getSitterMonogram = (name?: null | string): string => {
  const trimmed = (name ?? "").trim();

  if (!trimmed) {
    return "宠";
  }

  return trimmed.slice(0, 1).toUpperCase();
};

const validatePhoneInput = (phone: string): ValidationResult => {
  const trimmed = phone.trim();

  if (!trimmed) {
    return { error: "", valid: true };
  }

  if (trimmed.length < 3 || trimmed.length > 32) {
    return { error: "请输入有效的手机号或微信号", valid: false };
  }

  if (PHONE_NUMERIC_ONLY_PATTERN.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, "");

    if (digits.length < 7 || digits.length > 15) {
      return { error: "请输入有效的手机或联系电话", valid: false };
    }
  }

  return { error: "", valid: true };
};

const validateClientInput = (input: {
  defaultRateFen?: number;
  owner: string;
  pets: ReadonlyArray<{ name: string; species: PetSpecies }>;
  phone?: string;
}): ValidationResult => {
  if (!input.owner.trim()) {
    return { error: "请填写家长称呼", valid: false };
  }

  if (input.phone !== undefined) {
    const phoneCheck = validatePhoneInput(input.phone);

    if (!phoneCheck.valid) {
      return phoneCheck;
    }
  }

  const validPets = input.pets.filter((pet) => pet.name.trim().length > 0);

  if (validPets.length === 0) {
    return { error: "请至少填写一只宠物名字", valid: false };
  }

  if (
    input.defaultRateFen !== undefined &&
    (!Number.isInteger(input.defaultRateFen) || input.defaultRateFen < 100)
  ) {
    return { error: "默认单价需不低于 1 元", valid: false };
  }

  return { error: "", valid: true };
};

const validateVisitBatchInput = (input: {
  clientId: string;
  dates: readonly string[];
  petIds: readonly string[];
  rateFen: number;
  service: string;
  slots: readonly BatchVisitSlotInput[];
}): ValidationResult => {
  if (!input.clientId.trim()) {
    return { error: "请先选择客户", valid: false };
  }

  if (input.petIds.length === 0) {
    return { error: "请至少选择一只宠物", valid: false };
  }

  if (!input.service.trim()) {
    return { error: "请选择服务项目", valid: false };
  }

  if (input.dates.length === 0) {
    return { error: "请至少选择一个上门日期", valid: false };
  }

  if (input.dates.some((date) => !DATE_ISO_PATTERN.test(date))) {
    return { error: "上门日期格式不正确", valid: false };
  }

  if (input.slots.length === 0) {
    return { error: "请至少选择一个上门时段", valid: false };
  }

  if (input.slots.some((slot) => !TIME_HHMM_PATTERN.test(slot.start))) {
    return { error: "上门时间格式不正确", valid: false };
  }

  if (!Number.isInteger(input.rateFen) || input.rateFen < 100) {
    return { error: "单次价格需不低于 1 元", valid: false };
  }

  return { error: "", valid: true };
};

const validateOfflineInvoiceInput = (input: {
  clientId?: string;
  endDate?: null | string;
  items: readonly SitterOfflineInvoiceItemInput[];
  note?: string;
  petIds?: readonly string[];
  requireClient?: boolean;
  requirePets?: boolean;
  serviceDate: string;
}): ValidationResult => {
  if (input.requireClient !== false && !(input.clientId ?? "").trim()) {
    return { error: "请先选择客户", valid: false };
  }

  if (input.requirePets !== false && (input.petIds ?? []).length === 0) {
    return { error: "请至少选择一只宠物", valid: false };
  }

  const serviceDate = input.serviceDate.trim();

  if (!DATE_ISO_PATTERN.test(serviceDate)) {
    return { error: "请选择有效的服务日期", valid: false };
  }

  const endDate = (input.endDate ?? "").trim();

  if (endDate) {
    if (!DATE_ISO_PATTERN.test(endDate)) {
      return { error: "结束日期格式不正确", valid: false };
    }

    if (endDate < serviceDate) {
      return { error: "结束日期不能早于服务日期", valid: false };
    }
  }

  if (input.items.length === 0) {
    return { error: "请至少添加一项收费项目", valid: false };
  }

  if (input.items.length > MAX_OFFLINE_INVOICE_ITEMS) {
    return {
      error: `最多添加 ${String(MAX_OFFLINE_INVOICE_ITEMS)} 项收费项目`,
      valid: false,
    };
  }

  let totalFen = 0;

  for (const item of input.items) {
    const trimmedName = item.name.trim();

    if (!trimmedName) {
      return { error: "请填写收费项目名称", valid: false };
    }

    if (trimmedName.length > MAX_OFFLINE_INVOICE_ITEM_NAME_CHARS) {
      return {
        error: `项目名称不能超过 ${String(MAX_OFFLINE_INVOICE_ITEM_NAME_CHARS)} 个字`,
        valid: false,
      };
    }

    if (
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_OFFLINE_INVOICE_ITEM_QUANTITY
    ) {
      return {
        error: `项目数量需在 1 至 ${String(MAX_OFFLINE_INVOICE_ITEM_QUANTITY)} 之间`,
        valid: false,
      };
    }

    if (
      !Number.isInteger(item.unitRateFen) ||
      item.unitRateFen < 100 ||
      item.unitRateFen > MAX_OFFLINE_INVOICE_ITEM_RATE_FEN
    ) {
      return { error: "单价需在 1 至 20000 元之间", valid: false };
    }

    totalFen += item.quantity * item.unitRateFen;
  }

  if (totalFen > MAX_OFFLINE_INVOICE_TOTAL_FEN) {
    return { error: "账单总额不能超过 200000 元", valid: false };
  }

  if ((input.note ?? "").trim().length > MAX_OFFLINE_INVOICE_NOTE_CHARS) {
    return {
      error: `备注不能超过 ${String(MAX_OFFLINE_INVOICE_NOTE_CHARS)} 个字`,
      valid: false,
    };
  }

  return { error: "", valid: true };
};

const validateServiceRateInput = (input: {
  durationMinutes: number;
  name: string;
  rateFen: number;
}): ValidationResult => {
  if (!input.name.trim()) {
    return { error: "请输入服务名称", valid: false };
  }

  if (
    !Number.isInteger(input.durationMinutes) ||
    input.durationMinutes < 15 ||
    input.durationMinutes > 480
  ) {
    return { error: "服务时长需在 15 至 480 分钟之间", valid: false };
  }

  if (!Number.isInteger(input.rateFen) || input.rateFen < 100) {
    return { error: "基础价格需不低于 1 元", valid: false };
  }

  return { error: "", valid: true };
};

type ScheduleNavBarInput = {
  capsuleHeight: number;
  capsuleRightInset: number;
  capsuleTop: number;
  navBottomPadding: number;
};

type ScheduleNavLayout = {
  barHeight: number;
  barStyle: string;
  bottomPadding: number;
  bottomSpacerStyle: string;
  topPadding: number;
  weekStripStyle: string;
};

type ScheduleViewportInput = {
  safeAreaBottom: number;
  safeAreaLeft: number;
  safeAreaRight: number;
};

const MIN_NAV_TOUCH_HEIGHT = 44;

const computeScheduleNavLayout = (
  nav: ScheduleNavBarInput,
  viewport: ScheduleViewportInput,
): ScheduleNavLayout => {
  const capsuleHeight = Math.max(1, Math.round(nav.capsuleHeight));
  const capsuleTop = Math.max(0, Math.round(nav.capsuleTop));
  const desiredBarHeight = Math.max(capsuleHeight, MIN_NAV_TOUCH_HEIGHT);
  const maxHalfExtra = Math.max(
    0,
    Math.min(Math.floor((desiredBarHeight - capsuleHeight) / 2), capsuleTop),
  );
  const barHeight = capsuleHeight + maxHalfExtra * 2;
  const topPadding = capsuleTop - maxHalfExtra;
  const bottomPadding = Math.max(
    2,
    Math.round(nav.navBottomPadding) - maxHalfExtra,
  );
  const leftInset = Math.max(16, viewport.safeAreaLeft + 16);
  const rightInset = Math.max(
    nav.capsuleRightInset,
    viewport.safeAreaRight + 16,
  );
  const weekSideInset = Math.max(
    10,
    viewport.safeAreaLeft + 8,
    viewport.safeAreaRight + 8,
  );

  return {
    barHeight,
    barStyle: `height:${String(barHeight)}px;padding-left:${String(leftInset)}px;padding-right:${String(rightInset)}px;`,
    bottomPadding,
    bottomSpacerStyle: `height:${String(104 + viewport.safeAreaBottom)}px;`,
    topPadding,
    weekStripStyle: `padding-left:${String(weekSideInset)}px;padding-right:${String(weekSideInset)}px;`,
  };
};

export type { ScheduleNavLayout };

export {
  buildAllBillingItems,
  buildClientList,
  buildDayTimeline,
  buildMonthlyBilling,
  computeDayStats,
  computeScheduleNavLayout,
  countUnpaidBillingItems,
  filterVisitsByQuery,
  formatYuan,
  formatYuanLabel,
  getSitterMonogram,
  MAX_OFFLINE_INVOICE_ITEM_QUANTITY,
  MAX_OFFLINE_INVOICE_ITEMS,
  sortVisitsChronologically,
  stepYuanText,
  summarizeOfflineInvoiceService,
  validateClientInput,
  validateOfflineInvoiceInput,
  validatePhoneInput,
  validateServiceRateInput,
  validateVisitBatchInput,
  yuanToFen,
};
