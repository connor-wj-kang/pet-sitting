import { afterEach, describe, expect, test, vi } from "vitest";

import { internal } from "../_generated/api";
import { triggers } from "../lib/triggers";
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
  expectConvexError,
  makeOrderDoc,
  makeTaskDoc,
} from "../test.setup";

describe("home domain", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("aggregates owner profile, address, pets, daily tips, community summary, and active track", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();
    const http = createTestHttpClient(t);

    const owner = await createTestUserSession(t, {
      now,
      user: {
        name: "首页主人",
        ownerVerified: true,
      },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        name: "首页宠护师",
        ownerVerified: true,
        serviceLatitude: 39.992,
        serviceLongitude: 116.306,
        serviceRadiusKm: 5,
      },
    });

    const unauthResp = await http.get("/v1/owner/home");
    expect(unauthResp.status).toBe(401);

    const emptyResp = await http.get("/v1/owner/home", { token: owner.token });
    expect(emptyResp.status).toBe(200);
    expect((emptyResp.json as { data: unknown }).data).toMatchObject({
      area: { district: "", enabled: true, name: "" },
      community: { latest: [], total: 0 },
      pets: [],
      profile: { id: owner.userId, name: "首页主人" },
      tasks: [],
    });

    const seeded = await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);
      const petId = await ctx.db.insert("pets", {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        name: "汤圆",
        note: "爱吃罐头",
        ownerId: owner.userId,
        species: "猫",
        updatedAt: now,
      });
      const secondPetId = await ctx.db.insert("pets", {
        age: "1岁",
        breed: "柯基",
        flags: [],
        name: "花生",
        note: "",
        ownerId: owner.userId,
        species: "狗",
        updatedAt: now,
      });

      await ctx.db.insert("ownerAddresses", {
        community: "燕园社区",
        detail: "2栋301室",
        latitude: 39.991,
        locationName: "",
        longitude: 116.305,
        ownerId: owner.userId,
        updatedAt: now,
      });

      await ctx.db.insert("petDailyTips", {
        humidityPct: 42,
        model: "glm-4-flash",
        ownerId: owner.userId,
        petId,
        petName: "汤圆",
        species: "猫",
        tags: ["饮水"],
        temperatureC: 6,
        tip: "冬天记得提供温水",
        tipDate: "2026-12-10",
        title: "汤圆今日贴士",
        updatedAt: now,
        weather: "晴",
      });

      const postId = await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "汤圆今天超乖",
        hugCount: 2,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "初冬记录",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "APPROVED",
        mood: "HAPPY",
        petBreed: "英短",
        petId,
        petName: "汤圆",
        reviewedAt: now,
        reviewedBy: "admin",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });

      await ctx.db.insert("communityPostHugs", {
        postId,
        userId: owner.userId,
      });

      const taskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          addressMasked: "燕园社区 · 门牌成交后可见",
          bidDeadlineAt: now + 3_600_000,
          budgetFen: 8000,
          community: "燕园社区",
          latitude: 39.991,
          longitude: 116.305,
          note: "喂食换水",
          petId,
          petSnapshot: "汤圆",
          petSnapshotObj: {
            age: "2岁",
            breed: "英短",
            flags: ["怕生"],
            id: petId,
            imageStorageId: null,
            imageUrl: "https://cdn.example/tangyuan.jpg",
            name: "汤圆",
            note: "爱吃罐头",
            species: "猫",
          },
          priceFen: 8000,
          serviceCategory: "FEEDING",
          serviceDate: "2026-12-11",
          startAt: now + 86_400_000,
          status: "IN_SERVICE",
          timeWindow: "09:00-10:00",
        }),
      );

      const bidId = await ctx.db.insert("bids", {
        message: "准时上门",
        priceFen: 8000,
        revision: 0,
        status: "WON",
        studentId: sitter.userId,
        taskId,
        updatedAt: now,
      });

      const orderId = await ctx.db.insert(
        "orders",
        makeOrderDoc(taskId, owner.userId, sitter.userId, {
          baseAmountFen: 8000,
          bidId,
          checkInAt: now,
          community: "燕园社区",
          paidAt: now - 3_600_000,
          petId,
          serviceCategory: "FEEDING",
          serviceDate: "2026-12-11",
          status: "IN_SERVICE",
          timeWindow: "09:00-10:00",
        }),
      );

      await ctx.db.patch("tasks", taskId, {
        orderId,
        winnerBidId: bidId,
      });

      await ctx.db.insert("taskVisits", {
        arriveDistanceM: 35,
        arrivePhotoStorageId: null,
        arrivePhotoUrl: "",
        checkInAt: now,
        checkInLat: 39.9912,
        checkInLng: 116.3053,
        checklistDone: [],
        completedAt: null,
        dayIndex: 1,
        durationSeconds: 0,
        leaveDistanceM: 0,
        leaveLat: 0,
        leaveLng: 0,
        leavePhotoStorageId: null,
        leavePhotoUrl: "",
        notes: "",
        orderId,
        photoStorageIds: [],
        photoUrls: [],
        status: "IN_SERVICE",
        taskId,
        timeWindow: "09:00-10:00",
        visitDate: "2026-12-11",
      });

      return { orderId, petId, secondPetId, taskId };
    });

    const home = await t.query(internal.home.ops.getOwnerHome, {
      now,
      ownerId: owner.userId,
    });
    expect(home.area.name).toBe("燕园社区");
    expect(home.pets).toHaveLength(2);
    expect(home.dailyTips).toHaveLength(2);
    expect(home.dailyTip?.title).toBe("汤圆今日贴士");
    expect(home.community.total).toBe(1);
    expect(home.community.latest[0]).toMatchObject({
      hugCount: 2,
      huggedByMe: true,
      milestoneText: "初冬记录",
    });
    expect(home.activeTrack).toMatchObject({
      categoryLabel: "上门喂养",
      homeLatitude: 39.991,
      homeLongitude: 116.305,
      orderId: seeded.orderId,
      petImage: "https://cdn.example/tangyuan.jpg",
      petName: "汤圆",
      progressPercent: 65,
      sitterLatitude: 39.9912,
      sitterLongitude: 116.3053,
      status: "IN_SERVICE",
      statusText: "服务进行中",
    });

    await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);
      const addr = await ctx.db
        .query("ownerAddresses")
        .withIndex("by_owner_id", (q) => q.eq("ownerId", owner.userId))
        .first();

      if (addr !== null) {
        await ctx.db.patch("ownerAddresses", addr._id, {
          locationName: "燕园北门",
        });
      }

      await ctx.db.patch("tasks", seeded.taskId, {
        latitude: 0,
        longitude: 0,
        serviceCategory: "WALKING",
        status: "PENDING_CONFIRM",
      });
      await ctx.db.patch("orders", seeded.orderId, {
        status: "PENDING_CONFIRM",
      });

      const visit = await ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) =>
          q.eq("taskId", seeded.taskId).eq("dayIndex", 1),
        )
        .first();

      if (visit !== null) {
        await ctx.db.patch("taskVisits", visit._id, {
          checkInLat: 0,
          checkInLng: 0,
        });
      }
    });

    const pendingConfirmResp = await http.get("/v1/owner/home", {
      token: owner.token,
    });
    expect(pendingConfirmResp.status).toBe(200);
    expect((pendingConfirmResp.json as { data: unknown }).data).toMatchObject({
      activeTrack: {
        categoryLabel: "上门遛狗",
        homeLatitude: 39.991,
        progressPercent: 90,
        sitterLatitude: 39.992,
        status: "PENDING_CONFIRM",
        statusText: "待你验收",
      },
      area: { name: "燕园北门" },
    });

    const ghost = await createTestUserSession(t, { now });

    await t.run(async (ctx) => {
      await ctx.db.delete("users", ghost.userId);
    });

    await expectConvexError(
      t.query(internal.home.ops.getOwnerHome, {
        now,
        ownerId: ghost.userId,
      }),
      "NOT_FOUND",
    );
  });

  test("buckets HTTP now to 60s, caps active tasks to 20, and omits activeTrack when home or sitter coordinates are unavailable", async () => {
    const baseMinuteMs = Date.UTC(2026, 11, 10, 2, 5, 0);
    vi.setSystemTime(baseMinuteMs + 42_500);
    const t = createTestConvex();
    const http = createTestHttpClient(t);

    const owner = await createTestUserSession(t, {
      now: baseMinuteMs,
      user: { name: "限流首页主人", ownerVerified: true },
    });
    const sitterNoLoc = await createTestUserSession(t, {
      now: baseMinuteMs,
      user: {
        isSitter: true,
        name: "无定位宠护师",
        ownerVerified: true,
        serviceLatitude: null,
        serviceLongitude: null,
      },
    });

    const trackedTaskId = await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);
      let activeTaskId: null | string = null;

      for (let idx = 0; idx < 22; idx += 1) {
        const taskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            bidDeadlineAt: baseMinuteMs + 3_600_000,
            community: `社区${String(idx)}`,
            latitude: idx === 21 ? 0 : 39.99,
            longitude: idx === 21 ? 0 : 116.31,
            serviceDate: "2026-12-11",
            startAt: baseMinuteMs + 86_400_000,
            status: idx === 21 ? "IN_SERVICE" : "BIDDING",
          }),
        );

        if (idx === 21) {
          activeTaskId = taskId;
          const bidId = await ctx.db.insert("bids", {
            message: "已接单",
            priceFen: 8000,
            revision: 0,
            status: "WON",
            studentId: sitterNoLoc.userId,
            taskId,
            updatedAt: baseMinuteMs,
          });
          const orderId = await ctx.db.insert(
            "orders",
            makeOrderDoc(taskId, owner.userId, sitterNoLoc.userId, {
              bidId,
              checkInAt: baseMinuteMs,
              status: "IN_SERVICE",
            }),
          );
          await ctx.db.patch("tasks", taskId, { orderId, winnerBidId: bidId });
        }
      }

      return activeTaskId;
    });

    const resp = await http.get("/v1/owner/home", { token: owner.token });
    expect(resp.status).toBe(200);
    const data = (
      resp.json as {
        data: {
          activeTrack?: {
            checkedInAt?: string;
            homeLatitude: number;
            sitterLatitude: number;
          };
          tasks: { remainingSec: number }[];
        };
      }
    ).data;

    expect(data.tasks).toHaveLength(20);
    expect(data.tasks[0]?.remainingSec).toBe(3600);
    expect(data.activeTrack).toBeUndefined();

    await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);
      const normalizedTaskId =
        trackedTaskId !== null
          ? ctx.db.normalizeId("tasks", trackedTaskId)
          : null;

      if (normalizedTaskId !== null) {
        await ctx.db.patch("tasks", normalizedTaskId, {
          latitude: 39.991,
          longitude: 116.305,
        });
      }
    });

    const missingSitterResp = await http.get("/v1/owner/home", {
      token: owner.token,
    });
    expect(missingSitterResp.status).toBe(200);
    expect(
      (missingSitterResp.json as { data: { activeTrack?: unknown } }).data
        .activeTrack,
    ).toBeUndefined();
  });
});
