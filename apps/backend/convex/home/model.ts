import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { TaskView } from "../orders/model";
import type { OwnerAddressView } from "../users/model";

import {
  communitySummaryValidator,
  getCommunitySummaryData,
} from "../community/model";
import {
  dailyPetTipViewValidator,
  getDailyPetTipsForOwner,
} from "../dailyTips/model";
import { haversineDistanceKm, isValidCoord, roundKm } from "../lib/geo";
import { getConfiguredPiiKeySet } from "../lib/piiCrypto";
import { taskStatusValidator } from "../lib/validators";
import {
  ACTIVE_TASK_STATUSES,
  buildTaskView,
  MAX_VISIT_DAYS,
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

const HOME_MAX_ACTIVE_TASKS = 20;

const setIfNonEmpty = <K extends string>(
  target: Partial<Record<K, string>>,
  key: K,
  value: string | undefined,
): void => {
  if (value !== undefined && value.length > 0) {
    target[key] = value;
  }
};

const homeCardItemValidator = v.object({
  description: v.string(),
  icon: v.string(),
  title: v.string(),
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
  guarantees: v.array(homeCardItemValidator),
  pets: v.array(petViewValidator),
  profile: profileViewValidator,
  steps: v.array(homeCardItemValidator),
  tasks: v.array(taskViewValidator),
});

export type OwnerHomeView = Infer<typeof ownerHomeValidator>;

const HOME_GUARANTEES: readonly Infer<typeof homeCardItemValidator>[] = [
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
];

const HOME_STEPS: readonly Infer<typeof homeCardItemValidator>[] = [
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
];

const buildActiveServiceTrack = async (
  ctx: QueryCtx,
  taskEntries: readonly { doc: Doc<"tasks">; view: TaskView }[],
  address: null | OwnerAddressView,
): Promise<OwnerHomeView["activeTrack"]> => {
  for (const { doc: taskDoc, view: task } of taskEntries) {
    if (
      (task.status !== "IN_SERVICE" && task.status !== "PENDING_CONFIRM") ||
      task.orderId === undefined ||
      task.winner === undefined
    ) {
      continue;
    }

    let homeLat = address?.latitude ?? 0;
    let homeLng = address?.longitude ?? 0;

    if (
      taskDoc.latitude !== null &&
      taskDoc.longitude !== null &&
      isValidCoord(taskDoc.latitude, taskDoc.longitude)
    ) {
      homeLat = taskDoc.latitude;
      homeLng = taskDoc.longitude;
    }

    if (!isValidCoord(homeLat, homeLng)) {
      continue;
    }

    const visitDocs = await ctx.db
      .query("taskVisits")
      .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task.id))
      .order("desc")
      .take(MAX_VISIT_DAYS);

    const visitWithCheckIn = visitDocs.find((visit) =>
      isValidCoord(visit.checkInLat, visit.checkInLng),
    );

    let sitterLat = 0;
    let sitterLng = 0;

    if (visitWithCheckIn !== undefined) {
      sitterLat = visitWithCheckIn.checkInLat;
      sitterLng = visitWithCheckIn.checkInLng;
    } else if (task.winner.locationEnabled) {
      const sitterDoc = await ctx.db.get("users", task.winner.id);
      sitterLat = sitterDoc?.serviceLatitude ?? 0;
      sitterLng = sitterDoc?.serviceLongitude ?? 0;
    }

    if (!isValidCoord(sitterLat, sitterLng)) {
      continue;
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
    setIfNonEmpty(track, "checkedInAt", task.order?.checkInAt);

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

  const [profile, address, petDocs, taskDocs, community] = await Promise.all([
    buildProfileView(ctx, user, now),
    getOwnerAddressForUser(ctx, ownerId, {
      piiKeys,
      skipUserCheck: true,
    }),
    ctx.db
      .query("pets")
      .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
      .order("asc")
      .take(100),
    activeTaskStream.take(HOME_MAX_ACTIVE_TASKS),
    getCommunitySummaryData(ctx, ownerId, 2),
  ]);

  const weatherCoord =
    address !== null && isValidCoord(address.latitude, address.longitude)
      ? { latitude: address.latitude, longitude: address.longitude }
      : null;

  const [pets, taskEntries, dailyTips] = await Promise.all([
    Promise.all(petDocs.map(async (pet) => await buildPetView(ctx, pet))),
    Promise.all(
      taskDocs.map(async (doc) => ({
        doc,
        view: await buildTaskView(ctx, doc, ownerId, {
          detail: false,
          now,
          ownerView: true,
          piiKeys,
        }),
      })),
    ),
    getDailyPetTipsForOwner(ctx, {
      address: weatherCoord,
      now,
      ownerId,
      pets: petDocs.map((pet) => ({
        id: pet._id,
        name: pet.name,
        species: pet.species,
      })),
    }),
  ]);

  const activeTrack = await buildActiveServiceTrack(ctx, taskEntries, address);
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
    guarantees: [...HOME_GUARANTEES],
    pets,
    profile,
    steps: [...HOME_STEPS],
    tasks: taskEntries.map((entry) => entry.view),
  };

  if (address !== null) {
    home.address = address;
  }

  if (activeTrack !== undefined) {
    home.activeTrack = activeTrack;
  }

  return home;
};
