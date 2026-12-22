import type {
  SitterClient,
  SitterTrip,
  SitterVisit,
} from "@miniprogram/utils/v2/types.js";

import {
  addDays,
  formatCnDate,
  formatMonthLabel,
  getMonthKey,
  getTodayIso,
  shiftMonth,
} from "@miniprogram/utils/v2/calendar.js";
import {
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
} from "@miniprogram/utils/v2/search-helpers.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const makeVisit = (overrides: Partial<SitterVisit> = {}): SitterVisit => ({
  accessHint: "",
  address: "绿城桂花城 3栋502",
  area: "绿城桂花城",
  batchId: null,
  checklist: [],
  clientId: "c1",
  date: getTodayIso(),
  durationMinutes: 30,
  hasAccessCode: false,
  id: "v1",
  invoiceShareCode: "inv_v1",
  latitude: null,
  longitude: null,
  note: "",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  petIds: ["p1"],
  photoPath: "",
  photoPaths: [],
  photoUrl: "",
  photoUrls: [],
  rateFen: 6800,
  reportShareCode: "",
  service: "上门喂猫",
  species: "cat",
  start: "09:00",
  status: "upcoming",
  tags: [],
  tripId: null,
  vet: "瑞鹏宠物医院",
  ...overrides,
});

const makeClient = (overrides: Partial<SitterClient> = {}): SitterClient => ({
  accessHint: "",
  compound: "绿城桂花城",
  defaultChecklist: [],
  defaultRateFen: 6800,
  hasAccessCode: false,
  id: "c1",
  lastService: "上门喂猫",
  latitude: null,
  longitude: null,
  owner: "林薇",
  pets: [{ breed: "英短银渐层", id: "p1", name: "年糕", species: "cat" }],
  phone: "138-5710-1892",
  photoPath: "",
  photoUrl: "",
  unit: "3栋502",
  vet: "瑞鹏宠物医院",
  ...overrides,
});

const makeTrip = (overrides: Partial<SitterTrip> = {}): SitterTrip => ({
  batchId: "b1",
  clientId: "c1",
  id: "t1",
  invoiceShareCode: "inv_t1",
  owner: "周女士",
  paid: false,
  pet: "橘子 & 味增",
  service: "上门喂猫",
  totalFen: 20400,
  visitIds: ["v10", "v11"],
  ...overrides,
});

describe("v2 search helpers", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("parses search scopes, normalizes per-scope filters, and exposes scope metadata", () => {
    expect(parseSearchScope("today")).toBe("today");
    expect(parseSearchScope("clients")).toBe("clients");
    expect(parseSearchScope(" BILLING ")).toBe("billing");
    expect(parseSearchScope("unknown")).toBe("today");
    expect(parseSearchScope(undefined)).toBe("today");

    expect(normalizeSearchFilter("today", "meds")).toBe("meds");
    expect(normalizeSearchFilter("today", "upcoming")).toBe("upcoming");
    expect(normalizeSearchFilter("today", "done")).toBe("done");
    expect(normalizeSearchFilter("today", "paid")).toBe("all");

    expect(normalizeSearchFilter("clients", "cat")).toBe("cat");
    expect(normalizeSearchFilter("clients", "dog")).toBe("dog");
    expect(normalizeSearchFilter("clients", "scheduled")).toBe("scheduled");
    expect(normalizeSearchFilter("clients", "meds")).toBe("all");

    expect(normalizeSearchFilter("billing", "unpaid")).toBe("unpaid");
    expect(normalizeSearchFilter("billing", "paid")).toBe("paid");
    expect(normalizeSearchFilter("billing", "dog")).toBe("all");

    expect(getSearchScopeMeta("today").title).toBe("搜索日程");
    expect(getSearchScopeMeta("clients").title).toBe("搜索客户");
    expect(getSearchScopeMeta("billing").title).toBe("搜索账单");
  });

  it("tokenizes literal case-insensitive match highlights without regex injection", () => {
    expect(tokenizeHighlight("", "猫")).toEqual([]);
    expect(tokenizeHighlight("年糕", "   ")).toEqual([
      { key: "0", match: false, text: "年糕" },
    ]);
    expect(tokenizeHighlight("上门喂猫 · 喂猫记录", "喂猫")).toEqual([
      { key: "0", match: false, text: "上门" },
      { key: "1", match: true, text: "喂猫" },
      { key: "2", match: false, text: " · " },
      { key: "3", match: true, text: "喂猫" },
      { key: "4", match: false, text: "记录" },
    ]);
    expect(tokenizeHighlight("ABC (1+2)", "(1+2)")).toEqual([
      { key: "0", match: false, text: "ABC " },
      { key: "1", match: true, text: "(1+2)" },
    ]);
    expect(tokenizeHighlight("Cat & cat", "CAT")).toEqual([
      { key: "0", match: true, text: "Cat" },
      { key: "1", match: false, text: " & " },
      { key: "2", match: true, text: "cat" },
    ]);
  });

  it("formats relative schedule dates and non-stuttering invoice periods", () => {
    const today = getTodayIso();
    const tomorrow = addDays(today, 1);
    const yesterday = addDays(today, -1);
    const later = addDays(today, 4);

    expect(formatRelativeScheduleDate(today, today)).toBe("今天");
    expect(formatRelativeScheduleDate(tomorrow, today)).toBe("明天");
    expect(formatRelativeScheduleDate(yesterday, today)).toBe("昨天");
    expect(formatRelativeScheduleDate(later, today)).toBe(formatCnDate(later));

    const year = today.slice(0, 4);
    expect(
      formatInvoicePeriod({
        dateSpan: "6月16–18日",
        primaryDate: `${year}-06-16`,
      }),
    ).toBe(`${year}年6月16–18日`);
    expect(
      formatInvoicePeriod({
        dateSpan: `${year}年6月16日`,
        primaryDate: `${year}-06-16`,
      }),
    ).toBe(`${year}年6月16日`);
    expect(
      formatInvoicePeriod({
        dateSpan: "",
        primaryDate: `${year}-06-16`,
      }),
    ).toBe(`${year}年`);
    expect(formatInvoicePeriod({ dateSpan: "", primaryDate: "" })).toBe("");
  });

  it("filters, ranks, highlights, and annotates schedule search results", () => {
    const today = getTodayIso();
    const tomorrow = addDays(today, 1);
    const yesterday = addDays(today, -1);

    const trip = makeTrip({ id: "trip_1", visitIds: ["v_trip_1", "v_trip_2"] });
    const visits: SitterVisit[] = [
      makeVisit({
        date: yesterday,
        id: "v_done_old",
        pet: "团子",
        start: "08:00",
        status: "done",
      }),
      makeVisit({
        date: today,
        id: "v_done_today",
        pet: "布丁",
        start: "07:30",
        status: "done",
      }),
      makeVisit({
        date: tomorrow,
        id: "v_trip_2",
        pet: "橘子",
        start: "18:00",
        status: "upcoming",
        tripId: "trip_1",
      }),
      makeVisit({
        date: today,
        id: "v_meds",
        note: "早饭拌半片益生菌",
        pet: "年糕",
        start: "09:00",
        status: "upcoming",
        tags: ["meds"],
      }),
      makeVisit({
        date: today,
        id: "v_live",
        note: "门垫下备用钥匙",
        pet: "巴尼",
        service: "上门遛狗",
        species: "dog",
        start: "08:30",
        status: "live",
      }),
      makeVisit({
        date: today,
        id: "v_trip_1",
        pet: "橘子",
        start: "18:00",
        status: "upcoming",
        tripId: "trip_1",
      }),
    ];

    const all = buildScheduleSearchResult(visits, [trip], "", "all", today);
    expect(all.countSummaryText).toBe("6 条");
    expect(all.rows.map((row) => row.id)).toEqual([
      "v_live",
      "v_meds",
      "v_trip_1",
      "v_trip_2",
      "v_done_today",
      "v_done_old",
    ]);
    expect(all.rows[0]?.pillLabel).toBe("进行中");
    expect(all.rows[0]?.note).toBe("");
    expect(all.rows[1]?.pillLabel).toBe("需喂药");
    expect(all.rows[1]?.pillTone).toBe("amber");
    expect(all.rows[1]?.note).toBe("早饭拌半片益生菌");
    expect(all.rows[2]?.pillLabel).toBe("行程 1/2");
    expect(all.rows[4]?.pillLabel).toBe("已完成");
    expect(all.rows[4]?.pillTone).toBe("sage");

    const byNote = buildScheduleSearchResult(
      visits,
      [trip],
      "备用钥匙",
      "all",
      today,
    );
    expect(byNote.rows.map((row) => row.id)).toEqual(["v_live"]);
    expect(byNote.rows[0]?.note).toBe("门垫下备用钥匙");

    const byDateAndTime = buildScheduleSearchResult(
      visits,
      [trip],
      "明天",
      "upcoming",
      today,
    );
    expect(byDateAndTime.rows.map((row) => row.id)).toEqual(["v_trip_2"]);

    const medsOnly = buildScheduleSearchResult(
      visits,
      [trip],
      "",
      "meds",
      today,
    );
    expect(medsOnly.rows.map((row) => row.id)).toEqual(["v_meds"]);

    const doneOnly = buildScheduleSearchResult(
      visits,
      [trip],
      "",
      "done",
      today,
    );
    expect(doneOnly.rows.map((row) => row.id)).toEqual([
      "v_done_today",
      "v_done_old",
    ]);
  });

  it("handles client pet pill overflow, phone-digit matching, and client filters", () => {
    expect(buildClientPetPills([], "")).toEqual({
      overflowCount: 0,
      pills: [],
    });
    expect(
      buildClientPetPills(
        [{ breed: "英短", id: "p1", name: "年糕", species: "cat" }],
        "英短",
      ),
    ).toEqual({
      overflowCount: 0,
      pills: [
        {
          key: "p1",
          label: "年糕 · 英短",
          parts: [
            { key: "0", match: false, text: "年糕 · " },
            { key: "1", match: true, text: "英短" },
          ],
          species: "cat",
        },
      ],
    });

    const multiPet = buildClientPetPills(
      [
        { breed: "美短", id: "p1", name: "团子", species: "cat" },
        { breed: "布偶", id: "p2", name: "麻薯", species: "cat" },
        { breed: "柯基", id: "p3", name: "旺财", species: "dog" },
        { breed: "柴犬", id: "", name: "豆豆", species: "dog" },
      ],
      "",
    );
    expect(multiPet.overflowCount).toBe(2);
    expect(multiPet.pills.map((pill) => pill.label)).toEqual(["团子", "麻薯"]);

    const today = getTodayIso();
    const tomorrow = addDays(today, 1);
    const clients: SitterClient[] = [
      makeClient({
        compound: "西溪诚园",
        id: "c_unscheduled",
        owner: "沈先生",
        pets: [
          { breed: "英短", id: "p3", name: "团子", species: "cat" },
          { breed: "布偶", id: "p4", name: "麻薯", species: "cat" },
        ],
        phone: "139-6712-4033",
        unit: "2栋901",
      }),
      makeClient({
        compound: "绿城桂花城",
        defaultRateFen: 8800,
        id: "c_dog",
        lastService: "上门遛狗",
        owner: "陈女士",
        pets: [{ breed: "老年比格", id: "p2", name: "巴尼", species: "dog" }],
        phone: "138-5710-2241",
        unit: "6栋1402",
        vet: "芭比堂动物医院",
      }),
      makeClient({
        compound: "绿城桂花城",
        id: "c_cat",
        owner: "林薇",
        pets: [{ breed: "", id: "p1", name: "年糕", species: "cat" }],
        phone: "138-5710-1892",
      }),
    ];
    const visits: SitterVisit[] = [
      makeVisit({
        clientId: "c_dog",
        date: tomorrow,
        id: "v_dog",
        start: "10:30",
        status: "upcoming",
      }),
      makeVisit({
        clientId: "c_cat",
        date: today,
        id: "v_cat",
        start: "09:00",
        status: "upcoming",
      }),
    ];

    const all = buildClientSearchResult(clients, visits, "", "all", today);
    expect(all.countSummaryText).toBe("3 位客户");
    expect(all.rows.map((row) => row.id)).toEqual([
      "c_cat",
      "c_dog",
      "c_unscheduled",
    ]);
    expect(all.rows[0]?.nextVisitLabel).toBe("今天 09:00");
    expect(all.rows[0]?.petPills[0]?.label).toBe("年糕");
    expect(all.rows[1]?.nextVisitLabel).toBe("明天 10:30");
    expect(all.rows[2]?.nextVisitLabel).toBe("未排单");
    expect(all.rows[2]?.hasScheduled).toBe(false);

    const byDigits = buildClientSearchResult(
      clients,
      visits,
      "13857102241",
      "all",
      today,
    );
    expect(byDigits.rows.map((row) => row.id)).toEqual(["c_dog"]);

    const byVet = buildClientSearchResult(
      clients,
      visits,
      "芭比堂",
      "dog",
      today,
    );
    expect(byVet.rows.map((row) => row.id)).toEqual(["c_dog"]);

    const catsOnly = buildClientSearchResult(clients, visits, "", "cat", today);
    expect(catsOnly.rows.map((row) => row.id)).toEqual([
      "c_cat",
      "c_unscheduled",
    ]);

    const scheduledOnly = buildClientSearchResult(
      clients,
      visits,
      "",
      "scheduled",
      today,
    );
    expect(scheduledOnly.rows.map((row) => row.id)).toEqual(["c_cat", "c_dog"]);
  });

  it("searches invoices across months with accurate filter counts and pending totals", () => {
    const currentMonth = getMonthKey(getTodayIso());
    const prevMonth = shiftMonth(currentMonth, -1);
    const visits: SitterVisit[] = [
      makeVisit({
        area: "西溪诚园",
        date: `${currentMonth}-16`,
        id: "v_t1",
        owner: "周女士",
        paid: false,
        pet: "橘子 & 味增",
        rateFen: 10200,
        status: "done",
        tripId: "trip_june",
      }),
      makeVisit({
        area: "西溪诚园",
        date: `${currentMonth}-17`,
        id: "v_t2",
        owner: "周女士",
        paid: false,
        pet: "橘子 & 味增",
        rateFen: 10200,
        status: "upcoming",
        tripId: "trip_june",
      }),
      makeVisit({
        area: "绿城桂花城",
        date: `${prevMonth}-19`,
        id: "v_may",
        invoiceShareCode: "inv_may_zhou",
        owner: "周女士",
        paid: true,
        pet: "橘子 & 味增",
        rateFen: 6800,
        status: "done",
        tripId: null,
      }),
      makeVisit({
        area: "万科未来城",
        date: `${prevMonth}-10`,
        id: "v_other",
        owner: "陈明",
        paid: false,
        pet: "豆包",
        rateFen: 8800,
        service: "上门遛狗",
        status: "upcoming",
        tripId: null,
      }),
    ];
    const trips: SitterTrip[] = [
      makeTrip({
        id: "trip_june",
        owner: "周女士",
        paid: false,
        pet: "橘子 & 味增",
        totalFen: 20400,
        visitIds: ["v_t1", "v_t2"],
      }),
    ];

    const zhouAll = buildBillingSearchResult(visits, trips, "周女士", "all");
    expect(zhouAll.countSummaryText).toBe("2 笔");
    expect(zhouAll.unpaidSummaryText).toBe("待收 ¥204");
    expect(zhouAll.filterChips).toEqual([
      { active: true, id: "all", label: "全部 2" },
      { active: false, id: "unpaid", label: "待收款 1" },
      { active: false, id: "paid", label: "已收款 1" },
    ]);
    expect(zhouAll.rows[0]?.countText).toBe("共 2 次（已完成 1 次）");
    expect(zhouAll.rows[0]?.kindLabel).toBe("行程账单");
    expect(zhouAll.rows[1]?.countText).toBe("单次上门（已完成）");
    expect(zhouAll.rows[1]?.kindLabel).toBe("单次账单");

    const zhouPaid = buildBillingSearchResult(visits, trips, "周女士", "paid");
    expect(zhouPaid.rows.map((row) => row.id)).toEqual(["v_may"]);
    expect(zhouPaid.unpaidSummaryText).toBe("");

    const byMonth = buildBillingSearchResult(
      visits,
      trips,
      formatMonthLabel(prevMonth),
      "unpaid",
    );
    expect(byMonth.rows.map((row) => row.id)).toEqual(["v_other"]);
    expect(byMonth.unpaidSummaryText).toBe("待收 ¥88");

    const byArea = buildBillingSearchResult(visits, trips, "西溪诚园", "all");
    expect(byArea.rows.map((row) => row.id)).toEqual(["trip_june"]);

    const offlineMatched = buildBillingSearchResult(
      visits,
      trips,
      "代购猫砂",
      "all",
      [
        {
          clientId: "c1",
          endDate: null,
          id: "oi_search",
          invoiceShareCode: "inv_oi_s",
          items: [
            { id: "i1", name: "代购猫砂", quantity: 1, unitRateFen: 4500 },
          ],
          note: "现金结清",
          owner: "周女士",
          paid: false,
          paidAt: null,
          pet: "橘子",
          petIds: ["p1"],
          service: "代购猫砂",
          serviceDate: `${currentMonth}-20`,
          totalFen: 4500,
        },
      ],
    );
    expect(offlineMatched.rows).toHaveLength(1);
    expect(offlineMatched.rows[0]?.kind).toBe("offline");
    expect(offlineMatched.rows[0]?.kindLabel).toBe("线下账单");
    expect(offlineMatched.rows[0]?.countText).toBe("线下账单 · 共 1 项");
  });

  it("builds accurate empty and zero-results states for all recovery branches", () => {
    expect(
      buildEmptySearchState({
        filter: "all",
        query: "",
        scope: "today",
        totalSourceCount: 0,
      }),
    ).toMatchObject({
      actionKind: "",
      icon: "calendar",
      title: "暂无日程",
    });

    expect(
      buildEmptySearchState({
        filter: "cat",
        query: "布丁",
        scope: "clients",
        totalSourceCount: 3,
      }),
    ).toMatchObject({
      actionKind: "reset-filter",
      actionLabel: "在「全部」中查看",
      icon: "search",
      secondaryKind: "clear",
      secondaryLabel: "清空搜索",
      title: "未找到匹配客户",
    });

    expect(
      buildEmptySearchState({
        filter: "all",
        query: "不存在",
        scope: "billing",
        totalSourceCount: 2,
      }),
    ).toMatchObject({
      actionKind: "clear",
      actionLabel: "清空搜索",
      secondaryKind: "",
      title: "未找到匹配账单",
    });

    expect(
      buildEmptySearchState({
        filter: "meds",
        query: "",
        scope: "today",
        totalSourceCount: 2,
      }),
    ).toMatchObject({
      actionKind: "reset-filter",
      actionLabel: "在「全部」中查看",
      title: "暂无「需喂药」记录",
    });
  });

  it("reads, deduplicates, caps, and clears per-scope recent searches safely", () => {
    const storage = new Map<string, unknown>();
    Object.assign(globalThis, {
      wx: {
        getStorageSync: (key: string) => storage.get(key),
        removeStorageSync: (key: string) => {
          storage.delete(key);
        },
        setStorageSync: (key: string, value: unknown) => {
          storage.set(key, value);
        },
      },
    });

    expect(readRecentSearches("today")).toEqual([]);
    expect(saveRecentSearch("today", "   ")).toEqual([]);

    saveRecentSearch("today", "绿城桂花城");
    saveRecentSearch("today", "年糕");
    saveRecentSearch("today", "益生菌");
    saveRecentSearch("today", "周女士");
    saveRecentSearch("today", "喂猫");
    const capped = saveRecentSearch("today", "巴尼");
    expect(capped).toEqual(["巴尼", "喂猫", "周女士", "益生菌", "年糕"]);

    const promoted = saveRecentSearch("today", "  年糕 ");
    expect(promoted).toEqual(["年糕", "巴尼", "喂猫", "周女士", "益生菌"]);

    saveRecentSearch("clients", "陈女士");
    expect(readRecentSearches("clients")).toEqual(["陈女士"]);
    expect(readRecentSearches("today")).toHaveLength(5);

    expect(clearRecentSearches("today")).toEqual([]);
    expect(readRecentSearches("today")).toEqual([]);
    expect(readRecentSearches("clients")).toEqual(["陈女士"]);

    storage.set("v2_search_recents_billing", [
      "周女士",
      42,
      " ",
      "周女士",
      "6月",
    ]);
    expect(readRecentSearches("billing")).toEqual(["周女士", "6月"]);

    Object.assign(globalThis, {
      wx: {
        getStorageSync: () => {
          throw new Error("storage disabled");
        },
        setStorageSync: () => {
          throw new Error("storage disabled");
        },
      },
    });
    expect(readRecentSearches("billing")).toEqual([]);
    expect(saveRecentSearch("billing", "测试")).toEqual(["测试"]);
    expect(clearRecentSearches("billing")).toEqual([]);
  });
});
