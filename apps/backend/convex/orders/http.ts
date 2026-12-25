import { z } from "zod";

import { internal } from "../_generated/api";
import {
  assertTextContentSafe,
  WECHAT_CONTENT_SCENE,
} from "../lib/contentSecurity";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  getClientMetadata,
  okData,
  parseJsonBody,
  parseLimitQuery,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "../lib/http";
import { formatShanghaiDateOption } from "../lib/time";
import {
  BID_DEADLINE_OPTIONS,
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  FEEDING_SERVICE_TYPES,
  PAYMENT_TIMEOUT_MINUTES,
  TIME_WINDOWS,
  WALKING_SERVICE_TYPES,
} from "./schema";

const DAY_MS = 24 * 60 * 60 * 1000;
const FEE_RATE_BASIS_POINTS = 1500;

const buildOrderMeta = (now: number) => {
  const days: { label: string; value: string }[] = [];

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
    communities: [] as string[],
    days,
    deadlines: BID_DEADLINE_OPTIONS.map((option) => ({ ...option })),
    feeRateBasisPoints: FEE_RATE_BASIS_POINTS,
    paymentTimeoutMinutes: PAYMENT_TIMEOUT_MINUTES,
    serviceTypes: [...FEEDING_SERVICE_TYPES],
    timeWindows: [...TIME_WINDOWS],
    walkingServiceTypes: [...WALKING_SERVICE_TYPES],
  };
};

const publishTaskBodySchema = z
  .object({
    addressDetail: z.string().optional(),
    agreementAccepted: z.boolean().default(false),
    agreementItems: z.array(z.string()).default([]),
    agreementVersion: z.string().default(""),
    bidDurationMinutes: z.number().optional(),
    budgetFen: z.number(),
    community: z.string().optional(),
    dogWeightKg: z.number().optional(),
    latitude: z.number(),
    locationName: z.string().optional(),
    longitude: z.number(),
    mode: z.string(),
    note: z.string().optional(),
    petId: z.string().optional(),
    petIds: z.array(z.string()).optional(),
    safetyConfirmed: z.boolean().default(false),
    serviceCategory: z.string().optional(),
    serviceDate: z.string(),
    serviceDateText: z.string().optional(),
    services: z.array(z.string()).default([]),
    targetSitterId: z.string().optional(),
    timeWindow: z.string(),
    visitDays: z.number().optional(),
    walkDurationMinutes: z.number().optional(),
  })
  .strict();

const submitBidBodySchema = z
  .object({
    agreementAccepted: z.boolean().default(false),
    agreementItems: z.array(z.string()).default([]),
    agreementVersion: z.string().default(""),
    message: z.string().optional(),
    priceFen: z.number().optional(),
  })
  .strict();

const awardTaskBodySchema = z
  .object({
    bidId: z.string(),
  })
  .strict();

const checkInBodySchema = z
  .object({
    arrivePhoto: z.string().optional(),
    dayIndex: z.number().optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
  })
  .strict();

const updateChecklistBodySchema = z
  .object({
    checklistDone: z.array(z.string()).default([]),
    dayIndex: z.number().optional(),
  })
  .strict();

const completeOrderBodySchema = z
  .object({
    checklistDone: z.array(z.string()).optional(),
    dayIndex: z.number().optional(),
    leaveLatitude: z.number().optional(),
    leaveLongitude: z.number().optional(),
    leavePhoto: z.string().optional(),
    photos: z.array(z.string()).default([]),
  })
  .strict();

const rateOrderBodySchema = z
  .object({
    comment: z.string().optional(),
    dimensions: z.record(z.string(), z.number()).optional(),
    role: z.string().optional(),
    stars: z.number(),
  })
  .strict();

const sendOrderMessageBodySchema = z
  .object({
    content: z.string().optional(),
    image: z.string().optional(),
  })
  .strict();

const parseViewerRole = (raw: string | undefined): "owner" | "student" => {
  const normalized = (raw ?? "").trim().toLowerCase();

  if (normalized.length === 0 || normalized === "owner") {
    return "owner";
  }

  if (normalized === "student") {
    return "student";
  }

  throw createAppError("VALIDATION_ERROR", "角色参数无效");
};

export const ordersHttp = createDomainRouter();

ordersHttp.get("/meta", requireUserMiddleware, (c) => {
  return okData(c, buildOrderMeta(Date.now()));
});

ordersHttp.get("/owner/tasks", requireUserMiddleware, async (c) => {
  const filter = (c.req.query("filter") ?? "").trim() || "all";
  const tasks = await c.env.runQuery(internal.orders.ops.listOwnerTasks, {
    filter,
    now: Date.now(),
    ownerId: c.var.currentUser._id,
  });

  return okData(c, tasks);
});

ordersHttp.post("/tasks", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, publishTaskBodySchema);

  await assertTextContentSafe(c.env, {
    fields: [body.community, body.locationName, body.addressDetail, body.note],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.FORUM,
    throwOnReview: true,
  });

  const metadata = getClientMetadata(c);
  const task = await c.env.runMutation(internal.orders.ops.publishTask, {
    addressDetail: body.addressDetail,
    agreementAccepted: body.agreementAccepted,
    agreementItems: body.agreementItems,
    agreementVersion: body.agreementVersion,
    bidDurationMinutes: body.bidDurationMinutes,
    budgetFen: body.budgetFen,
    clientIp: metadata.clientIp,
    community: body.community,
    dogWeightKg: body.dogWeightKg,
    latitude: body.latitude,
    locationName: body.locationName,
    longitude: body.longitude,
    mode: body.mode,
    note: body.note,
    now: Date.now(),
    ownerId: user._id,
    petId: body.petId,
    petIds: body.petIds,
    safetyConfirmed: body.safetyConfirmed,
    serviceCategory: body.serviceCategory,
    serviceDate: body.serviceDate,
    serviceDateText: body.serviceDateText,
    services: body.services,
    targetSitterId: body.targetSitterId,
    timeWindow: body.timeWindow,
    userAgent: metadata.userAgent,
    visitDays: body.visitDays,
    walkDurationMinutes: body.walkDurationMinutes,
  });

  return okData(c, task, 201);
});

ordersHttp.get("/tasks/:id", requireUserMiddleware, async (c) => {
  const role = parseViewerRole(c.req.query("role"));
  const view = await c.env.runQuery(internal.orders.ops.getTask, {
    now: Date.now(),
    role,
    taskId: c.req.param("id"),
    viewerId: c.var.currentUser._id,
  });

  return okData(c, view);
});

ordersHttp.post("/tasks/:id/bids", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, submitBidBodySchema);

  await assertTextContentSafe(c.env, {
    fields: [body.message],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.COMMENT,
    throwOnReview: true,
  });

  const metadata = getClientMetadata(c);
  const view = await c.env.runMutation(internal.orders.ops.submitBid, {
    agreementAccepted: body.agreementAccepted,
    agreementItems: body.agreementItems,
    agreementVersion: body.agreementVersion,
    clientIp: metadata.clientIp,
    message: body.message,
    now: Date.now(),
    priceFen: body.priceFen,
    studentId: user._id,
    taskId: c.req.param("id"),
    userAgent: metadata.userAgent,
  });

  return okData(c, view);
});

ordersHttp.post("/tasks/:id/decline", requireUserMiddleware, async (c) => {
  const view = await c.env.runMutation(internal.orders.ops.declineDirectTask, {
    now: Date.now(),
    studentId: c.var.currentUser._id,
    taskId: c.req.param("id"),
  });

  return okData(c, view);
});

ordersHttp.post("/tasks/:id/award", requireUserMiddleware, async (c) => {
  const body = await parseJsonBody(c, awardTaskBodySchema);
  const view = await c.env.runMutation(internal.orders.ops.awardTask, {
    bidId: body.bidId,
    now: Date.now(),
    ownerId: c.var.currentUser._id,
    taskId: c.req.param("id"),
  });

  return okData(c, view);
});

ordersHttp.post("/tasks/:id/reopen", requireUserMiddleware, async (c) => {
  const result = await c.env.runMutation(internal.orders.ops.reopenTask, {
    now: Date.now(),
    ownerId: c.var.currentUser._id,
    taskId: c.req.param("id"),
  });

  return okData(c, result.task);
});

ordersHttp.post("/tasks/:id/cancel", requireUserMiddleware, async (c) => {
  const result = await c.env.runMutation(internal.orders.ops.cancelTask, {
    now: Date.now(),
    ownerId: c.var.currentUser._id,
    taskId: c.req.param("id"),
  });

  return okData(c, result.task);
});

ordersHttp.get("/orders/:id", requireUserMiddleware, async (c) => {
  const role = parseViewerRole(c.req.query("role"));
  const view = await c.env.runQuery(internal.orders.ops.getOrder, {
    now: Date.now(),
    orderId: c.req.param("id"),
    role,
    viewerId: c.var.currentUser._id,
  });

  return okData(c, view);
});

ordersHttp.post("/orders/:id/checkin", requireUserMiddleware, async (c) => {
  const body = await parseOptionalJsonBody(c, checkInBodySchema);
  const view = await c.env.runMutation(internal.orders.ops.checkIn, {
    arrivePhoto: body.arrivePhoto,
    dayIndex: body.dayIndex,
    latitude: body.latitude,
    longitude: body.longitude,
    now: Date.now(),
    orderId: c.req.param("id"),
    studentId: c.var.currentUser._id,
  });

  return okData(c, view);
});

ordersHttp.post("/orders/:id/checklist", requireUserMiddleware, async (c) => {
  const body = await parseJsonBody(c, updateChecklistBodySchema);
  const view = await c.env.runMutation(
    internal.orders.ops.updateVisitChecklist,
    {
      checklistDone: body.checklistDone,
      dayIndex: body.dayIndex,
      now: Date.now(),
      orderId: c.req.param("id"),
      studentId: c.var.currentUser._id,
    },
  );

  return okData(c, view);
});

ordersHttp.post("/orders/:id/complete", requireUserMiddleware, async (c) => {
  const body = await parseJsonBody(c, completeOrderBodySchema);
  const view = await c.env.runMutation(internal.orders.ops.completeOrder, {
    checklistDone: body.checklistDone,
    dayIndex: body.dayIndex,
    leaveLatitude: body.leaveLatitude,
    leaveLongitude: body.leaveLongitude,
    leavePhoto: body.leavePhoto,
    now: Date.now(),
    orderId: c.req.param("id"),
    photos: body.photos,
    studentId: c.var.currentUser._id,
  });

  return okData(c, view);
});

ordersHttp.post("/orders/:id/confirm", requireUserMiddleware, async (c) => {
  const view = await c.env.runMutation(internal.orders.ops.confirmOrder, {
    now: Date.now(),
    orderId: c.req.param("id"),
    ownerId: c.var.currentUser._id,
  });

  return okData(c, view);
});

ordersHttp.post("/orders/:id/rate", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, rateOrderBodySchema);

  await assertTextContentSafe(c.env, {
    fields: [body.comment],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.COMMENT,
    throwOnReview: true,
  });

  const view = await c.env.runMutation(internal.orders.ops.rateOrder, {
    comment: body.comment,
    dimensions: body.dimensions,
    now: Date.now(),
    orderId: c.req.param("id"),
    reviewerId: user._id,
    role: body.role,
    stars: body.stars,
  });

  return okData(c, view);
});

ordersHttp.get("/orders/:id/messages", requireUserMiddleware, async (c) => {
  const limit = parseLimitQuery(c.req.query("limit"), 100);
  const messages = await c.env.runQuery(internal.orders.ops.listOrderMessages, {
    limit,
    orderId: c.req.param("id"),
    viewerId: c.var.currentUser._id,
  });

  return okData(c, messages);
});

ordersHttp.post("/orders/:id/messages", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, sendOrderMessageBodySchema);

  await assertTextContentSafe(c.env, {
    fields: [body.content],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.COMMENT,
    throwOnReview: true,
  });

  const message = await c.env.runMutation(
    internal.orders.ops.sendOrderMessage,
    {
      content: body.content,
      image: body.image,
      now: Date.now(),
      orderId: c.req.param("id"),
      senderId: user._id,
    },
  );

  return okData(c, message, 201);
});

ordersHttp.get("/student/tasks/available", requireUserMiddleware, async (c) => {
  const tasks = await c.env.runQuery(internal.orders.ops.listAvailableTasks, {
    now: Date.now(),
    studentId: c.var.currentUser._id,
  });

  return okData(c, tasks);
});

ordersHttp.get("/student/tasks", requireUserMiddleware, async (c) => {
  const tasks = await c.env.runQuery(internal.orders.ops.listStudentTasks, {
    now: Date.now(),
    studentId: c.var.currentUser._id,
  });

  return okData(c, tasks);
});

ordersHttp.get("/agreements/current", requireUserMiddleware, async (c) => {
  const rawRole = (c.req.query("role") ?? "").trim().toLowerCase();
  let role: "OWNER" | "SITTER";

  if (rawRole.length === 0 || rawRole === "owner") {
    role = "OWNER";
  } else if (rawRole === "sitter" || rawRole === "student") {
    role = "SITTER";
  } else {
    throw createAppError("VALIDATION_ERROR", "协议角色无效");
  }

  const definition = await c.env.runQuery(
    internal.legal.ops.getCurrentAgreement,
    { role },
  );

  return okData(c, definition);
});

ordersHttp.get("/orders/:id/agreement", requireUserMiddleware, async (c) => {
  const snapshot = await c.env.runQuery(internal.orders.ops.getOrderAgreement, {
    orderId: c.req.param("id"),
    viewerId: c.var.currentUser._id,
  });

  c.header("Cache-Control", "no-store");

  return okData(c, snapshot);
});
