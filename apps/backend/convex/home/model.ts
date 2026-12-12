import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { TaskView } from "../orders/model";
import type { OwnerAddressView } from "../users/model";

import {
  communitySummaryValidator,
  getCommunitySummaryData,
} from "../community/model";
import { buildFallbackDailyPetTips } from "../dailyTips/model";
import { haversineDistanceKm, isValidCoord, roundKm } from "../lib/geo";
import { getConfiguredPiiKeySet } from "../lib/piiCrypto";
import { getShanghaiDateString } from "../lib/time";
import { taskStatusValidator } from "../lib/validators";
import {
  ACTIVE_TASK_STATUSES,
  buildTaskView,
  MAX_VISIT_DAYS,
  setIfIso,
  setIfNonEmpty,
  taskViewValidator,
} from "../orders/model";
import schema from "../schema";
import {
  buildPetView,
  buildProfileView,
  getOwnerAddressForUser,
  getUserOrThrow,
  ownerAddressViewValidator,
  petViewValidator,
  profileViewValidator,
} from "../users/model";

const DEFAULT_HOME_LAT = 39.9998;
const DEFAULT_HOME_LNG = 116.3269;

export const dailyPetTipViewValidator = v.object({
  date: v.string(),
  humidityPct: v.number(),
  petId: v.optional(v.string()),
  petName: v.optional(v.string()),
  species: v.string(),
  tags: v.array(v.string()),
  temperatureC: v.number(),
  tip: v.string(),
  title: v.string(),
  weather: v.string(),
});

export const activeServiceTrackViewValidator = v.object({
  categoryLabel: v.string(),
  checkedInAt: v.optional(v.string()),
  distanceKm: v.number(),
  homeLatitude: v.number(),
  homeLongitude: v.number(),
  orderId: v.string(),
  petImage: v.optional(v.string()),
  petName: v.string(),
  progressPercent: v.number(),
  progressStepText: v.string(),
  sitterAvatar: v.string(),
  sitterId: v.id("users"),
  sitterLatitude: v.number(),
  sitterLongitude: v.number(),
  sitterName: v.string(),
  status: taskStatusValidator,
  statusText: v.string(),
  taskId: v.id("tasks"),
});

export const ownerHomeValidator = v.object({
  activeTrack: v.optional(activeServiceTrackViewValidator),
  address: v.optional(ownerAddressViewValidator),
  area: v.object({
    district: v.string(),
    enabled: v.boolean(),
    name: v.string(),
  }),
  community: communitySummaryValidator,
  dailyTip: v.optional(dailyPetTipViewValidator),
  dailyTips: v.optional(v.array(dailyPetTipViewValidator)),
  guarantees: v.array(
    v.object({
      description: v.string(),
      icon: v.string(),
      title: v.string(),
    }),
  ),
  pets: v.array(petViewValidator),
  profile: profileViewValidator,
  steps: v.array(
    v.object({
      description: v.string(),
      icon: v.string(),
      title: v.string(),
    }),
  ),
  tasks: v.array(taskViewValidator),
});

export type DailyPetTipView = Infer<typeof dailyPetTipViewValidator>;
export type OwnerHomeView = Infer<typeof ownerHomeValidator>;

const buildActiveServiceTrack = async (
  ctx: QueryCtx,
  tasks: readonly TaskView[],
  address: null | OwnerAddressView,
): Promise<OwnerHomeView["activeTrack"]> => {
  for (const task of tasks) {
    if (
      (task.status !== "IN_SERVICE" && task.status !== "PENDING_CONFIRM") ||
      task.orderId === undefined ||
      task.winner === undefined
    ) {
      continue;
    }

    const orderId = ctx.db.normalizeId("orders", task.orderId);
    const [taskDoc, sitterDoc, orderDoc, visitDocs] = await Promise.all([
      ctx.db.get("tasks", task.id),
      ctx.db.get("users", task.winner.id),
      orderId !== null ? ctx.db.get("orders", orderId) : Promise.resolve(null),
      ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task.id))
        .order("desc")
        .take(MAX_VISIT_DAYS),
    ]);

    let homeLat = address?.latitude ?? 0;
    let homeLng = address?.longitude ?? 0;

    if (
      taskDoc !== null &&
      taskDoc.latitude !== null &&
      taskDoc.longitude !== null &&
      taskDoc.latitude !== 0 &&
      taskDoc.longitude !== 0
    ) {
      homeLat = taskDoc.latitude;
      homeLng = taskDoc.longitude;
    }

    let sitterLat = sitterDoc?.serviceLatitude ?? 0;
    let sitterLng = sitterDoc?.serviceLongitude ?? 0;

    const visitWithCheckIn = visitDocs.find(
      (visit) => visit.checkInLat !== 0 && visit.checkInLng !== 0,
    );

    if (visitWithCheckIn !== undefined) {
      sitterLat = visitWithCheckIn.checkInLat;
      sitterLng = visitWithCheckIn.checkInLng;
    }

    if (homeLat === 0 || homeLng === 0) {
      homeLat = DEFAULT_HOME_LAT;
      homeLng = DEFAULT_HOME_LNG;
    }

    if (sitterLat === 0 || sitterLng === 0) {
      sitterLat = homeLat + 0.0018;
      sitterLng = homeLng + 0.0021;
    }

    const distanceKm = roundKm(
      haversineDistanceKm(homeLat, homeLng, sitterLat, sitterLng),
    );
    const isPendingConfirm = task.status === "PENDING_CONFIRM";
    const track: NonNullable<OwnerHomeView["activeTrack"]> = {
      categoryLabel:
        task.serviceCategory === "WALKING" ? "上门遛狗" : "上门喂养",
      distanceKm,
      homeLatitude: homeLat,
      homeLongitude: homeLng,
      orderId: task.orderId,
      petName: task.pet.name,
      progressPercent: isPendingConfirm ? 90 : 65,
      progressStepText: isPendingConfirm
        ? "已上传现场照片凭证，等待你确认验收"
        : "宠护师已到场签到，正在按清单照护毛孩子",
      sitterAvatar: task.winner.avatar,
      sitterId: task.winner.id,
      sitterLatitude: sitterLat,
      sitterLongitude: sitterLng,
      sitterName: task.winner.name,
      status: task.status,
      statusText: isPendingConfirm ? "待你验收" : "服务进行中",
      taskId: task.id,
    };

    setIfNonEmpty(track, "petImage", task.pet.image);
    setIfIso(track, "checkedInAt", orderDoc?.checkInAt);

    return track;
  }

  return undefined;
};

export const getOwnerHomeData = async (
  ctx: QueryCtx,
  ownerId: Id<"users">,
  now: number,
): Promise<OwnerHomeView> => {
  const [user, piiKeys] = await Promise.all([
    getUserOrThrow(ctx, ownerId),
    getConfiguredPiiKeySet(),
  ]);

  const db = stream(ctx.db, schema);
  const activeTaskStream = mergedStream(
    ACTIVE_TASK_STATUSES.map((status) =>
      db
        .query("tasks")
        .withIndex("by_status_and_owner_id", (q) =>
          q.eq("status", status).eq("ownerId", ownerId),
        )
        .order("desc"),
    ),
    ["_creationTime"],
  );

  const today = getShanghaiDateString(now);
  const [profile, address, petDocs, taskDocs, community, cachedTipDocs] =
    await Promise.all([
      buildProfileView(ctx, user, now),
      getOwnerAddressForUser(ctx, ownerId),
      ctx.db
        .query("pets")
        .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
        .order("asc")
        .take(100),
      activeTaskStream.take(50),
      getCommunitySummaryData(ctx, ownerId, 2),
      ctx.db
        .query("petDailyTips")
        .withIndex("by_owner_id_and_tip_date", (q) =>
          q.eq("ownerId", ownerId).eq("tipDate", today),
        )
        .take(100),
    ]);

  const [pets, taskViews] = await Promise.all([
    Promise.all(petDocs.map(async (pet) => await buildPetView(ctx, pet))),
    Promise.all(
      taskDocs.map(
        async (task) =>
          await buildTaskView(ctx, task, ownerId, {
            detail: false,
            now,
            ownerView: true,
            piiKeys,
          }),
      ),
    ),
  ]);

  const weatherCoord =
    address !== null && isValidCoord(address.latitude, address.longitude)
      ? { latitude: address.latitude, longitude: address.longitude }
      : null;
  const fallbackTips = buildFallbackDailyPetTips(
    weatherCoord,
    pets.map((pet) => ({
      id: pet.id,
      name: pet.name,
      species: pet.species,
    })),
    now,
  );
  const cachedByPetId = new Map<string, DailyPetTipView>();

  for (const row of cachedTipDocs) {
    cachedByPetId.set(row.petId, {
      date: row.tipDate,
      humidityPct: row.humidityPct,
      petId: row.petId,
      petName: row.petName,
      species: row.species,
      tags: [...row.tags],
      temperatureC: row.temperatureC,
      tip: row.tip,
      title: row.title,
      weather: row.weather,
    });
  }

  const dailyTips: DailyPetTipView[] = fallbackTips.tips.map((item) => {
    const cached = cachedByPetId.get(item.petId);

    if (cached !== undefined) {
      return cached;
    }

    const mapped: DailyPetTipView = {
      date: item.date,
      humidityPct: item.humidityPct,
      species: item.species,
      tags: [...item.tags],
      temperatureC: item.temperatureC,
      tip: item.tip,
      title: item.title,
      weather: item.weather,
    };

    setIfNonEmpty(mapped, "petId", item.petId);
    setIfNonEmpty(mapped, "petName", item.petName);

    return mapped;
  });

  const activeTrack = await buildActiveServiceTrack(ctx, taskViews, address);
  const areaName =
    address !== null ? address.locationName.trim() || address.community : "";
  const home: OwnerHomeView = {
    area: {
      district: "",
      enabled: true,
      name: areaName,
    },
    community,
    dailyTip: dailyTips[0],
    dailyTips,
    guarantees: [
      {
        description: "每位宠护师均通过实名核验，真实评分与评价公开透明",
        icon: "shield",
        title: "18+ 实名与口碑核验",
      },
      {
        description: "匹配阶段仅算距离，确认预约后才短期展示门牌",
        icon: "eye",
        title: "成交前隐藏详细门牌",
      },
      {
        description: "服务验收后结算，遇异常可一键冻结并由客服介入",
        icon: "snow",
        title: "资金托管与异常冻结",
      },
    ],
    pets,
    profile,
    steps: [
      {
        description: "5km→10km 智能匹配",
        icon: "bid",
        title: "选择宠护师",
      },
      {
        description: "设时段与照护清单",
        icon: "edit",
        title: "预约下单",
      },
      {
        description: "微信托管保障",
        icon: "pay",
        title: "资金托管",
      },
      {
        description: "实时定位与照片",
        icon: "camera",
        title: "凭证验收",
      },
    ],
    tasks: taskViews,
  };

  if (address !== null) {
    home.address = address;
  }

  if (activeTrack !== undefined) {
    home.activeTrack = activeTrack;
  }

  return home;
};
