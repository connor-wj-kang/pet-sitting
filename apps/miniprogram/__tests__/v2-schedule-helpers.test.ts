import type {
  SitterClient,
  SitterOfflineInvoice,
  SitterTrip,
  SitterVisit,
} from "@miniprogram/utils/v2/types.js";

import {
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
  stepYuanText,
  summarizeOfflineInvoiceService,
  validateClientInput,
  validateOfflineInvoiceInput,
  validatePhoneInput,
  validateServiceRateInput,
  validateVisitBatchInput,
  yuanToFen,
} from "@miniprogram/utils/v2/schedule-helpers.js";
import { describe, expect, it } from "vitest";

const makeClient = (overrides: Partial<SitterClient> = {}): SitterClient => ({
  accessHint: "入户密码锁",
  compound: "绿城桂花城",
  defaultChecklist: ["喂粮换水", "铲猫砂"],
  defaultRateFen: 6800,
  hasAccessCode: true,
  id: "c1",
  lastService: "上门喂猫",
  latitude: null,
  longitude: null,
  owner: "陈女士",
  pets: [{ breed: "老年比格", id: "p1", name: "巴尼", species: "dog" }],
  phone: "138-5710-2241",
  photoPath: "",
  photoUrl: "",
  unit: "6栋1402",
  vet: "瑞鹏宠物医院",
  ...overrides,
});

const makeVisit = (overrides: Partial<SitterVisit> = {}): SitterVisit => ({
  accessHint: "入户密码锁",
  address: "绿城桂花城 6栋1402",
  area: "绿城桂花城",
  batchId: null,
  checklist: [{ done: false, text: "喂粮换水" }],
  clientId: "c1",
  date: "2030-06-15",
  durationMinutes: 45,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_v1",
  latitude: null,
  longitude: null,
  note: "",
  owner: "陈女士",
  paid: false,
  pet: "巴尼",
  petIds: ["p1"],
  photoPath: "",
  photoPaths: [],
  photoUrl: "",
  photoUrls: [],
  rateFen: 8800,
  reportShareCode: "",
  service: "上门遛狗",
  species: "dog",
  start: "10:30",
  status: "upcoming",
  tags: [],
  tripId: null,
  vet: "瑞鹏宠物医院",
  ...overrides,
});

const makeTrip = (overrides: Partial<SitterTrip> = {}): SitterTrip => ({
  batchId: "batch_1",
  clientId: "c2",
  id: "t1",
  invoiceShareCode: "inv_t1",
  owner: "周女士",
  paid: false,
  pet: "橘子 & 味增",
  service: "上门喂猫",
  totalFen: 20400,
  visitIds: [],
  ...overrides,
});

describe("miniprogram utils/v2/schedule-helpers", () => {
  it("formats fen/yuan currency values accurately", () => {
    expect(formatYuan(6800)).toBe("68");
    expect(formatYuan(6850)).toBe("68.50");
    expect(formatYuan(0)).toBe("0");
    expect(formatYuan(Number.NaN)).toBe("0");
    expect(formatYuanLabel(8800)).toBe("¥88");

    expect(yuanToFen(68)).toBe(6800);
    expect(yuanToFen("88.5")).toBe(8850);
    expect(yuanToFen(-5)).toBe(0);
    expect(yuanToFen("abc")).toBe(0);

    expect(stepYuanText("68", 10)).toBe("78");
    expect(stepYuanText("68", -10)).toBe("58");
    expect(stepYuanText("5", -10)).toBe("1");
    expect(stepYuanText("", 10)).toBe("11");
    expect(stepYuanText("68.5", 10)).toBe("79");
    expect(stepYuanText("68", Number.NaN)).toBe("68");
  });

  it("builds day timeline with live/upcoming focus, now-line placement, cues, and trip index", () => {
    const trip = makeTrip({ id: "t1" });
    const visits = [
      makeVisit({
        date: "2030-06-15",
        id: "v1",
        rateFen: 7500,
        start: "08:00",
        status: "done",
        tags: ["meds"],
      }),
      makeVisit({
        date: "2030-06-15",
        id: "v2",
        pet: "巴尼",
        rateFen: 8800,
        start: "10:30",
        status: "upcoming",
        tags: ["meds"],
      }),
      makeVisit({
        date: "2030-06-15",
        id: "v3",
        pet: "奶牛",
        rateFen: 6800,
        species: "cat",
        start: "13:30",
        status: "upcoming",
        tags: ["cat"],
      }),
      makeVisit({
        date: "2030-06-15",
        id: "v4",
        pet: "橘子",
        rateFen: 6800,
        species: "cat",
        start: "17:30",
        status: "upcoming",
        tripId: "t1",
      }),
      makeVisit({
        date: "2030-06-16",
        id: "v5",
        pet: "橘子",
        rateFen: 6800,
        species: "cat",
        start: "08:30",
        status: "upcoming",
        tripId: "t1",
      }),
    ];

    const summary = buildDayTimeline(
      visits,
      [trip],
      "2030-06-15",
      "2030-06-15",
      10 * 60 + 5,
    );
    expect(summary.doneCount).toBe(1);
    expect(summary.totalCount).toBe(4);
    expect(summary.totalFen).toBe(29900);
    expect(summary.totalYuanText).toBe("299");
    expect(summary.nowLabel).toBe("10:05");
    expect(summary.showNowLineAtEnd).toBe(false);

    expect(summary.items[0]?.id).toBe("v1");
    expect(summary.items[0]?.isDone).toBe(true);
    expect(summary.items[0]?.cueLabel).toBe("");
    expect(summary.items[1]?.isFocus).toBe(true);
    expect(summary.items[1]?.showNowLineBefore).toBe(true);
    expect(summary.items[1]?.countdownLabel).toBe("25分钟后");
    expect(summary.items[2]?.cueLabel).toBe("· 猫咪");
    expect(summary.items[2]?.cueTone).toBe("cat");
    expect(summary.items[3]?.cueLabel).toBe("· 行程 1/2");
    expect(summary.items[3]?.cueTone).toBe("trip");
    expect(summary.items[3]?.tripIndex).toBe(1);
    expect(summary.items[3]?.tripTotal).toBe(2);

    const liveVisits = visits.map((item) =>
      item.id === "v3" ? { ...item, status: "live" as const } : item,
    );
    const liveSummary = buildDayTimeline(
      liveVisits,
      [trip],
      "2030-06-15",
      "2030-06-15",
      22 * 60,
    );
    expect(liveSummary.items[2]?.isFocus).toBe(true);
    expect(liveSummary.items[2]?.countdownLabel).toBe("服务中");
    expect(liveSummary.showNowLineAtEnd).toBe(true);

    const nonTodaySummary = buildDayTimeline(
      visits,
      [trip],
      "2030-06-16",
      "2030-06-15",
      10 * 60 + 5,
    );
    expect(nonTodaySummary.isToday).toBe(false);
    expect(nonTodaySummary.items.every((item) => !item.showNowLineBefore)).toBe(
      true,
    );
    expect(nonTodaySummary.showNowLineAtEnd).toBe(false);

    expect(computeDayStats(visits, "2030-06-15")).toEqual({
      doneCount: 1,
      totalCount: 4,
      totalFen: 29900,
      totalYuanText: "299",
    });
  });

  it("combines trips AND standalone visits in monthly billing with 100% consistent hero totals and unpaid counts", () => {
    const trip1 = makeTrip({ id: "t1", paid: false, totalFen: 13600 });
    const trip2 = makeTrip({
      id: "t2",
      owner: "林先生",
      paid: true,
      pet: "麻薯",
      totalFen: 15000,
    });
    const emptyTrip = makeTrip({ id: "t_empty", paid: false, totalFen: 6800 });

    const visits = [
      makeVisit({
        date: "2030-06-30",
        id: "v_t1_1",
        paid: false,
        rateFen: 6800,
        status: "done",
        tripId: "t1",
      }),
      makeVisit({
        date: "2030-07-01",
        id: "v_t1_2",
        paid: false,
        rateFen: 6800,
        status: "upcoming",
        tripId: "t1",
      }),
      makeVisit({
        date: "2030-06-18",
        id: "v_t2_1",
        paid: true,
        rateFen: 7500,
        status: "done",
        tripId: "t2",
      }),
      makeVisit({
        date: "2030-06-19",
        id: "v_t2_2",
        paid: true,
        rateFen: 7500,
        status: "upcoming",
        tripId: "t2",
      }),
      makeVisit({
        date: "2030-06-15",
        id: "v_single_unpaid",
        invoiceShareCode: "inv_single_1",
        owner: "陈女士",
        paid: false,
        pet: "巴尼",
        rateFen: 8800,
        status: "upcoming",
        tripId: null,
      }),
      makeVisit({
        date: "2030-06-14",
        id: "v_single_paid",
        invoiceShareCode: "inv_single_2",
        owner: "苏女士",
        paid: true,
        pet: "饼干",
        rateFen: 8800,
        status: "done",
        tripId: "missing_trip_id",
      }),
    ];

    const allBilling = buildAllBillingItems(visits, [trip1, trip2, emptyTrip]);
    expect(allBilling).toHaveLength(4);

    const juneAll = buildMonthlyBilling(
      visits,
      [trip1, trip2, emptyTrip],
      "2030-06",
      "all",
    );
    expect(juneAll.monthLabel).toBe("2030年6月");
    expect(juneAll.allCount).toBe(4);
    expect(juneAll.unpaidCount).toBe(2);
    expect(juneAll.paidCount).toBe(2);
    expect(juneAll.totalFen).toBe(13600 + 15000 + 8800 + 8800);
    expect(juneAll.paidFen).toBe(15000 + 8800);
    expect(juneAll.unpaidFen).toBe(13600 + 8800);
    expect(juneAll.items.reduce((sum, item) => sum + item.totalFen, 0)).toBe(
      juneAll.totalFen,
    );

    expect(juneAll.items[0]?.id).toBe("t1");
    expect(juneAll.items[0]?.kind).toBe("trip");
    expect(juneAll.items[0]?.dateSpan).toBe("6月30日–7月1日");
    expect(juneAll.items[1]?.id).toBe("v_single_unpaid");
    expect(juneAll.items[1]?.kind).toBe("visit");

    const juneUnpaid = buildMonthlyBilling(
      visits,
      [trip1, trip2],
      "2030-06",
      "unpaid",
    );
    expect(juneUnpaid.items.map((item) => item.id)).toEqual([
      "t1",
      "v_single_unpaid",
    ]);

    const junePaid = buildMonthlyBilling(
      visits,
      [trip1, trip2],
      "2030-06",
      "paid",
    );
    expect(junePaid.items.map((item) => item.id)).toEqual([
      "t2",
      "v_single_paid",
    ]);

    const julyAll = buildMonthlyBilling(
      visits,
      [trip1, trip2],
      "2030-07",
      "all",
    );
    expect(julyAll.allCount).toBe(0);
    expect(julyAll.totalFen).toBe(0);

    expect(countUnpaidBillingItems(visits, [trip1, trip2])).toBe(2);
    expect(countUnpaidBillingItems(visits, [trip1, trip2], "2030-06")).toBe(2);
    expect(countUnpaidBillingItems(visits, [trip1, trip2], "2030-07")).toBe(0);
  });

  it("builds searchable client list, filters visits, and extracts sitter monograms", () => {
    const clients = [
      makeClient({ id: "c1", owner: "陈女士" }),
      makeClient({
        compound: "滨江金茂府",
        defaultRateFen: 6800,
        id: "c2",
        owner: "周女士",
        pets: [
          { breed: "橘猫", id: "p2", name: "橘子", species: "cat" },
          { breed: "三花", id: "p3", name: "味增", species: "cat" },
        ],
        phone: "wx_zhou",
        unit: "9栋1803",
      }),
      makeClient({
        id: "c3",
        owner: "林先生",
        pets: [],
      }),
    ];
    const visits = [
      makeVisit({
        clientId: "c1",
        date: "2030-06-15",
        id: "v1",
        start: "10:30",
        status: "upcoming",
      }),
      makeVisit({
        area: "滨江金茂府",
        clientId: "c2",
        date: "2030-06-18",
        id: "v2",
        owner: "周女士",
        pet: "橘子 & 味增",
        start: "08:30",
        status: "upcoming",
      }),
    ];

    const list = buildClientList(clients, visits, "", "2030-06-15");
    expect(list).toHaveLength(3);
    expect(list[0]?.id).toBe("c1");
    expect(list[0]?.nextVisitLabel).toBe("今天 10:30");
    expect(list[1]?.petsLabel).toBe("橘子 & 味增");
    expect(list[1]?.nextVisitLabel).toBe("6月18日");
    expect(list[2]?.nextVisitLabel).toBe("未排单");
    expect(list[2]?.primarySpecies).toBe("cat");

    expect(
      buildClientList(clients, visits, "金茂府", "2030-06-15"),
    ).toHaveLength(1);
    expect(buildClientList(clients, visits, "三花", "2030-06-15")).toHaveLength(
      1,
    );

    expect(filterVisitsByQuery(visits, "")).toHaveLength(2);
    expect(filterVisitsByQuery(visits, "味增")).toHaveLength(1);
    expect(filterVisitsByQuery(visits, "不存在")).toHaveLength(0);

    expect(getSitterMonogram("jordan")).toBe("J");
    expect(getSitterMonogram("  林小橘 ")).toBe("林");
    expect(getSitterMonogram("")).toBe("宠");
    expect(getSitterMonogram(null)).toBe("宠");
  });

  it("validates phone, client, visit batch, and service rate inputs", () => {
    expect(validatePhoneInput("").valid).toBe(true);
    expect(validatePhoneInput("138-5710-2241").valid).toBe(true);
    expect(validatePhoneInput("wx_kenji_hz").valid).toBe(true);
    expect(validatePhoneInput("12").valid).toBe(false);
    expect(validatePhoneInput("12345").valid).toBe(false);

    expect(
      validateClientInput({
        defaultRateFen: 6800,
        owner: "陈女士",
        pets: [{ name: "巴尼", species: "dog" }],
        phone: "13857102241",
      }).valid,
    ).toBe(true);
    expect(
      validateClientInput({
        owner: "   ",
        pets: [{ name: "巴尼", species: "dog" }],
      }).valid,
    ).toBe(false);
    expect(
      validateClientInput({
        owner: "陈女士",
        pets: [{ name: " ", species: "dog" }],
      }).valid,
    ).toBe(false);
    expect(
      validateClientInput({
        owner: "陈女士",
        pets: [{ name: "巴尼", species: "dog" }],
        phone: "12",
      }).valid,
    ).toBe(false);
    expect(
      validateClientInput({
        defaultRateFen: 50,
        owner: "陈女士",
        pets: [{ name: "巴尼", species: "dog" }],
      }).valid,
    ).toBe(false);

    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["2030-06-15"],
        petIds: ["p1"],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(true);
    expect(
      validateVisitBatchInput({
        clientId: "",
        dates: ["2030-06-15"],
        petIds: ["p1"],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["2030-06-15"],
        petIds: [],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["2030-06-15"],
        petIds: ["p1"],
        rateFen: 6800,
        service: " ",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: [],
        petIds: ["p1"],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["bad-date"],
        petIds: ["p1"],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["2030-06-15"],
        petIds: ["p1"],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["2030-06-15"],
        petIds: ["p1"],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "99:99" }],
      }).valid,
    ).toBe(false);
    expect(
      validateVisitBatchInput({
        clientId: "c1",
        dates: ["2030-06-15"],
        petIds: ["p1"],
        rateFen: 50,
        service: "上门喂猫",
        slots: [{ start: "08:30" }],
      }).valid,
    ).toBe(false);

    expect(
      validateServiceRateInput({
        durationMinutes: 45,
        name: "上门遛狗",
        rateFen: 8800,
      }).valid,
    ).toBe(true);
    expect(
      validateServiceRateInput({
        durationMinutes: 45,
        name: " ",
        rateFen: 8800,
      }).valid,
    ).toBe(false);
    expect(
      validateServiceRateInput({
        durationMinutes: 10,
        name: "短时喂猫",
        rateFen: 8800,
      }).valid,
    ).toBe(false);
    expect(
      validateServiceRateInput({
        durationMinutes: 30,
        name: "特价服务",
        rateFen: 0,
      }).valid,
    ).toBe(false);
  });

  it("aligns the schedule top bar vertical center with the WeChat capsule across devices", () => {
    const iphone = computeScheduleNavLayout(
      {
        capsuleHeight: 32,
        capsuleRightInset: 109,
        capsuleTop: 60,
        navBottomPadding: 8,
      },
      {
        safeAreaBottom: 34,
        safeAreaLeft: 0,
        safeAreaRight: 0,
      },
    );
    expect(iphone).toEqual({
      barHeight: 44,
      barStyle: "height:44px;padding-left:16px;padding-right:109px;",
      bottomPadding: 2,
      bottomSpacerStyle: "height:138px;",
      topPadding: 54,
      weekStripStyle: "padding-left:10px;padding-right:10px;",
    });
    expect(iphone.topPadding + iphone.barHeight / 2).toBe(60 + 32 / 2);

    const landscape = computeScheduleNavLayout(
      {
        capsuleHeight: 32,
        capsuleRightInset: 104,
        capsuleTop: 12,
        navBottomPadding: 12,
      },
      {
        safeAreaBottom: 20,
        safeAreaLeft: 24,
        safeAreaRight: 96,
      },
    );
    expect(landscape).toEqual({
      barHeight: 44,
      barStyle: "height:44px;padding-left:40px;padding-right:112px;",
      bottomPadding: 6,
      bottomSpacerStyle: "height:124px;",
      topPadding: 6,
      weekStripStyle: "padding-left:104px;padding-right:104px;",
    });
    expect(landscape.topPadding + landscape.barHeight / 2).toBe(12 + 32 / 2);

    const compactTop = computeScheduleNavLayout(
      {
        capsuleHeight: 32,
        capsuleRightInset: 104,
        capsuleTop: 4,
        navBottomPadding: 8,
      },
      {
        safeAreaBottom: 0,
        safeAreaLeft: 0,
        safeAreaRight: 0,
      },
    );
    expect(compactTop.topPadding).toBe(0);
    expect(compactTop.barHeight).toBe(40);
    expect(compactTop.topPadding + compactTop.barHeight / 2).toBe(4 + 32 / 2);

    const oddCapsule = computeScheduleNavLayout(
      {
        capsuleHeight: 33,
        capsuleRightInset: 104,
        capsuleTop: 51,
        navBottomPadding: 8,
      },
      {
        safeAreaBottom: 0,
        safeAreaLeft: 0,
        safeAreaRight: 0,
      },
    );
    expect(oddCapsule.topPadding).toBe(46);
    expect(oddCapsule.barHeight).toBe(43);
    expect(oddCapsule.topPadding + oddCapsule.barHeight / 2).toBe(51 + 33 / 2);

    const tallCapsule = computeScheduleNavLayout(
      {
        capsuleHeight: 46,
        capsuleRightInset: 104,
        capsuleTop: 48,
        navBottomPadding: 8,
      },
      {
        safeAreaBottom: 0,
        safeAreaLeft: 0,
        safeAreaRight: 0,
      },
    );
    expect(tallCapsule.topPadding).toBe(48);
    expect(tallCapsule.barHeight).toBe(46);
    expect(tallCapsule.bottomPadding).toBe(8);
    expect(tallCapsule.topPadding + tallCapsule.barHeight / 2).toBe(
      48 + 46 / 2,
    );
  });

  it("merges offline invoices into billing summaries and validates offline invoice inputs", () => {
    const offlineInvoices: SitterOfflineInvoice[] = [
      {
        clientId: "c1",
        endDate: "2030-06-22",
        id: "oi_unpaid",
        invoiceShareCode: "inv_oi_1",
        items: [
          { id: "i1", name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
          { id: "i2", name: "代购猫砂", quantity: 1, unitRateFen: 4500 },
        ],
        note: "",
        owner: "林薇",
        paid: false,
        paidAt: null,
        pet: "年糕",
        petIds: ["p1"],
        service: "",
        serviceDate: "2030-06-20",
        totalFen: 18100,
      },
      {
        clientId: "c2",
        endDate: null,
        id: "oi_paid",
        invoiceShareCode: "inv_oi_2",
        items: [
          { id: "i3", name: "节假日加收", quantity: 1, unitRateFen: 5000 },
        ],
        note: "微信已收",
        owner: "陈明",
        paid: true,
        paidAt: 1000,
        pet: "豆包",
        petIds: ["p2"],
        service: "节假日加收",
        serviceDate: "2030-06-18",
        totalFen: 5000,
      },
    ];

    const summary = buildMonthlyBilling(
      [],
      [],
      "2030-06",
      "all",
      offlineInvoices,
    );
    expect(summary.allCount).toBe(2);
    expect(summary.unpaidCount).toBe(1);
    expect(summary.paidCount).toBe(1);
    expect(summary.totalFen).toBe(23100);
    expect(summary.items[0]?.id).toBe("oi_unpaid");
    expect(summary.items[0]?.kind).toBe("offline");
    expect(summary.items[0]?.dateSpan).toBe("6月20–22日");
    expect(summary.items[0]?.service).toBe("上门喂猫 等2项");
    expect(countUnpaidBillingItems([], [], "2030-06", offlineInvoices)).toBe(1);

    expect(summarizeOfflineInvoiceService([])).toBe("");
    expect(summarizeOfflineInvoiceService([{ name: "上门喂猫" }])).toBe(
      "上门喂猫",
    );
    expect(
      summarizeOfflineInvoiceService([
        { name: "上门喂猫" },
        { name: "代购猫砂" },
      ]),
    ).toBe("上门喂猫 等2项");

    const base = {
      clientId: "c1",
      endDate: "2030-06-22",
      items: [{ name: "上门喂猫", quantity: 2, unitRateFen: 6800 }],
      note: "备注",
      petIds: ["p1"],
      serviceDate: "2030-06-20",
    };
    expect(validateOfflineInvoiceInput(base).valid).toBe(true);
    expect(validateOfflineInvoiceInput({ ...base, clientId: "" }).valid).toBe(
      false,
    );
    expect(validateOfflineInvoiceInput({ ...base, petIds: [] }).valid).toBe(
      false,
    );
    expect(
      validateOfflineInvoiceInput({ ...base, serviceDate: "bad" }).valid,
    ).toBe(false);
    expect(validateOfflineInvoiceInput({ ...base, endDate: "bad" }).valid).toBe(
      false,
    );
    expect(
      validateOfflineInvoiceInput({ ...base, endDate: "2030-06-19" }).valid,
    ).toBe(false);
    expect(validateOfflineInvoiceInput({ ...base, items: [] }).valid).toBe(
      false,
    );
    expect(
      validateOfflineInvoiceInput({
        ...base,
        items: Array.from({ length: 21 }, (_, idx) => ({
          name: `项${String(idx)}`,
          quantity: 1,
          unitRateFen: 1000,
        })),
      }).valid,
    ).toBe(false);
    expect(
      validateOfflineInvoiceInput({
        ...base,
        items: [{ name: " ", quantity: 1, unitRateFen: 1000 }],
      }).valid,
    ).toBe(false);
    expect(
      validateOfflineInvoiceInput({
        ...base,
        items: [{ name: "a".repeat(33), quantity: 1, unitRateFen: 1000 }],
      }).valid,
    ).toBe(false);
    expect(
      validateOfflineInvoiceInput({
        ...base,
        items: [{ name: "喂猫", quantity: 0, unitRateFen: 1000 }],
      }).valid,
    ).toBe(false);
    expect(
      validateOfflineInvoiceInput({
        ...base,
        items: [{ name: "喂猫", quantity: 1, unitRateFen: 50 }],
      }).valid,
    ).toBe(false);
    expect(
      validateOfflineInvoiceInput({
        ...base,
        items: [{ name: "高额项", quantity: 20, unitRateFen: 1_500_000 }],
      }).valid,
    ).toBe(false);
    expect(
      validateOfflineInvoiceInput({
        ...base,
        note: "a".repeat(501),
      }).valid,
    ).toBe(false);
  });
});
