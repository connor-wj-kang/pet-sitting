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

import { batchGetById } from "../../lib/db";
import { decryptPii } from "../../lib/piiCrypto";
import { formatShanghaiDateOption, toIsoString } from "../../lib/time";
import { bidsByTaskAggregate } from "../../lib/triggers";
import {
  computeOrderPricing,
  formatDisputeView,
} from "../../marketplace/model";
import { formatRefundView } from "../../payments/model";
import { resolveMediaUrl, resolveMediaUrls } from "../../uploads/model";
import { buildStudentView } from "../../users/model";
import {
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  DAY_MS,
  DEFAULT_SERVICE_AREAS,
  FEE_RATE_BASIS_POINTS,
  FEEDING_SERVICE_TYPES,
  getMinServiceDurationSeconds,
  HIDDEN_ADDRESS_ORDER_STATUSES,
  isStrictFulfillment,
  MAX_VISIT_DAYS,
  ORDER_TO_TASK_STATUS,
  PAYMENT_TIMEOUT_MINUTES,
  PII_SCOPE_TASK_ADDRESS,
  PII_SCOPE_TASK_LOCATION,
  TIME_WINDOWS,
} from "./constants";

type StoredPetSnapshot = NonNullable<Doc<"tasks">["petSnapshotObj"]>;

type TaskViewOptions = {
  detail: boolean;
  now: number;
  ownerView: boolean;
  piiKeys: null | PiiKeySet;
  viewOrderId?: Id<"orders"> | null;
};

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
  return {
    ...view,
    ...(view.myBid !== undefined
      ? {
          myBid: {
            ...view.myBid,
            student: {
              ...view.myBid.student,
              rating: 0,
            },
          },
        }
      : {}),
    ...(view.order !== undefined
      ? {
          order: {
            ...view.order,
            ratingStars: 0,
          },
        }
      : {}),
    rated: false,
    ...(view.targetSitter !== undefined
      ? {
          targetSitter: {
            ...view.targetSitter,
            rating: 0,
          },
        }
      : {}),
    ...(view.winner !== undefined
      ? {
          winner: {
            ...view.winner,
            rating: 0,
          },
        }
      : {}),
  };
};

const buildTaskStudentView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  task: Pick<Doc<"tasks">, "latitude" | "longitude">,
  now: number,
): Promise<StudentView> => {
  return await buildStudentView(ctx, user, now, {
    includeVerificationNote: false,
    taskCoord: {
      latitude: task.latitude,
      longitude: task.longitude,
    },
  });
};

const buildBidView = async (
  ctx: MutationCtx | QueryCtx,
  bid: Doc<"bids">,
  task: Doc<"tasks">,
  now: number,
  preloadedStudent?: Doc<"users">,
): Promise<BidView | null> => {
  const studentDoc =
    preloadedStudent ?? (await ctx.db.get("users", bid.studentId));

  if (studentDoc === null) {
    return null;
  }

  const [student, pricing] = await Promise.all([
    buildTaskStudentView(ctx, studentDoc, task, now),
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

const buildOrderView = (
  order: Doc<"orders">,
  latestPayment: Doc<"payments"> | null,
): OrderView => {
  return {
    amountFen: order.amountFen,
    baseAmountFen: order.baseAmountFen,
    bidId: order.bidId ?? "",
    ...(order.checkInAt !== null
      ? { checkInAt: toIsoString(order.checkInAt) }
      : {}),
    ...(order.completedAt !== null
      ? { completedAt: toIsoString(order.completedAt) }
      : {}),
    ...(order.confirmedAt !== null
      ? { confirmedAt: toIsoString(order.confirmedAt) }
      : {}),
    createdAt: toIsoString(order._creationTime),
    feeFen: order.feeFen,
    ...(order.pricingSnapshot !== undefined
      ? { feeRuleSnapshot: JSON.stringify(order.pricingSnapshot) }
      : {}),
    id: order._id,
    ...(latestPayment !== null ? { outTradeNo: latestPayment.outTradeNo } : {}),
    ownerFeeFen: order.ownerFeeFen,
    ownerId: order.ownerId,
    ...(order.paidAt !== null ? { paidAt: toIsoString(order.paidAt) } : {}),
    ...(order.paymentKey !== undefined && order.paymentKey.length > 0
      ? { paymentKey: order.paymentKey }
      : {}),
    ...(latestPayment !== null ? { paymentStatus: latestPayment.status } : {}),
    ...(order.ratingStars !== null && order.ratingStars > 0
      ? { ratingStars: order.ratingStars }
      : {}),
    serviceCategory: order.serviceCategory,
    sitterFeeFen: order.sitterFeeFen,
    status: order.status,
    studentFen: order.studentFen,
    studentId: order.studentId,
    taskId: order.taskId,
    version: order.version ?? 1,
  };
};

const buildSettlementView = (
  record: Doc<"settlementRecords">,
): SettlementView => {
  return {
    baseAmountFen: record.baseAmountFen,
    channel: record.channel,
    ...(record.channelOrderId.length > 0
      ? { channelOrderId: record.channelOrderId }
      : {}),
    createdAt: toIsoString(record._creationTime),
    ...(record.eligibleAt !== null
      ? { eligibleAt: toIsoString(record.eligibleAt) }
      : {}),
    ...(record.holdReason.length > 0 ? { holdReason: record.holdReason } : {}),
    id: record._id,
    ...(record.lastError.length > 0 ? { lastError: record.lastError } : {}),
    orderId: record.orderId,
    outOrderNo: record.outOrderNo,
    ownerFeeFen: record.ownerFeeFen,
    ownerPayFen: record.ownerPayFen,
    platformRevenueFen: record.platformRevenueFen,
    ...(record.settledAt !== null
      ? { settledAt: toIsoString(record.settledAt) }
      : {}),
    sitterFeeFen: record.sitterFeeFen,
    sitterId: record.sitterId,
    sitterPayoutFen: record.sitterPayoutFen,
    status: record.status,
    taskId: record.taskId,
    updatedAt: toIsoString(record.updatedAt),
    version: record.version ?? 1,
  };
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

  return {
    ...(visit.arriveDistanceM > 0
      ? { arriveDistanceM: visit.arriveDistanceM }
      : {}),
    ...(arrivePhoto.length > 0 ? { arrivePhoto } : {}),
    ...(visit.checkInAt !== null
      ? { checkInAt: toIsoString(visit.checkInAt) }
      : {}),
    ...(visit.checkInLat !== 0 ? { checkInLat: visit.checkInLat } : {}),
    ...(visit.checkInLng !== 0 ? { checkInLng: visit.checkInLng } : {}),
    ...(visit.checklistDone.length > 0
      ? { checklistDone: [...visit.checklistDone] }
      : {}),
    ...(visit.completedAt !== null
      ? { completedAt: toIsoString(visit.completedAt) }
      : {}),
    dayIndex: visit.dayIndex,
    ...(durationSeconds > 0 ? { durationSeconds } : {}),
    id: visit._id,
    ...(visit.leaveDistanceM > 0
      ? { leaveDistanceM: visit.leaveDistanceM }
      : {}),
    ...(leavePhoto.length > 0 ? { leavePhoto } : {}),
    ...(visit.notes.length > 0 ? { notes: visit.notes } : {}),
    ...(visit.orderId !== null ? { orderId: visit.orderId } : {}),
    ...(photos.length > 0 ? { photos } : {}),
    status: visit.status,
    taskId: visit.taskId,
    timeWindow: visit.timeWindow,
    visitDate: visit.visitDate,
  };
};

const buildFulfillmentProofView = (
  task: Doc<"tasks">,
  order: Doc<"orders"> | null,
  focusVisit: Doc<"taskVisits"> | null,
  focusVisitView: null | TaskVisitView,
  taskPhotos: string[],
  now: number,
): FulfillmentProofView => {
  const arrivedAtMs = focusVisit?.checkInAt ?? order?.checkInAt ?? null;
  const leftAtMs = focusVisit?.completedAt ?? order?.completedAt ?? null;
  let durationSeconds = focusVisit?.durationSeconds ?? 0;

  if (durationSeconds <= 0 && arrivedAtMs !== null) {
    if (leftAtMs !== null && leftAtMs > arrivedAtMs) {
      durationSeconds = Math.floor((leftAtMs - arrivedAtMs) / 1000);
    } else if (task.status === "IN_SERVICE" && now > arrivedAtMs) {
      durationSeconds = Math.floor((now - arrivedAtMs) / 1000);
    }
  }

  const visitPhotos = focusVisitView?.photos ?? [];

  return {
    ...(arrivedAtMs !== null ? { arrivedAt: toIsoString(arrivedAtMs) } : {}),
    arriveDistanceM: focusVisit?.arriveDistanceM ?? 0,
    ...(focusVisitView?.arrivePhoto !== undefined
      ? { arrivePhoto: focusVisitView.arrivePhoto }
      : {}),
    checklistDone: focusVisit?.checklistDone ?? [],
    durationSeconds,
    leaveDistanceM: focusVisit?.leaveDistanceM ?? 0,
    ...(focusVisitView?.leavePhoto !== undefined
      ? { leavePhoto: focusVisitView.leavePhoto }
      : {}),
    ...(leftAtMs !== null ? { leftAt: toIsoString(leftAtMs) } : {}),
    minDurationSeconds: getMinServiceDurationSeconds(
      task.serviceCategory,
      task.walkDurationMin ?? 0,
    ),
    processPhotos: visitPhotos.length > 0 ? visitPhotos : taskPhotos,
    strictVerified: isStrictFulfillment(),
  };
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

const buildSummaryTaskView = (
  task: Doc<"tasks">,
  petData: { pet: PetSnapshotView; pets: PetSnapshotView[] },
  activeBidCount: number,
  now: number,
): TaskView => {
  const serviceDateText =
    task.serviceDateText !== undefined && task.serviceDateText.length > 0
      ? task.serviceDateText
      : (() => {
          const option = formatShanghaiDateOption(task.startAt);

          return `${option.label} ${option.weekday}`;
        })();
  const services = task.services ?? [];
  const checklist = task.checklist ?? [...services];

  return {
    addressMasked: task.addressMasked,
    bidCount: activeBidCount,
    bidDeadlineAt: toIsoString(task.bidDeadlineAt),
    budgetFen: task.budgetFen,
    checklist: [...checklist],
    community: task.community,
    createdAt: toIsoString(task._creationTime),
    distanceKm: 0,
    ...(task.dogWeightKg !== null && task.dogWeightKg > 0
      ? { dogWeightKg: task.dogWeightKg }
      : {}),
    id: task._id,
    mode: task.mode,
    note: task.note,
    ownerId: task.ownerId,
    ...(task.payDeadlineAt !== null && task.payDeadlineAt !== undefined
      ? { payDeadlineAt: toIsoString(task.payDeadlineAt) }
      : {}),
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
    ...(task.targetSitterId !== null && task.targetSitterId !== undefined
      ? { targetSitterId: task.targetSitterId }
      : {}),
    timeWindow: task.timeWindow,
    version: task.version ?? 1,
    visitDays: task.visitDays >= 1 ? task.visitDays : 1,
    ...(task.walkDurationMin !== null && task.walkDurationMin > 0
      ? { walkDurationMinutes: task.walkDurationMin }
      : {}),
  };
};

const hydrateOrderSection = async (
  ctx: MutationCtx | QueryCtx,
  order: Doc<"orders">,
  detail: boolean,
): Promise<
  Pick<TaskView, "dispute" | "order" | "pricing" | "refund" | "settlement">
> => {
  const [latestPayment, latestRefund, settlementDoc, latestDispute] =
    await Promise.all([
      ctx.db
        .query("payments")
        .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
        .order("desc")
        .first(),
      ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
        .order("desc")
        .first(),
      detail
        ? ctx.db
            .query("settlementRecords")
            .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
            .first()
        : Promise.resolve(null),
      detail
        ? ctx.db
            .query("disputes")
            .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
            .order("desc")
            .first()
        : Promise.resolve(null),
    ]);

  const dispute =
    latestDispute !== null
      ? await formatDisputeView(ctx, latestDispute)
      : undefined;

  return {
    ...(dispute !== undefined ? { dispute } : {}),
    order: buildOrderView(order, latestPayment),
    ...(detail && order.pricingSnapshot !== undefined
      ? { pricing: order.pricingSnapshot }
      : {}),
    ...(latestRefund !== null
      ? { refund: formatRefundView(latestRefund) }
      : {}),
    ...(settlementDoc !== null
      ? { settlement: buildSettlementView(settlementDoc) }
      : {}),
  };
};

const hydrateParticipantVisits = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  order: Doc<"orders"> | null,
  taskPhotos: string[],
  now: number,
): Promise<{ fulfillment: FulfillmentProofView; visits: TaskVisitView[] }> => {
  const visitDocs = await ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))
    .order("asc")
    .take(MAX_VISIT_DAYS);

  const visits = await Promise.all(
    visitDocs.map(async (visit) => await buildTaskVisitView(ctx, visit, now)),
  );
  const focusVisit =
    visitDocs.find((visit) => visit.status === "IN_SERVICE") ??
    [...visitDocs].reverse().find((visit) => visit.status === "COMPLETED") ??
    visitDocs.find((visit) => visit.status === "PENDING") ??
    null;
  const focusVisitView =
    focusVisit !== null
      ? (visits.find((visit) => visit.id === focusVisit._id) ?? null)
      : null;

  return {
    fulfillment: buildFulfillmentProofView(
      task,
      order,
      focusVisit,
      focusVisitView,
      taskPhotos,
      now,
    ),
    visits,
  };
};

const hydrateBidsAndWinner = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  viewerId: Id<"users">,
  options: {
    detail: boolean;
    existingPricing: TaskView["pricing"];
    now: number;
    ownerView: boolean;
    participant: boolean;
  },
): Promise<{
  bids?: BidView[];
  myBid?: BidView;
  pricing?: TaskView["pricing"];
  winner?: StudentView;
}> => {
  const { detail, existingPricing, now, ownerView, participant } = options;
  let bids: BidView[] | undefined;
  let myBid: BidView | undefined;
  let pricing = existingPricing;
  let winnerStudent: StudentView | undefined;

  if (ownerView && detail) {
    const bidDocs = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_price_fen", (q) => q.eq("taskId", task._id))
      .order("asc")
      .take(100);
    const studentsById = await batchGetById(
      ctx.db,
      "users",
      bidDocs.map((bid) => bid.studentId),
    );
    const hydratedBids = await Promise.all(
      bidDocs.map(async (bid) => {
        const studentDoc = studentsById.get(bid.studentId);

        return studentDoc !== undefined
          ? await buildBidView(ctx, bid, task, now, studentDoc)
          : null;
      }),
    );

    bids = hydratedBids.filter((item): item is BidView => item !== null);

    if (task.winnerBidId !== null && task.winnerBidId !== undefined) {
      winnerStudent = bids.find(
        (item) => item.id === task.winnerBidId,
      )?.student;
    }

    if (
      pricing === undefined &&
      task.mode === "direct" &&
      task.targetSitterId !== null &&
      task.targetSitterId !== undefined &&
      task.budgetFen > 0
    ) {
      pricing = await computeOrderPricing(ctx, {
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
      const built = await buildBidView(ctx, myBidDoc, task, now);

      if (built !== null) {
        myBid = built;
      }
    }

    if (pricing === undefined) {
      const baseAmountFen = myBid?.priceFen ?? task.budgetFen;

      if (baseAmountFen > 0) {
        pricing =
          myBid?.pricing ??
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
      myBid !== undefined && myBid.id === task.winnerBidId
        ? myBid
        : await loadBidViewById(ctx, task.winnerBidId, task, now);

    winnerStudent = winnerBid?.student;
  }

  return {
    ...(bids !== undefined ? { bids } : {}),
    ...(myBid !== undefined ? { myBid } : {}),
    ...(pricing !== undefined ? { pricing } : {}),
    ...(winnerStudent !== undefined ? { winner: { ...winnerStudent } } : {}),
  };
};

export const buildTaskView = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  viewerId: Id<"users">,
  options: TaskViewOptions,
): Promise<TaskView> => {
  const { detail, now, ownerView, piiKeys } = options;
  const targetOrderId =
    options.viewOrderId !== undefined ? options.viewOrderId : task.orderId;
  const loadTargetSitter =
    task.mode === "direct" &&
    task.targetSitterId !== null &&
    task.targetSitterId !== undefined;

  const [petData, orderDoc, activeBidCount, targetSitterDoc] =
    await Promise.all([
      hydratePetSnapshots(ctx, task),
      targetOrderId !== null
        ? ctx.db.get("orders", targetOrderId)
        : Promise.resolve(null),
      bidsByTaskAggregate.count(ctx, {
        namespace: `${task._id}:ACTIVE`,
      }),
      loadTargetSitter &&
      task.targetSitterId !== null &&
      task.targetSitterId !== undefined
        ? ctx.db.get("users", task.targetSitterId)
        : Promise.resolve(null),
    ]);

  const order =
    orderDoc !== null && orderDoc.taskId === task._id ? orderDoc : null;
  const participant =
    ownerView || (order !== null && order.studentId === viewerId);
  const canSeeAddress =
    ownerView ||
    (order !== null &&
      order.studentId === viewerId &&
      !HIDDEN_ADDRESS_ORDER_STATUSES.has(order.status));

  const [
    targetSitter,
    decryptedAddress,
    photos,
    orderSection,
    historicalWinnerDoc,
  ] = await Promise.all([
    targetSitterDoc !== null
      ? buildTaskStudentView(ctx, targetSitterDoc, task, now)
      : Promise.resolve(undefined),
    canSeeAddress
      ? Promise.all([
          decryptPii(PII_SCOPE_TASK_ADDRESS, task.addressDetail ?? "", piiKeys),
          decryptPii(PII_SCOPE_TASK_LOCATION, task.locationName ?? "", piiKeys),
        ])
      : Promise.resolve(null),
    participant
      ? resolveMediaUrls(ctx, task.photoStorageIds ?? [], task.photoUrls ?? [])
      : Promise.resolve([]),
    order !== null && participant
      ? hydrateOrderSection(ctx, order, detail)
      : Promise.resolve(null),
    participant && order !== null && order._id !== task.orderId
      ? ctx.db.get("users", order.studentId)
      : Promise.resolve(null),
  ]);

  const [participantDetail, bidsSection, historicalWinner] = await Promise.all([
    participant && detail
      ? hydrateParticipantVisits(ctx, task, order, photos, now)
      : Promise.resolve(null),
    hydrateBidsAndWinner(ctx, task, viewerId, {
      detail,
      existingPricing: orderSection?.pricing,
      now,
      ownerView,
      participant,
    }),
    historicalWinnerDoc !== null
      ? buildTaskStudentView(ctx, historicalWinnerDoc, task, now)
      : Promise.resolve(undefined),
  ]);

  const summary = buildSummaryTaskView(task, petData, activeBidCount, now);
  const addressDetail = decryptedAddress?.[0] ?? "";
  const locationName = decryptedAddress?.[1] ?? "";
  const isHistoricalOrder =
    participant && order !== null && order._id !== task.orderId;

  return {
    ...summary,
    ...(addressDetail.length > 0 ? { addressDetail } : {}),
    ...(locationName.length > 0 ? { locationName } : {}),
    ...(targetSitter !== undefined ? { targetSitter } : {}),
    ...(participant
      ? {
          ...(task.orderId !== null ? { orderId: task.orderId } : {}),
          photos,
          priceFen: task.priceFen,
          ...(task.winnerBidId !== null && task.winnerBidId !== undefined
            ? { winnerBidId: task.winnerBidId }
            : {}),
        }
      : {}),
    ...(participantDetail ?? {}),
    ...(orderSection ?? {}),
    ...bidsSection,
    ...(isHistoricalOrder
      ? {
          orderId: order._id,
          payRemainingSec: 0,
          priceFen: order.amountFen,
          status: ORDER_TO_TASK_STATUS[order.status],
          ...(historicalWinner !== undefined
            ? { winner: historicalWinner }
            : {}),
          ...(order.bidId !== undefined && order.bidId.length > 0
            ? { winnerBidId: order.bidId }
            : {}),
        }
      : {}),
  };
};

export const buildSitterTaskView = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  studentId: Id<"users">,
  options: Omit<TaskViewOptions, "ownerView">,
): Promise<TaskView> => {
  const view = await buildTaskView(ctx, task, studentId, {
    ...options,
    ownerView: false,
  });

  return sanitizeTaskViewForSitter(view);
};
