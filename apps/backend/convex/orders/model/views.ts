import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";
import type {
  BidView,
  FulfillmentProofView,
  MetaView,
  OrderView,
  PetSnapshotView,
  SettlementView,
  StudentView,
  TaskView,
  TaskVisitView,
} from "./validators";

import { haversineDistanceKm, isValidCoord, roundKm } from "../../lib/geo";
import { decryptPii } from "../../lib/piiCrypto";
import { formatShanghaiDateOption, toIsoString } from "../../lib/time";
import { bidsByTaskAggregate } from "../../lib/triggers";
import {
  computeOrderPricing,
  formatDisputeView,
} from "../../marketplace/model";
import { formatRefundView } from "../../payments/model";
import { resolveMediaUrl, resolveMediaUrls } from "../../uploads/model";
import {
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  computeSitterBadges,
  DAY_MS,
  DEFAULT_SERVICE_AREAS,
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  FEE_RATE_BASIS_POINTS,
  FEEDING_SERVICE_TYPES,
  getEffectiveStudentFields,
  getMinServiceDurationSeconds,
  HIDDEN_ADDRESS_ORDER_STATUSES,
  isStrictFulfillment,
  MAX_VISIT_DAYS,
  ORDER_TO_TASK_STATUS,
  PAYMENT_TIMEOUT_MINUTES,
  PII_SCOPE_TASK_ADDRESS,
  PII_SCOPE_TASK_LOCATION,
  setIfIso,
  setIfNonEmpty,
  setIfNonEmptyList,
  setIfNonZero,
  setIfPositive,
  studentVerificationLabel,
  TIME_WINDOWS,
} from "./constants";

type StoredPetSnapshot = NonNullable<Doc<"tasks">["petSnapshotObj"]>;

export const buildMeta = (now: number): MetaView => {
  const days: MetaView["days"] = [];

  for (let offset = 1; offset <= 5; offset += 1) {
    const option = formatShanghaiDateOption(now + offset * DAY_MS);

    days.push({
      label: `${option.label} ${option.weekday}`,
      value: option.date,
    });
  }

  return {
    budgetMaxFen: BUDGET_MAX_FEN,
    budgetMinFen: BUDGET_MIN_FEN,
    communities: [...DEFAULT_SERVICE_AREAS],
    days,
    deadlines: [
      { label: "15分钟", minutes: 15 },
      { label: "30分钟", minutes: 30 },
      { label: "60分钟", minutes: 60 },
      { label: "2小时", minutes: 120 },
    ],
    feeRateBasisPoints: FEE_RATE_BASIS_POINTS,
    paymentTimeoutMinutes: PAYMENT_TIMEOUT_MINUTES,
    serviceTypes: [...FEEDING_SERVICE_TYPES],
    timeWindows: [...TIME_WINDOWS],
  };
};

export const sanitizeTaskViewForSitter = (view: TaskView): TaskView => {
  const sanitized: TaskView = {
    ...view,
    rated: false,
  };

  if (sanitized.order !== undefined) {
    sanitized.order = {
      ...sanitized.order,
      ratingStars: 0,
    };
  }

  if (sanitized.winner !== undefined) {
    sanitized.winner = {
      ...sanitized.winner,
      rating: 0,
    };
  }

  if (sanitized.targetSitter !== undefined) {
    sanitized.targetSitter = {
      ...sanitized.targetSitter,
      rating: 0,
    };
  }

  if (sanitized.myBid !== undefined) {
    sanitized.myBid = {
      ...sanitized.myBid,
      student: {
        ...sanitized.myBid.student,
        rating: 0,
      },
    };
  }

  return sanitized;
};

const buildStudentView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
  taskCoord?: { latitude: null | number; longitude: null | number },
): Promise<StudentView> => {
  const avatar = await resolveMediaUrl(
    ctx,
    user.avatarStorageId,
    user.avatarUrl,
  );
  let distanceKm = 0;

  if (
    taskCoord !== undefined &&
    taskCoord.latitude !== null &&
    taskCoord.longitude !== null &&
    user.serviceLatitude !== null &&
    user.serviceLongitude !== null &&
    isValidCoord(taskCoord.latitude, taskCoord.longitude) &&
    isValidCoord(user.serviceLatitude, user.serviceLongitude)
  ) {
    distanceKm = roundKm(
      haversineDistanceKm(
        taskCoord.latitude,
        taskCoord.longitude,
        user.serviceLatitude,
        user.serviceLongitude,
      ),
    );
  }

  const badges = computeSitterBadges(user, now);
  const effectiveStudent = getEffectiveStudentFields(user, now);
  const earlyBirdRemaining =
    user.earlyBird && user.earlyBirdQuota > user.earlyBirdUsed
      ? user.earlyBirdQuota - user.earlyBirdUsed
      : 0;
  const view: StudentView = {
    acceptedCategories: [...effectiveAcceptedCategories(user)],
    avatar,
    distanceKm,
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    id: user._id,
    intro: user.intro,
    locationEnabled:
      user.serviceLatitude !== null &&
      user.serviceLongitude !== null &&
      isValidCoord(user.serviceLatitude, user.serviceLongitude),
    maxDogWeightKg: effectiveMaxDogWeight(user),
    name: user.name,
    rating: user.rating,
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    verification: studentVerificationLabel(user, now),
    verificationStatus: effectiveStudent.studentStatus,
    verified: effectiveStudent.studentVerified,
  };

  setIfNonEmptyList(view, "badges", badges);
  setIfPositive(view, "earlyBirdRemaining", earlyBirdRemaining);
  setIfIso(view, "verificationExpiresAt", user.verificationExpiresAt);

  return view;
};

const buildBidView = async (
  ctx: MutationCtx | QueryCtx,
  bid: Doc<"bids">,
  task: Doc<"tasks">,
  now: number,
): Promise<BidView | null> => {
  const studentDoc = await ctx.db.get("users", bid.studentId);

  if (studentDoc === null) {
    return null;
  }

  const [student, pricing] = await Promise.all([
    buildStudentView(ctx, studentDoc, now, {
      latitude: task.latitude,
      longitude: task.longitude,
    }),
    bid.priceFen > 0
      ? computeOrderPricing(ctx, {
          baseAmountFen: bid.priceFen,
          ownerId: task.ownerId,
          serviceCategory: task.serviceCategory,
          sitterId: bid.studentId,
        })
      : Promise.resolve(undefined),
  ]);

  return {
    createdAt: toIsoString(bid._creationTime),
    id: bid._id,
    message: bid.message,
    priceFen: bid.priceFen,
    ...(pricing !== undefined ? { pricing } : {}),
    revision: bid.revision,
    status: bid.status,
    student,
    taskId: bid.taskId,
  };
};

const loadBidViewById = async (
  ctx: MutationCtx | QueryCtx,
  bidId: Id<"bids">,
  task: Doc<"tasks">,
  now: number,
): Promise<BidView | null> => {
  const bidDoc = await ctx.db.get("bids", bidId);

  return bidDoc !== null ? await buildBidView(ctx, bidDoc, task, now) : null;
};

const buildOrderView = async (
  ctx: MutationCtx | QueryCtx,
  order: Doc<"orders">,
): Promise<OrderView> => {
  const latestPayment = await ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
    .order("desc")
    .first();

  const view: OrderView = {
    amountFen: order.amountFen,
    baseAmountFen: order.baseAmountFen,
    bidId: order.bidId ?? "",
    createdAt: toIsoString(order._creationTime),
    feeFen: order.feeFen,
    id: order._id,
    ownerFeeFen: order.ownerFeeFen,
    ownerId: order.ownerId,
    serviceCategory: order.serviceCategory,
    sitterFeeFen: order.sitterFeeFen,
    status: order.status,
    studentFen: order.studentFen,
    studentId: order.studentId,
    taskId: order.taskId,
    version: order.version ?? 1,
  };

  if (order.pricingSnapshot !== undefined) {
    view.feeRuleSnapshot = JSON.stringify(order.pricingSnapshot);
  }

  setIfNonEmpty(view, "paymentKey", order.paymentKey);

  if (latestPayment !== null) {
    view.paymentStatus = latestPayment.status;
    view.outTradeNo = latestPayment.outTradeNo;
  }

  setIfIso(view, "paidAt", order.paidAt);
  setIfIso(view, "checkInAt", order.checkInAt);
  setIfIso(view, "completedAt", order.completedAt);
  setIfIso(view, "confirmedAt", order.confirmedAt);
  setIfPositive(view, "ratingStars", order.ratingStars);

  return view;
};

const buildSettlementView = (
  record: Doc<"settlementRecords">,
): SettlementView => {
  const view: SettlementView = {
    baseAmountFen: record.baseAmountFen,
    channel: record.channel,
    createdAt: toIsoString(record._creationTime),
    id: record._id,
    orderId: record.orderId,
    outOrderNo: record.outOrderNo,
    ownerFeeFen: record.ownerFeeFen,
    ownerPayFen: record.ownerPayFen,
    platformRevenueFen: record.platformRevenueFen,
    sitterFeeFen: record.sitterFeeFen,
    sitterId: record.sitterId,
    sitterPayoutFen: record.sitterPayoutFen,
    status: record.status,
    taskId: record.taskId,
    updatedAt: toIsoString(record.updatedAt),
    version: record.version ?? 1,
  };

  setIfNonEmpty(view, "channelOrderId", record.channelOrderId);
  setIfNonEmpty(view, "holdReason", record.holdReason);
  setIfNonEmpty(view, "lastError", record.lastError);
  setIfIso(view, "eligibleAt", record.eligibleAt);
  setIfIso(view, "settledAt", record.settledAt);

  return view;
};

const buildTaskVisitView = async (
  ctx: MutationCtx | QueryCtx,
  visit: Doc<"taskVisits">,
  now: number,
): Promise<TaskVisitView> => {
  const [arrivePhoto, leavePhoto, photos] = await Promise.all([
    resolveMediaUrl(ctx, visit.arrivePhotoStorageId, visit.arrivePhotoUrl),
    resolveMediaUrl(ctx, visit.leavePhotoStorageId, visit.leavePhotoUrl),
    resolveMediaUrls(ctx, visit.photoStorageIds, visit.photoUrls),
  ]);
  let durationSeconds = visit.durationSeconds;

  if (durationSeconds <= 0 && visit.checkInAt !== null) {
    if (visit.completedAt !== null && visit.completedAt > visit.checkInAt) {
      durationSeconds = Math.floor(
        (visit.completedAt - visit.checkInAt) / 1000,
      );
    } else if (visit.status === "IN_SERVICE" && now > visit.checkInAt) {
      durationSeconds = Math.floor((now - visit.checkInAt) / 1000);
    }
  }

  const view: TaskVisitView = {
    dayIndex: visit.dayIndex,
    id: visit._id,
    status: visit.status,
    taskId: visit.taskId,
    timeWindow: visit.timeWindow,
    visitDate: visit.visitDate,
  };

  setIfPositive(view, "arriveDistanceM", visit.arriveDistanceM);
  setIfNonEmpty(view, "arrivePhoto", arrivePhoto);
  setIfNonEmpty(view, "orderId", visit.orderId ?? undefined);
  setIfIso(view, "checkInAt", visit.checkInAt);
  setIfNonZero(view, "checkInLat", visit.checkInLat);
  setIfNonZero(view, "checkInLng", visit.checkInLng);
  setIfIso(view, "completedAt", visit.completedAt);
  setIfPositive(view, "durationSeconds", durationSeconds);
  setIfPositive(view, "leaveDistanceM", visit.leaveDistanceM);
  setIfNonEmpty(view, "leavePhoto", leavePhoto);
  setIfNonEmptyList(view, "photos", photos);
  setIfNonEmptyList(view, "checklistDone", visit.checklistDone);
  setIfNonEmpty(view, "notes", visit.notes);

  return view;
};

const buildFulfillmentProofView = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  order: Doc<"orders"> | null,
  visitDay1: Doc<"taskVisits"> | null,
  taskPhotos: string[],
  now: number,
): Promise<FulfillmentProofView> => {
  const arrivedAtMs = visitDay1?.checkInAt ?? order?.checkInAt ?? null;
  const leftAtMs = visitDay1?.completedAt ?? order?.completedAt ?? null;
  let durationSeconds = visitDay1?.durationSeconds ?? 0;

  if (durationSeconds <= 0 && arrivedAtMs !== null) {
    if (leftAtMs !== null && leftAtMs > arrivedAtMs) {
      durationSeconds = Math.floor((leftAtMs - arrivedAtMs) / 1000);
    } else if (task.status === "IN_SERVICE" && now > arrivedAtMs) {
      durationSeconds = Math.floor((now - arrivedAtMs) / 1000);
    }
  }

  const [arrivePhoto, leavePhoto, visitPhotos] = await Promise.all([
    visitDay1 !== null
      ? resolveMediaUrl(
          ctx,
          visitDay1.arrivePhotoStorageId,
          visitDay1.arrivePhotoUrl,
        )
      : Promise.resolve(""),
    visitDay1 !== null
      ? resolveMediaUrl(
          ctx,
          visitDay1.leavePhotoStorageId,
          visitDay1.leavePhotoUrl,
        )
      : Promise.resolve(""),
    visitDay1 !== null
      ? resolveMediaUrls(ctx, visitDay1.photoStorageIds, visitDay1.photoUrls)
      : Promise.resolve([]),
  ]);

  const proof: FulfillmentProofView = {
    arriveDistanceM: visitDay1?.arriveDistanceM ?? 0,
    checklistDone: visitDay1?.checklistDone ?? [],
    durationSeconds,
    leaveDistanceM: visitDay1?.leaveDistanceM ?? 0,
    minDurationSeconds: getMinServiceDurationSeconds(
      task.serviceCategory,
      task.walkDurationMin ?? 0,
    ),
    processPhotos: visitPhotos.length > 0 ? visitPhotos : taskPhotos,
    strictVerified: isStrictFulfillment(),
  };

  setIfIso(proof, "arrivedAt", arrivedAtMs);
  setIfNonEmpty(proof, "arrivePhoto", arrivePhoto);
  setIfIso(proof, "leftAt", leftAtMs);
  setIfNonEmpty(proof, "leavePhoto", leavePhoto);

  return proof;
};

const hydrateSinglePetSnapshot = async (
  ctx: MutationCtx | QueryCtx,
  snap: StoredPetSnapshot,
): Promise<PetSnapshotView> => {
  const image = await resolveMediaUrl(ctx, snap.imageStorageId, snap.imageUrl);

  return {
    age: snap.age,
    breed: snap.breed,
    flags: [...snap.flags],
    id: snap.id,
    image,
    name: snap.name,
    note: snap.note,
    species: snap.species,
  };
};

const hydratePetSnapshots = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
): Promise<{ pet: PetSnapshotView; pets: PetSnapshotView[] }> => {
  const rawSnapshots =
    task.petsSnapshot !== undefined && task.petsSnapshot.length > 0
      ? task.petsSnapshot
      : task.petSnapshotObj !== undefined
        ? [task.petSnapshotObj]
        : [];
  const [firstRaw, ...restRaw] = rawSnapshots;

  if (firstRaw !== undefined) {
    const [pet, ...restPets] = await Promise.all([
      hydrateSinglePetSnapshot(ctx, firstRaw),
      ...restRaw.map(async (snap) => await hydrateSinglePetSnapshot(ctx, snap)),
    ]);

    return { pet, pets: [pet, ...restPets] };
  }

  const fallbackPet: PetSnapshotView = {
    age: "",
    breed: "",
    flags: [],
    id: task.petId ?? "",
    image: "",
    name: task.petSnapshot,
    note: "",
    species: "",
  };

  return { pet: fallbackPet, pets: [fallbackPet] };
};

export const buildTaskView = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  viewerId: Id<"users">,
  options: {
    detail: boolean;
    now: number;
    ownerView: boolean;
    piiKeys: null | PiiKeySet;
    viewOrderId?: Id<"orders"> | null;
  },
): Promise<TaskView> => {
  const { detail, now, ownerView, piiKeys } = options;
  const targetOrderId =
    options.viewOrderId !== undefined ? options.viewOrderId : task.orderId;

  const [petData, orderDoc, activeBidCount] = await Promise.all([
    hydratePetSnapshots(ctx, task),
    targetOrderId !== null
      ? ctx.db.get("orders", targetOrderId)
      : Promise.resolve(null),
    bidsByTaskAggregate.count(ctx, {
      namespace: `${task._id}:ACTIVE`,
    }),
  ]);

  const order =
    orderDoc !== null && orderDoc.taskId === task._id ? orderDoc : null;
  const participant =
    ownerView || (order !== null && order.studentId === viewerId);
  const serviceDateText =
    task.serviceDateText !== undefined && task.serviceDateText.length > 0
      ? task.serviceDateText
      : (() => {
          const option = formatShanghaiDateOption(task.startAt);

          return `${option.label} ${option.weekday}`;
        })();
  const services = task.services ?? [];
  const checklist = task.checklist ?? [...services];

  const view: TaskView = {
    addressMasked: task.addressMasked,
    bidCount: activeBidCount,
    bidDeadlineAt: toIsoString(task.bidDeadlineAt),
    budgetFen: task.budgetFen,
    checklist: [...checklist],
    community: task.community,
    createdAt: toIsoString(task._creationTime),
    distanceKm: 0,
    id: task._id,
    mode: task.mode,
    note: task.note,
    ownerId: task.ownerId,
    payRemainingSec:
      task.payDeadlineAt !== null &&
      task.payDeadlineAt !== undefined &&
      task.payDeadlineAt > now
        ? Math.floor((task.payDeadlineAt - now) / 1000)
        : 0,
    pet: petData.pet,
    pets: petData.pets,
    photos: [],
    priceFen: 0,
    rated: task.rated ?? false,
    remainingSec:
      task.bidDeadlineAt > now
        ? Math.floor((task.bidDeadlineAt - now) / 1000)
        : 0,
    serviceCategory: task.serviceCategory,
    serviceDate: task.serviceDate,
    serviceDateText,
    services: [...services],
    startAt: toIsoString(task.startAt),
    status: task.status,
    timeWindow: task.timeWindow,
    version: task.version ?? 1,
    visitDays: task.visitDays >= 1 ? task.visitDays : 1,
  };

  setIfPositive(view, "walkDurationMinutes", task.walkDurationMin);
  setIfPositive(view, "dogWeightKg", task.dogWeightKg);
  setIfNonEmpty(view, "targetSitterId", task.targetSitterId ?? undefined);
  setIfIso(view, "payDeadlineAt", task.payDeadlineAt);

  if (
    task.mode === "direct" &&
    task.targetSitterId !== null &&
    task.targetSitterId !== undefined
  ) {
    const targetSitterDoc = await ctx.db.get("users", task.targetSitterId);

    if (targetSitterDoc !== null) {
      view.targetSitter = await buildStudentView(ctx, targetSitterDoc, now, {
        latitude: task.latitude,
        longitude: task.longitude,
      });
    }
  }

  const canSeeAddress =
    ownerView ||
    (order !== null &&
      order.studentId === viewerId &&
      !HIDDEN_ADDRESS_ORDER_STATUSES.has(order.status));

  if (canSeeAddress) {
    const [addressDetail, locationName] = await Promise.all([
      decryptPii(PII_SCOPE_TASK_ADDRESS, task.addressDetail ?? "", piiKeys),
      decryptPii(PII_SCOPE_TASK_LOCATION, task.locationName ?? "", piiKeys),
    ]);

    setIfNonEmpty(view, "addressDetail", addressDetail);
    setIfNonEmpty(view, "locationName", locationName);
  }

  if (participant) {
    view.priceFen = task.priceFen;
    setIfNonEmpty(view, "winnerBidId", task.winnerBidId ?? undefined);
    setIfNonEmpty(view, "orderId", task.orderId ?? undefined);

    view.photos = await resolveMediaUrls(
      ctx,
      task.photoStorageIds ?? [],
      task.photoUrls ?? [],
    );

    if (detail) {
      const visitDocs = await ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))
        .order("asc")
        .take(MAX_VISIT_DAYS);

      view.visits = await Promise.all(
        visitDocs.map(
          async (visit) => await buildTaskVisitView(ctx, visit, now),
        ),
      );

      const focusVisit =
        visitDocs.find((visit) => visit.status === "IN_SERVICE") ??
        [...visitDocs]
          .reverse()
          .find((visit) => visit.status === "COMPLETED") ??
        visitDocs.find((visit) => visit.status === "PENDING") ??
        null;

      view.fulfillment = await buildFulfillmentProofView(
        ctx,
        task,
        order,
        focusVisit,
        view.photos,
        now,
      );
    }
  }

  if (order !== null && participant) {
    const [orderView, latestRefund] = await Promise.all([
      buildOrderView(ctx, order),
      ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
        .order("desc")
        .first(),
    ]);

    view.order = orderView;

    if (latestRefund !== null) {
      view.refund = formatRefundView(latestRefund);
    }

    if (detail) {
      const [settlementDoc, latestDispute] = await Promise.all([
        ctx.db
          .query("settlementRecords")
          .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
          .first(),
        ctx.db
          .query("disputes")
          .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
          .order("desc")
          .first(),
      ]);

      if (settlementDoc !== null) {
        view.settlement = buildSettlementView(settlementDoc);
      }

      if (latestDispute !== null) {
        view.dispute = await formatDisputeView(ctx, latestDispute);
      }

      if (order.pricingSnapshot !== undefined) {
        view.pricing = order.pricingSnapshot;
      }
    }
  }

  let winnerStudent: StudentView | undefined;

  if (ownerView && detail) {
    const bidDocs = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_price_fen", (q) => q.eq("taskId", task._id))
      .order("asc")
      .take(100);
    const hydratedBids = await Promise.all(
      bidDocs.map(async (bid) => await buildBidView(ctx, bid, task, now)),
    );
    const bids = hydratedBids.filter((item): item is BidView => item !== null);

    view.bids = bids;

    if (task.winnerBidId !== null && task.winnerBidId !== undefined) {
      winnerStudent = bids.find(
        (item) => item.id === task.winnerBidId,
      )?.student;
    }

    if (
      view.pricing === undefined &&
      task.mode === "direct" &&
      task.targetSitterId !== null &&
      task.targetSitterId !== undefined &&
      task.budgetFen > 0
    ) {
      view.pricing = await computeOrderPricing(ctx, {
        baseAmountFen: task.budgetFen,
        ownerId: task.ownerId,
        serviceCategory: task.serviceCategory,
        sitterId: task.targetSitterId,
      });
    }
  } else if (!ownerView) {
    const myBidDoc = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_student_id", (q) =>
        q.eq("taskId", task._id).eq("studentId", viewerId),
      )
      .first();

    if (myBidDoc !== null) {
      const myBid = await buildBidView(ctx, myBidDoc, task, now);

      if (myBid !== null) {
        view.myBid = myBid;
      }
    }

    if (view.pricing === undefined) {
      const baseAmountFen = view.myBid?.priceFen ?? task.budgetFen;

      if (baseAmountFen > 0) {
        view.pricing =
          view.myBid?.pricing ??
          (await computeOrderPricing(ctx, {
            baseAmountFen,
            ownerId: task.ownerId,
            serviceCategory: task.serviceCategory,
            sitterId: viewerId,
          }));
      }
    }
  }

  if (
    participant &&
    winnerStudent === undefined &&
    task.winnerBidId !== null &&
    task.winnerBidId !== undefined
  ) {
    const winnerBid =
      view.myBid !== undefined && view.myBid.id === task.winnerBidId
        ? view.myBid
        : await loadBidViewById(ctx, task.winnerBidId, task, now);

    winnerStudent = winnerBid?.student;
  }

  if (winnerStudent !== undefined) {
    view.winner = { ...winnerStudent };
  }

  if (participant && order !== null && order._id !== task.orderId) {
    view.status = ORDER_TO_TASK_STATUS[order.status];
    view.priceFen = order.amountFen;
    view.orderId = order._id;
    setIfNonEmpty(view, "winnerBidId", order.bidId);
    view.payRemainingSec = 0;

    const studentDoc = await ctx.db.get("users", order.studentId);

    if (studentDoc !== null) {
      view.winner = await buildStudentView(ctx, studentDoc, now, {
        latitude: task.latitude,
        longitude: task.longitude,
      });
    }
  }

  return view;
};
