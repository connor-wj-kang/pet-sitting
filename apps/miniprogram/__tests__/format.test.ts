import {
  BADGE_LABELS,
  decorateBid,
  decoratePost,
  decorateTask,
  DISPUTE_STATUS_TEXT,
  fmtTime,
  formatRatePercent,
  isPostInput,
  isTaskInput,
  money,
  parsePostInput,
  parseTaskInput,
  parseTaskList,
  relativeTime,
  STATUS_META,
  tapFeedback,
} from "@miniprogram/utils/format.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("miniprogram utils/format", () => {
  beforeEach(() => {
    Object.assign(globalThis, {
      getApp: () => ({
        globalData: { apiBase: "https://site.homepet.cn" },
      }),
      wx: {
        vibrateShort: vi.fn(),
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.useRealTimers();
  });

  it("formats currency, timers, clocks, and durations", () => {
    expect(money(0)).toBe("0");
    expect(money(6000)).toBe("60");
    expect(money(6050)).toBe("60.50");
    expect(fmtTime(0)).toBe("00:00");
    expect(fmtTime(-5)).toBe("00:00");
    expect(fmtTime(125)).toBe("02:05");
    expect(
      decorateTask({
        fulfillment: {
          arrivedAt: "",
          durationSeconds: 0,
          leftAt: "not-a-date",
        },
        status: "IN_SERVICE",
      }).fulfillment,
    ).toMatchObject({
      arrivedTimeText: "",
      durationText: "刚到场",
      leftTimeText: "",
    });
    expect(
      decorateTask({
        fulfillment: {
          arrivedAt: new Date(2026, 5, 1, 9, 5).toISOString(),
          durationSeconds: 45,
        },
        status: "IN_SERVICE",
      }).fulfillment,
    ).toMatchObject({
      arrivedTimeText: "09:05",
      durationText: "45 秒",
    });
    expect(
      decorateTask({
        fulfillment: { durationSeconds: 120 },
        status: "IN_SERVICE",
      }).fulfillment?.durationText,
    ).toBe("2 分钟");
    expect(
      decorateTask({
        fulfillment: { durationSeconds: 3661 },
        status: "IN_SERVICE",
      }).fulfillment?.durationText,
    ).toBe("61 分钟");
    expect(
      decorateTask({
        fulfillment: { durationSeconds: 125 },
        status: "IN_SERVICE",
      }).fulfillment?.durationText,
    ).toBe("2 分 5 秒");
    expect(STATUS_META.BOOKED?.text).toBe("已预约");
    expect(BADGE_LABELS.IDENTITY_VERIFIED).toBe("实名核验");
    expect(DISPUTE_STATUS_TEXT.OPEN).toBe("待平台介入");
    expect(formatRatePercent(0)).toBe("0%");
    expect(formatRatePercent(600)).toBe("6%");
    expect(formatRatePercent(550)).toBe("5.5%");
  });

  it("triggers light vibration when available and handles missing api safely", () => {
    tapFeedback();
    Object.assign(globalThis, { wx: {} });
    expect(() => tapFeedback()).not.toThrow();
  });

  it("formats relative timestamps across all ranges", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 5, 15, 12, 0, 0);
    vi.setSystemTime(now);

    expect(relativeTime("invalid")).toBe("");
    expect(relativeTime(now.getTime() - 20_000)).toBe("刚刚");
    expect(relativeTime(now.getTime() - 5 * 60_000)).toBe("5 分钟前");
    expect(relativeTime(now.getTime() - 3 * 3600_000)).toBe("3 小时前");
    expect(relativeTime(now.getTime() - 2 * 86_400_000)).toBe("2 天前");
    expect(relativeTime(new Date(2026, 4, 1, 10, 0, 0).toISOString())).toBe(
      "5月1日",
    );
  });

  it("decorates walking tasks with fulfillment, order, refund, settlement, and winner avatar", () => {
    const decorated = decorateTask({
      budgetFen: 8000,
      checklist: ["喂食", "换水"],
      distanceKm: 1.26,
      fulfillment: {
        arrivedAt: new Date(2026, 5, 1, 10, 15).toISOString(),
        arriveDistanceM: 120,
        arrivePhoto: "/uploads/arrive.jpg",
        checklistDone: ["喂食"],
        durationSeconds: 1320,
        leaveDistanceM: 0,
        leavePhoto: "https://api.homepet.cn/api/storage/leave",
        leftAt: new Date(2026, 5, 1, 10, 37).toISOString(),
        minDurationSeconds: 1200,
        processPhotos: ["https://api.homepet.cn/api/storage/proc"],
      },
      order: {
        amountFen: 8400,
        baseAmountFen: 8000,
        feeFen: 800,
        ownerFeeFen: 400,
        paymentStatus: "PAID",
        sitterFeeFen: 400,
        status: "PAID",
        studentFen: 7600,
      },
      payRemainingSec: 300,
      pet: { image: "/uploads/pet.jpg", name: "布丁" },
      photos: ["/uploads/fallback.jpg"],
      priceFen: 8000,
      refund: { amountFen: 8400, status: "REQUESTED" },
      remainingSec: 90,
      serviceCategory: "WALKING",
      services: ["牵绳遛狗", "拍照反馈"],
      settlement: { status: "ELIGIBLE" },
      status: "BOOKED",
      visitDays: 3,
      walkDurationMinutes: 45,
      winner: { avatar: "/uploads/sitter.jpg", name: "小林" },
    });

    expect(decorated.isWalking).toBe(true);
    expect(decorated.categoryLabel).toBe("上门遛狗");
    expect(decorated.serviceTitle).toBe("上门遛狗 45分钟");
    expect(decorated.visitDaysText).toBe("连约 3 天");
    expect(decorated.distanceText).toBe("1.3");
    expect(decorated.winnerAvatar).toBe(
      "https://site.homepet.cn/uploads/sitter.jpg",
    );
    expect(decorated.winner?.avatar).toBe(
      "https://site.homepet.cn/uploads/sitter.jpg",
    );
    expect(decorated.canRefund).toBe(false);
    expect(decorated.canDispute).toBe(true);
    expect(decorated.isFulfilling).toBe(true);
    expect(decorated.refundStatusText).toBe("退款待审核");
    expect(decorated.settlementStatusText).toBe("待结算打款");
    expect(decorated.fulfillment?.arriveDistanceText).toBe("120m");
    expect(decorated.fulfillment?.leaveDistanceText).toBe("≤500m 现场");
    expect(decorated.fulfillment?.checklistDoneCount).toBe(1);
    expect(decorated.fulfillment?.allProofPhotos).toEqual([
      "https://site.homepet.cn/uploads/arrive.jpg",
      "https://api.homepet.cn/api/storage/proc",
      "https://api.homepet.cn/api/storage/leave",
    ]);

    const multiDay = decorateTask({
      checklist: ["喂食", "换水"],
      status: "IN_SERVICE",
      visitDays: 3,
      visits: [
        {
          dayIndex: 2,
          status: "IN_SERVICE",
          timeWindow: "09:00-10:00",
          visitDate: "2026-12-11",
        },
        {
          arriveDistanceM: 88,
          arrivePhoto: "/uploads/d1-arrive.jpg",
          checkInAt: new Date(2026, 11, 10, 9, 5).toISOString(),
          checklistDone: [],
          completedAt: new Date(2026, 11, 10, 9, 30).toISOString(),
          dayIndex: 1,
          durationSeconds: 1500,
          leaveDistanceM: 0,
          leavePhoto: "/uploads/d1-leave.jpg",
          photos: ["/uploads/d1-p1.jpg"],
          status: "COMPLETED",
          timeWindow: "09:00-10:00",
          visitDate: "2026-12-10",
        },
        {
          dayIndex: 3,
          status: "PENDING",
          visitDate: "custom-date",
        },
      ],
    });

    expect(multiDay.isMultiDay).toBe(true);
    expect(multiDay.completedVisitsCount).toBe(1);
    expect(multiDay.visitProgressText).toBe("已完成 1/3 天");
    expect(multiDay.visits.map((v) => v.dayIndex)).toEqual([1, 2, 3]);
    expect(multiDay.visits[0]).toMatchObject({
      arriveDistanceText: "88m",
      arrivedTimeText: "09:05",
      checklistDoneCount: 2,
      dayLabel: "第 1 天",
      durationText: "25 分钟",
      hasAnyProof: true,
      isCompleted: true,
      leaveDistanceText: "≤500m 现场",
      leftTimeText: "09:30",
      shortDateText: "12-10",
      statusText: "已完成",
    });
    expect(multiDay.visits[0]?.allProofPhotos).toEqual([
      "https://site.homepet.cn/uploads/d1-arrive.jpg",
      "https://site.homepet.cn/uploads/d1-p1.jpg",
      "https://site.homepet.cn/uploads/d1-leave.jpg",
    ]);
    expect(multiDay.visits[1]).toMatchObject({
      isInService: true,
      shortDateText: "12-11",
      statusText: "服务中",
    });
    expect(multiDay.visits[2]).toMatchObject({
      isPending: true,
      shortDateText: "custom-date",
      statusText: "待上门",
    });
  });

  it("decorates feeding tasks, auto-done checklists, unknown statuses, and bids", () => {
    const completed = decorateTask({
      budgetFen: 5000,
      checklist: ["喂食", "换水"],
      fulfillment: {
        arriveDistanceM: 0,
        checklistDone: [],
        durationSeconds: 0,
      },
      order: { status: "UNKNOWN_ORDER" },
      photos: ["https://api.homepet.cn/api/storage/p1"],
      priceFen: 5000,
      refund: { amountFen: 1000, status: "CUSTOM_REFUND" },
      serviceCategory: "FEEDING",
      settlement: { status: "CUSTOM_SETTLE" },
      status: "COMPLETED",
    });

    expect(completed.isDone).toBe(true);
    expect(completed.serviceTitle).toBe("上门照护");
    expect(completed.visitDaysText).toBe("单日服务");
    expect(completed.fulfillment?.checklistDoneCount).toBe(2);
    expect(completed.fulfillment?.processPhotoUrls).toEqual([
      "https://api.homepet.cn/api/storage/p1",
    ]);
    expect(completed.refundStatusText).toBe("CUSTOM_REFUND");
    expect(completed.settlementStatusText).toBe("CUSTOM_SETTLE");

    const customStatus = decorateTask({
      budgetFen: 6000,
      order: { amountFen: 6000, status: "PAID" },
      priceFen: 6000,
      services: ["喂食", "换水"],
      status: "BOOKED",
    });
    expect(customStatus.canRefund).toBe(true);
    expect(customStatus.serviceTitle).toBe("喂食等2项");

    const bid = decorateBid({
      id: "b1",
      priceFen: 5500,
      pricing: {
        baseAmountFen: 5500,
        ownerFeeBps: 600,
        ownerFeeFen: 330,
        ownerPayFen: 5830,
        tierLabel: "首单标准费率",
      },
      student: {
        avatar: "/uploads/s1.jpg",
        distanceKm: 2.34,
        name: "小陈",
        rating: 4.94,
      },
    });
    expect(bid.priceText).toBe("55");
    expect(bid.distanceText).toBe("2.3");
    expect(bid.ratingText).toBe("4.9");
    expect(bid.ownerFeeText).toBe("3.30");
    expect(bid.ownerPayText).toBe("58.30");
    expect(bid.ownerFeeRateText).toBe("6%");
    expect(bid.tierLabel).toBe("首单标准费率");
    expect(bid.avatar).toBe("https://site.homepet.cn/uploads/s1.jpg");

    const newSitterBid = decorateBid({
      id: "b2",
      priceFen: 5000,
      student: { name: "新人", rating: 0 },
    });
    expect(newSitterBid.ratingText).toBe("新入驻");
    expect(newSitterBid.ownerPayText).toBe("50");

    const disputedTask = decorateTask({
      dispute: { description: "未按清单喂食", status: "UNDER_REVIEW" },
      pricing: {
        baseAmountFen: 6000,
        earlyBirdApplied: true,
        ownerFeeBps: 600,
        ownerFeeFen: 360,
        ownerPayFen: 6360,
        sitterFeeBps: 0,
        sitterPayoutFen: 6000,
        tierLabel: "早鸟 0 佣金",
      },
      status: "DISPUTED",
    });
    expect(disputedTask.disputeStatusText).toBe("平台核查中");
    expect(disputedTask.earlyBirdApplied).toBe(true);
    expect(disputedTask.ownerFeeText).toBe("3.60");
    expect(disputedTask.sitterFeeRateText).toBe("0%");
    expect(disputedTask.tierLabel).toBe("早鸟 0 佣金");
  });

  it("decorates community posts across moderation statuses and visibility modes", () => {
    const pending = decoratePost({
      author: {
        avatar: "https://api.homepet.cn/api/storage/a1",
        name: "糖糖妈",
        ownerVerified: true,
      },
      createdAt: new Date(2026, 5, 1, 10, 0).toISOString(),
      hugCount: 3,
      huggedByMe: true,
      images: ["https://api.homepet.cn/api/storage/i1?sig=1"],
      mine: true,
      moderationStatus: "PENDING",
      mood: "BIRTHDAY",
      visibility: "PRIVATE",
    });

    expect(pending.statusText).toBe("审核中");
    expect(pending.statusClass).toBe("pending");
    expect(pending.isPrivate).toBe(true);
    expect(pending.mine).toBe(true);
    expect(pending.author.verified).toBe(true);
    expect(pending.author.initial).toBe("糖");
    expect(pending.images[0]?.path).toBe(
      "https://api.homepet.cn/api/storage/i1",
    );

    const reviewing = decoratePost({ moderationStatus: "MACHINE_REVIEWING" });
    expect(reviewing.statusText).toBe("机审中");
    expect(reviewing.statusClass).toBe("machine-reviewing");
    expect(reviewing.mine).toBe(false);
    expect(reviewing.author.initial).toBe("宠");

    const rejected = decoratePost({ moderationStatus: "REJECTED" });
    expect(rejected.statusText).toBe("未通过");

    const approved = decoratePost({});
    expect(approved.statusText).toBe("");
    expect(approved.mood).toBe("DAILY");
  });

  it("validates task and post payloads at runtime", () => {
    expect(isPostInput({ content: "晒太阳", images: ["a.jpg"] })).toBe(true);
    expect(isPostInput({ content: "纯文字" })).toBe(true);
    expect(isPostInput({ images: "not-array" })).toBe(false);
    expect(isPostInput(null)).toBe(false);
    expect(parsePostInput({ id: "p1" })).toEqual({ id: "p1" });
    expect(() => parsePostInput("bad")).toThrow("动态数据格式不正确");

    expect(isTaskInput({ status: "BIDDING" })).toBe(true);
    expect(isTaskInput({ order: null, status: "BIDDING" })).toBe(true);
    expect(isTaskInput({ order: { status: "PAID" }, status: "BOOKED" })).toBe(
      true,
    );
    expect(isTaskInput({ order: { status: 123 }, status: "BOOKED" })).toBe(
      false,
    );
    expect(isTaskInput({})).toBe(false);
    expect(parseTaskInput({ id: "t1", status: "BIDDING" })).toEqual({
      id: "t1",
      status: "BIDDING",
    });
    expect(() => parseTaskInput({ id: "t1" })).toThrow("任务数据格式不正确");
    expect(parseTaskList([{ id: "t1", status: "BIDDING" }])).toEqual([
      { id: "t1", status: "BIDDING" },
    ]);
    expect(() => parseTaskList("not-array")).toThrow("任务列表格式不正确");

    const directDecorated = decorateTask({
      budgetFen: 6000,
      mode: "direct",
      pricing: {
        baseAmountFen: 6000,
        ownerFeeBps: 500,
        ownerFeeFen: 300,
        ownerPayFen: 6300,
        platformRevenueFen: 300,
        sitterFeeBps: 0,
        sitterFeeFen: 0,
        sitterPayoutFen: 6000,
      },
      status: "BIDDING",
      targetSitter: {
        avatar: "/uploads/sitter.jpg",
        distanceKm: 2.34,
        doneCount: 8,
        id: "sitter_1",
        name: "林同学",
        rating: 4.9,
      },
    });
    expect(directDecorated.isDirect).toBe(true);
    expect(directDecorated.statusText).toBe("待宠护师接单");
    expect(directDecorated.targetSitterName).toBe("林同学");
    expect(directDecorated.targetSitterInitial).toBe("林");
    expect(directDecorated.targetSitterDistanceText).toBe("2.3");
    expect(directDecorated.targetSitterRatingText).toBe("4.9");
    expect(directDecorated.estimatedPayText).toBe("63");

    const fixedDecorated = decorateTask({
      budgetFen: 5000,
      mode: "fixed",
      status: "BIDDING",
    });
    expect(fixedDecorated.isFixed).toBe(true);
    expect(fixedDecorated.statusText).toBe("待接单");
  });

  it("normalizes task coordinates and parses multi-day visit metadata cleanly", () => {
    const parsedWithCoords = parseTaskInput({
      addressDetail: "8号楼 2单元 502",
      addressMasked: "朝阳区 太阳宫片区",
      id: "task_1",
      latitude: 39.9742,
      locationName: "太阳宫花园",
      longitude: 116.4471,
      order: { id: "ord_1", status: "PAID" },
      orderId: "ord_1",
      ownerName: "林女士",
      status: "BOOKED",
      visits: [
        {
          checkInAt: "2026-12-20T09:05:00.000Z",
          completedAt: "2026-12-20T09:35:00.000Z",
          dayIndex: 1,
          durationSeconds: 1800,
          id: "visit_1",
          notes: "已喂湿粮",
          orderId: "ord_1",
          status: "COMPLETED",
          taskId: "task_1",
          timeWindow: "09:00-10:00",
          visitDate: "2026-12-20",
        },
        {
          dayIndex: 2,
          id: "visit_2",
          status: "PENDING",
          timeWindow: "18:00-19:00",
          visitDate: "2026-12-21",
        },
        {
          dayIndex: "invalid",
          status: "PENDING",
        },
      ],
    });

    expect(parsedWithCoords.latitude).toBe(39.9742);
    expect(parsedWithCoords.longitude).toBe(116.4471);
    expect(parsedWithCoords.visits).toHaveLength(2);
    expect(parsedWithCoords.visits?.[0]).toMatchObject({
      checkInAt: "2026-12-20T09:05:00.000Z",
      completedAt: "2026-12-20T09:35:00.000Z",
      dayIndex: 1,
      durationSeconds: 1800,
      id: "visit_1",
      notes: "已喂湿粮",
      orderId: "ord_1",
      status: "COMPLETED",
      taskId: "task_1",
      timeWindow: "09:00-10:00",
      visitDate: "2026-12-20",
    });

    const decorated = decorateTask(parsedWithCoords);
    expect(decorated.latitude).toBe(39.9742);
    expect(decorated.longitude).toBe(116.4471);
    expect(decorated.addressMasked).toBe("朝阳区 太阳宫片区");
    expect(decorated.locationName).toBe("太阳宫花园");
    expect(decorated.ownerName).toBe("林女士");
    expect(decorated.order?.id).toBe("ord_1");
    expect(decorated.visits[0]).toMatchObject({
      dayIndex: 1,
      durationSeconds: 1800,
      id: "visit_1",
      notes: "已喂湿粮",
      orderId: "ord_1",
      status: "COMPLETED",
      taskId: "task_1",
      timeWindow: "09:00-10:00",
      visitDate: "2026-12-20",
    });
    expect(decorated.visits[1]).toMatchObject({
      dayIndex: 2,
      id: "visit_2",
      orderId: "ord_1",
      status: "PENDING",
      taskId: "task_1",
      timeWindow: "18:00-19:00",
      visitDate: "2026-12-21",
    });

    const parsedInvalidCoords = parseTaskInput({
      id: "task_2",
      latitude: Number.NaN,
      longitude: Number.POSITIVE_INFINITY,
      status: "BIDDING",
      visits: null,
    });
    expect(parsedInvalidCoords.latitude).toBeNull();
    expect(parsedInvalidCoords.longitude).toBeNull();
    expect(parsedInvalidCoords.visits).toEqual([]);

    const decoratedMissingCoords = decorateTask({
      id: "task_3",
      order: { id: "ord_3", status: "PAID" },
      status: "BOOKED",
      visits: [{ dayIndex: 1, status: "PENDING", visitDate: "2026-12-22" }],
    });
    expect(decoratedMissingCoords.latitude).toBeNull();
    expect(decoratedMissingCoords.longitude).toBeNull();
    expect(decoratedMissingCoords.visits[0]?.orderId).toBe("ord_3");
    expect(decoratedMissingCoords.visits[0]?.taskId).toBe("task_3");

    expect(isTaskInput({ status: "BOOKED", visits: "invalid" })).toBe(false);
    expect(
      parseTaskInput({ latitude: "39.9", longitude: null, status: "BIDDING" }),
    ).toMatchObject({
      latitude: null,
      longitude: null,
    });
  });
});
