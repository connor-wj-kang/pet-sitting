import type { DateStamp, MoodCode } from "./moment-card.js";

import { createApiError, expectArray, isRecord, mediaUrl } from "./api.js";
import { formatDateStamp, getMoodTheme } from "./moment-card.js";

export type DecoratedBid = BidInput & {
  avatar: string;
  distanceText: string;
  ownerFeeFen: number;
  ownerFeeRateText: string;
  ownerFeeText: string;
  ownerPayFen: number;
  ownerPayText: string;
  priceText: string;
  ratingText: string;
  tierLabel: string;
};

export type DecoratedPost = Omit<PostInput, "author" | "images"> & {
  author: {
    avatar?: string;
    avatarUrl: string;
    id?: string;
    initial: string;
    name?: string;
    ownerVerified?: boolean;
    studentVerified?: boolean;
    verified: boolean;
  };
  dateStamp: DateStamp;
  hugCount: number;
  huggedByMe: boolean;
  images: Array<{ path: string; url: string }>;
  isPrivate: boolean;
  mine: boolean;
  moderationStatus: string;
  mood: MoodCode;
  moodAccent: string;
  moodAccentSoft: string;
  moodBg: string;
  moodIcon: string;
  moodName: string;
  moodPrompt: string;
  moodStamp: string;
  statusClass: string;
  statusText: string;
  timeText: string;
  visibility: string;
};

export type DecoratedTask = Omit<
  TaskInput,
  "fulfillment" | "latitude" | "longitude" | "pet" | "photos" | "visits"
> & {
  amountText: string;
  baseAmountText: string;
  budgetText: string;
  canDispute: boolean;
  canPay: boolean;
  canRefund: boolean;
  categoryLabel: string;
  completedVisitsCount: number;
  disputeStatusText: string;
  distanceText: string;
  earlyBirdApplied: boolean;
  estimatedPayText: string;
  feeText: string;
  fulfillment: DecoratedFulfillment | null;
  hasOrder: boolean;
  isDirect: boolean;
  isDone: boolean;
  isFixed: boolean;
  isFulfilling: boolean;
  isMultiDay: boolean;
  isWalking: boolean;
  latitude: null | number;
  longitude: null | number;
  orderStatusText: string;
  ownerFeeFen: number;
  ownerFeeRateText: string;
  ownerFeeText: string;
  paymentStatusText: string;
  payRemainingText: string;
  pet: TaskPetInput & { image: string };
  photos: string[];
  priceText: string;
  refundAmountText: string;
  refundStatusClass: string;
  refundStatusText: string;
  remainingText: string;
  servicesInline: string;
  servicesText: string;
  serviceTitle: string;
  settlementStatusClass: string;
  settlementStatusText: string;
  sitterFeeBps: number;
  sitterFeeRateText: string;
  sitterFeeText: string;
  statusClass: string;
  statusText: string;
  studentReceiveText: string;
  targetSitterAvatar: string;
  targetSitterDistanceText: string;
  targetSitterDoneCount: number;
  targetSitterInitial: string;
  targetSitterName: string;
  targetSitterRatingText: string;
  tierLabel: string;
  visitDays: number;
  visitDaysText: string;
  visitProgressText: string;
  visits: DecoratedTaskVisit[];
  winnerAvatar: string;
  winnerName: string;
};

export type DecoratedTaskVisit = {
  allProofPhotos: string[];
  arriveDistanceText: string;
  arrivedTimeText: string;
  arrivePhotoUrl: string;
  checkInAt?: number | string;
  checklistDone: string[];
  checklistDoneCount: number;
  checklistStatus: Array<{ done: boolean; label: string }>;
  checklistTotalCount: number;
  completedAt?: number | string;
  dayIndex: number;
  dayLabel: string;
  durationSeconds: number;
  durationText: string;
  hasAnyProof: boolean;
  id?: string;
  isCompleted: boolean;
  isInService: boolean;
  isPending: boolean;
  leaveDistanceText: string;
  leavePhotoUrl: string;
  leftTimeText: string;
  notes?: string;
  orderId?: string;
  photoUrls: string[];
  shortDateText: string;
  status: string;
  statusText: string;
  taskId?: string;
  timeWindow: string;
  visitDate: string;
};

export type PostInput = {
  author?: {
    avatar?: string;
    id?: string;
    name?: string;
    ownerVerified?: boolean;
    studentVerified?: boolean;
  };
  content?: string;
  createdAt?: number | string;
  hugCount?: number;
  huggedByMe?: boolean;
  id?: string;
  images?: string[];
  milestoneText?: string;
  mine?: boolean;
  moderationStatus?: string;
  mood?: string;
  petBreed?: string;
  petId?: string;
  petName?: string;
  reviewNote?: string;
  visibility?: string;
};

export type PricingBreakdownInput = {
  baseAmountFen: number;
  earlyBirdApplied?: boolean;
  ownerFeeBps?: number;
  ownerFeeCapFen?: number;
  ownerFeeFen: number;
  ownerPayFen: number;
  platformRevenueFen?: number;
  repeatOrderCount?: number;
  serviceCategory?: string;
  sitterFeeBps?: number;
  sitterFeeFen?: number;
  sitterPayoutFen?: number;
  tierLabel?: string;
};

export type TaskInput = {
  addressDetail?: string;
  addressMasked?: string;
  bids?: BidInput[];
  budgetFen?: number;
  checklist?: string[];
  community?: string;
  dispute?: null | { category?: string; description?: string; status?: string };
  distanceKm?: null | number;
  fulfillment?: FulfillmentInput | null;
  id?: string;
  latitude?: null | number;
  locationName?: string;
  longitude?: null | number;
  mode?: string;
  myBid?: null | TaskBidSummary;
  note?: string;
  order?: null | {
    amountFen?: number;
    baseAmountFen?: number;
    feeFen?: number;
    id?: string;
    ownerFeeFen?: number;
    paymentStatus?: string;
    sitterFeeFen?: number;
    status: string;
    studentFen?: number;
  };
  orderId?: string;
  ownerName?: string;
  payRemainingSec?: number;
  pet?: null | TaskPetInput;
  photos?: string[];
  priceFen?: number;
  pricing?: null | PricingBreakdownInput;
  rated?: boolean;
  refund?: null | { amountFen?: number; reason?: string; status: string };
  remainingSec?: number;
  serviceCategory?: string;
  serviceDate?: string;
  serviceDateText?: string;
  services?: string[];
  settlement?: null | { status: string };
  status: string;
  targetSitter?: null | {
    avatar?: string;
    distanceKm?: number;
    doneCount?: number;
    id?: string;
    intro?: string;
    name?: string;
    rating?: number;
    school?: string;
    verified?: boolean;
  };
  targetSitterId?: string;
  timeWindow?: string;
  visitDays?: number;
  visits?: TaskVisitInput[];
  walkDurationMinutes?: number;
  winner?: null | {
    avatar?: string;
    id?: string;
    name?: string;
    rating?: number;
  };
};

type BidInput = {
  id?: string;
  message?: string;
  priceFen: number;
  pricing?: null | PricingBreakdownInput;
  student: {
    avatar?: string;
    distanceKm?: number;
    doneCount?: number;
    id?: string;
    name?: string;
    rating?: number;
    school?: string;
    verified?: boolean;
  };
};

type DecoratedFulfillment = FulfillmentInput & {
  allProofPhotos: string[];
  arriveDistanceText: string;
  arrivedTimeText: string;
  arrivePhotoUrl: string;
  checklistDone: string[];
  checklistDoneCount: number;
  checklistStatus: Array<{ done: boolean; label: string }>;
  checklistTotalCount: number;
  durationSeconds: number;
  durationText: string;
  hasAnyProof: boolean;
  leaveDistanceText: string;
  leavePhotoUrl: string;
  leftTimeText: string;
  minDurationMinutes: number;
  minDurationSeconds: number;
  processPhotoUrls: string[];
};

type FulfillmentInput = {
  arrivedAt?: number | string;
  arriveDistanceM?: number;
  arrivePhoto?: string;
  checklistDone?: string[];
  durationSeconds?: number;
  leaveDistanceM?: number;
  leavePhoto?: string;
  leftAt?: number | string;
  minDurationSeconds?: number;
  processPhotos?: string[];
  strictVerified?: boolean;
};

type StatusMetaEntry = {
  text: string;
  tone: string;
};

type TaskBidSummary = {
  id?: string;
  message?: string;
  priceFen: number;
  status: string;
};

type TaskPetInput = {
  age?: string;
  breed?: string;
  flags?: string[];
  id?: string;
  image?: string;
  name?: string;
  note?: string;
  species?: string;
};

type TaskVisitInput = {
  arriveDistanceM?: number;
  arrivePhoto?: string;
  checkInAt?: number | string;
  checkInLat?: number;
  checkInLng?: number;
  checklistDone?: string[];
  completedAt?: number | string;
  dayIndex: number;
  durationSeconds?: number;
  id?: string;
  leaveDistanceM?: number;
  leavePhoto?: string;
  notes?: string;
  orderId?: string;
  photos?: string[];
  status: string;
  taskId?: string;
  timeWindow?: string;
  visitDate?: string;
};

const STATUS_META: Record<string, StatusMetaEntry> = {
  BIDDING: { text: "竞价中", tone: "primary" },
  BOOKED: { text: "已预约", tone: "secondary" },
  CANCELLED: { text: "已取消", tone: "neutral" },
  CLOSED: { text: "支付已关闭", tone: "neutral" },
  COMPLETED: { text: "已完成", tone: "secondary" },
  DISPUTED: { text: "争议冻结中", tone: "danger" },
  ELIGIBLE: { text: "待结算打款", tone: "accent" },
  EXPIRED: { text: "已过期", tone: "neutral" },
  FAILED: { text: "处理失败", tone: "neutral" },
  IN_SERVICE: { text: "服务中", tone: "secondary" },
  NOT_READY: { text: "渠道托管中", tone: "secondary" },
  ON_HOLD: { text: "争议冻结", tone: "danger" },
  PAID: { text: "已支付", tone: "secondary" },
  PAID_LATE: { text: "超时支付待退款", tone: "accent" },
  PENDING_CONFIRM: { text: "待验收", tone: "accent" },
  PENDING_PAYMENT: { text: "待付款", tone: "accent" },
  PREPARED: { text: "待微信支付", tone: "accent" },
  PREPARING: { text: "支付准备中", tone: "accent" },
  PROCESSING: { text: "退款处理中", tone: "accent" },
  REFUNDED: { text: "已退款", tone: "neutral" },
  REFUNDING: { text: "退款中", tone: "accent" },
  REJECTED: { text: "退款已驳回", tone: "neutral" },
  REQUESTED: { text: "退款待审核", tone: "accent" },
  SETTLED: { text: "已结算", tone: "neutral" },
  SUCCESS: { text: "退款成功", tone: "secondary" },
  UNPAID: { text: "待支付", tone: "accent" },
};

const money = (fen?: null | number): string => {
  const value = Number(fen || 0) / 100;

  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

const fmtTime = (seconds?: null | number): string => {
  const total = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);

  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

const formatClock = (value?: null | number | string): string => {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "";
  }

  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

const formatDurationText = (seconds?: null | number): string => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));

  if (total === 0) {
    return "刚到场";
  }

  if (total < 60) {
    return `${total} 秒`;
  }

  const mins = Math.floor(total / 60);
  const secs = total % 60;

  if (secs === 0 || mins >= 60) {
    return `${mins} 分钟`;
  }

  return `${mins} 分 ${secs} 秒`;
};

const DISPUTE_STATUS_TEXT: Record<string, string> = {
  OPEN: "待平台介入",
  RESOLVED_REFUND: "已裁决退款",
  RESOLVED_RELEASE: "已裁决放款",
  UNDER_REVIEW: "平台核查中",
};

const formatRatePercent = (bps?: null | number): string => {
  const value = Math.max(0, Number(bps || 0)) / 100;

  return Number.isInteger(value)
    ? `${String(value)}%`
    : `${String(Number(value.toFixed(2)))}%`;
};

const BADGE_LABELS: Record<string, string> = {
  COLLEGE_VERIFIED: "高校学籍徽章",
  EARLY_BIRD: "早鸟宠护师",
  GOLD_SITTER: "金牌宠护师",
  IDENTITY_VERIFIED: "实名核验",
};

const decorateFulfillment = (task: TaskInput): DecoratedFulfillment | null => {
  const raw = task.fulfillment;
  const photos = (task.photos || []).map(mediaUrl);

  if (!raw) {
    return null;
  }

  const arrivePhotoUrl = raw.arrivePhoto ? mediaUrl(raw.arrivePhoto) : "";
  const leavePhotoUrl = raw.leavePhoto ? mediaUrl(raw.leavePhoto) : "";
  const processPhotoUrls =
    raw.processPhotos && raw.processPhotos.length
      ? raw.processPhotos.map(mediaUrl)
      : photos;
  const durationSeconds = Math.max(0, Number(raw.durationSeconds || 0));
  const minDurationSeconds = Math.max(
    60,
    Number(raw.minDurationSeconds || 1200),
  );
  const checklistDone = Array.isArray(raw.checklistDone)
    ? raw.checklistDone
    : [];
  const checklistDoneMap: Record<string, boolean> = {};

  for (const item of checklistDone) {
    checklistDoneMap[item] = true;
  }

  const checklistStatus = (task.checklist || []).map((label) => ({
    done:
      Boolean(checklistDoneMap[label]) ||
      (["COMPLETED", "PENDING_CONFIRM", "SETTLED"].includes(task.status) &&
        checklistDone.length === 0),
    label,
  }));
  const allProofPhotos = [
    arrivePhotoUrl,
    ...processPhotoUrls,
    leavePhotoUrl,
  ].filter(Boolean);
  const arriveDistanceM = raw.arriveDistanceM ?? 0;
  const leaveDistanceM = raw.leaveDistanceM ?? 0;

  return {
    ...raw,
    allProofPhotos,
    arriveDistanceText:
      arriveDistanceM > 0 ? `${arriveDistanceM}m` : "≤500m 现场",
    arrivedTimeText: formatClock(raw.arrivedAt),
    arrivePhotoUrl,
    checklistDone,
    checklistDoneCount: checklistStatus.filter((i) => i.done).length,
    checklistStatus,
    checklistTotalCount: checklistStatus.length,
    durationSeconds,
    durationText: formatDurationText(durationSeconds),
    hasAnyProof: Boolean(
      raw.arrivedAt ||
      arrivePhotoUrl ||
      processPhotoUrls.length ||
      leavePhotoUrl,
    ),
    leaveDistanceText: leaveDistanceM > 0 ? `${leaveDistanceM}m` : "≤500m 现场",
    leavePhotoUrl,
    leftTimeText: formatClock(raw.leftAt),
    minDurationMinutes: Math.max(1, Math.round(minDurationSeconds / 60)),
    minDurationSeconds,
    processPhotoUrls,
  };
};

const formatShortDate = (dateText?: string): string => {
  const trimmed = (dateText ?? "").trim();
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(trimmed);

  return match ? `${match[1]}-${match[2]}` : trimmed;
};

const parseFiniteCoordinate = (value: unknown): null | number =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const parseStringList = (value: unknown): string[] | undefined =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : undefined;

const parseTimestamp = (value: unknown): number | string | undefined =>
  typeof value === "string" ||
  (typeof value === "number" && Number.isFinite(value))
    ? value
    : undefined;

const parseTaskVisitInput = (value: unknown): null | TaskVisitInput => {
  if (
    !isRecord(value) ||
    typeof value.dayIndex !== "number" ||
    !Number.isFinite(value.dayIndex) ||
    typeof value.status !== "string"
  ) {
    return null;
  }

  const out: TaskVisitInput = {
    dayIndex: Math.trunc(value.dayIndex),
    status: value.status,
  };

  if (
    typeof value.arriveDistanceM === "number" &&
    Number.isFinite(value.arriveDistanceM)
  ) {
    out.arriveDistanceM = value.arriveDistanceM;
  }

  if (typeof value.arrivePhoto === "string") {
    out.arrivePhoto = value.arrivePhoto;
  }

  const checkInAt = parseTimestamp(value.checkInAt);

  if (checkInAt !== undefined) {
    out.checkInAt = checkInAt;
  }

  if (
    typeof value.checkInLat === "number" &&
    Number.isFinite(value.checkInLat)
  ) {
    out.checkInLat = value.checkInLat;
  }

  if (
    typeof value.checkInLng === "number" &&
    Number.isFinite(value.checkInLng)
  ) {
    out.checkInLng = value.checkInLng;
  }

  const checklistDone = parseStringList(value.checklistDone);

  if (checklistDone !== undefined) {
    out.checklistDone = checklistDone;
  }

  const completedAt = parseTimestamp(value.completedAt);

  if (completedAt !== undefined) {
    out.completedAt = completedAt;
  }

  if (
    typeof value.durationSeconds === "number" &&
    Number.isFinite(value.durationSeconds)
  ) {
    out.durationSeconds = value.durationSeconds;
  }

  if (typeof value.id === "string") {
    out.id = value.id;
  }

  if (
    typeof value.leaveDistanceM === "number" &&
    Number.isFinite(value.leaveDistanceM)
  ) {
    out.leaveDistanceM = value.leaveDistanceM;
  }

  if (typeof value.leavePhoto === "string") {
    out.leavePhoto = value.leavePhoto;
  }

  if (typeof value.notes === "string") {
    out.notes = value.notes;
  }

  if (typeof value.orderId === "string") {
    out.orderId = value.orderId;
  }

  const photos = parseStringList(value.photos);

  if (photos !== undefined) {
    out.photos = photos;
  }

  if (typeof value.taskId === "string") {
    out.taskId = value.taskId;
  }

  if (typeof value.timeWindow === "string") {
    out.timeWindow = value.timeWindow;
  }

  if (typeof value.visitDate === "string") {
    out.visitDate = value.visitDate;
  }

  return out;
};

const parseTaskVisitList = (value: unknown): TaskVisitInput[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  const out: TaskVisitInput[] = [];

  for (const item of value) {
    const parsed = parseTaskVisitInput(item);

    if (parsed !== null) {
      out.push(parsed);
    }
  }

  return out;
};

const decorateTaskVisit = (
  visit: TaskVisitInput,
  task: TaskInput,
): DecoratedTaskVisit => {
  const arrivePhotoUrl = visit.arrivePhoto ? mediaUrl(visit.arrivePhoto) : "";
  const leavePhotoUrl = visit.leavePhoto ? mediaUrl(visit.leavePhoto) : "";
  const photoUrls = (visit.photos || []).map(mediaUrl);
  const allProofPhotos = [arrivePhotoUrl, ...photoUrls, leavePhotoUrl].filter(
    Boolean,
  );
  const isCompleted = visit.status === "COMPLETED";
  const isInService = visit.status === "IN_SERVICE";
  const isPending = !isCompleted && !isInService;
  const checklistDone = Array.isArray(visit.checklistDone)
    ? visit.checklistDone
    : [];
  const checklistDoneMap: Record<string, boolean> = {};

  for (const label of checklistDone) {
    checklistDoneMap[label] = true;
  }

  const checklistStatus = (task.checklist || []).map((label) => ({
    done:
      Boolean(checklistDoneMap[label]) ||
      (isCompleted && checklistDone.length === 0),
    label,
  }));
  const arriveDistanceM = visit.arriveDistanceM ?? 0;
  const leaveDistanceM = visit.leaveDistanceM ?? 0;
  const durationSeconds = Math.max(0, Number(visit.durationSeconds || 0));

  return {
    allProofPhotos,
    arriveDistanceText:
      arriveDistanceM > 0 ? `${arriveDistanceM}m` : "≤500m 现场",
    arrivedTimeText: formatClock(visit.checkInAt),
    arrivePhotoUrl,
    checkInAt: visit.checkInAt,
    checklistDone,
    checklistDoneCount: checklistStatus.filter((i) => i.done).length,
    checklistStatus,
    checklistTotalCount: checklistStatus.length,
    completedAt: visit.completedAt,
    dayIndex: visit.dayIndex,
    dayLabel: `第 ${visit.dayIndex} 天`,
    durationSeconds,
    durationText: formatDurationText(durationSeconds),
    hasAnyProof: Boolean(
      visit.checkInAt || arrivePhotoUrl || photoUrls.length || leavePhotoUrl,
    ),
    id: visit.id,
    isCompleted,
    isInService,
    isPending,
    leaveDistanceText: leaveDistanceM > 0 ? `${leaveDistanceM}m` : "≤500m 现场",
    leavePhotoUrl,
    leftTimeText: formatClock(visit.completedAt),
    notes: visit.notes,
    orderId: visit.orderId ?? task.orderId ?? task.order?.id,
    photoUrls,
    shortDateText: formatShortDate(visit.visitDate),
    status: visit.status,
    statusText: isCompleted ? "已完成" : isInService ? "服务中" : "待上门",
    taskId: visit.taskId ?? task.id,
    timeWindow: visit.timeWindow || task.timeWindow || "",
    visitDate: visit.visitDate || "",
  };
};

const decorateTask = (task: TaskInput): DecoratedTask => {
  const isDirect = task.mode === "direct";
  const isFixed = task.mode === "fixed";
  const meta =
    task.status === "BIDDING" && isDirect
      ? { text: "待宠护师接单", tone: "primary" }
      : task.status === "BIDDING" && isFixed
        ? { text: "待接单", tone: "primary" }
        : (STATUS_META[task.status] ?? {
            text: task.status,
            tone: "neutral",
          });
  const refundMeta = task.refund
    ? (STATUS_META[task.refund.status] ?? {
        text: task.refund.status,
        tone: "neutral",
      })
    : null;
  const settleMeta = task.settlement
    ? (STATUS_META[task.settlement.status] ?? {
        text: task.settlement.status,
        tone: "neutral",
      })
    : null;
  const services = task.services || [];
  const isWalking = task.serviceCategory === "WALKING";
  const visitDays = Number(task.visitDays || 1);
  const visits = (task.visits || [])
    .slice()
    .sort((a, b) => a.dayIndex - b.dayIndex)
    .map((visit) => decorateTaskVisit(visit, task));
  const completedVisitsCount = visits.filter((v) => v.isCompleted).length;
  const totalDays = Math.max(visitDays, visits.length);
  const isMultiDay = totalDays > 1;
  const fulfillment = decorateFulfillment(task);
  const disputeStatus = task.dispute?.status || "";
  const ownerFeeFen = task.order
    ? (task.order.ownerFeeFen ?? 0)
    : (task.pricing?.ownerFeeFen ?? 0);
  const sitterFeeBps = task.pricing?.sitterFeeBps ?? 0;
  const winner = task.winner
    ? {
        ...task.winner,
        avatar: mediaUrl(task.winner.avatar),
      }
    : task.winner;
  const targetSitter = task.targetSitter
    ? {
        ...task.targetSitter,
        avatar: mediaUrl(task.targetSitter.avatar),
      }
    : task.targetSitter;
  const targetSitterRating = Number(targetSitter?.rating || 0);
  const estimatedPayFen = task.order
    ? task.order.amountFen
    : task.pricing
      ? task.pricing.ownerPayFen
      : (task.budgetFen ?? 0) + ownerFeeFen;

  return {
    ...task,
    amountText: task.order ? money(task.order.amountFen) : money(task.priceFen),
    baseAmountText: task.order
      ? money(task.order.baseAmountFen || task.order.amountFen)
      : money(task.priceFen),
    budgetText: money(task.budgetFen),
    canDispute:
      ["BOOKED", "COMPLETED", "IN_SERVICE", "PENDING_CONFIRM"].includes(
        task.status,
      ) && !task.dispute,
    canPay: task.status === "PENDING_PAYMENT",
    canRefund: Boolean(
      task.status === "BOOKED" &&
      task.order &&
      task.order.status === "PAID" &&
      !task.refund,
    ),
    categoryLabel: isWalking ? "上门遛狗" : "上门喂养",
    completedVisitsCount,
    disputeStatusText: disputeStatus
      ? (DISPUTE_STATUS_TEXT[disputeStatus] ?? disputeStatus)
      : "",
    distanceText:
      task.distanceKm !== undefined && task.distanceKm !== null
        ? Number(task.distanceKm).toFixed(1)
        : "",
    earlyBirdApplied: Boolean(task.pricing?.earlyBirdApplied),
    estimatedPayText: money(estimatedPayFen),
    feeText: task.order ? money(task.order.feeFen) : "",
    fulfillment,
    hasOrder: Boolean(task.order),
    isDirect,
    isDone: ["COMPLETED", "SETTLED"].includes(task.status),
    isFixed,
    isFulfilling: [
      "BOOKED",
      "DISPUTED",
      "IN_SERVICE",
      "PENDING_CONFIRM",
    ].includes(task.status),
    isMultiDay,
    isWalking,
    latitude: parseFiniteCoordinate(task.latitude),
    longitude: parseFiniteCoordinate(task.longitude),
    orderStatusText: task.order
      ? (STATUS_META[task.order.status] ?? { text: task.order.status }).text
      : "",
    ownerFeeFen,
    ownerFeeRateText: formatRatePercent(task.pricing?.ownerFeeBps ?? 0),
    ownerFeeText: money(ownerFeeFen),
    paymentStatusText:
      task.order && task.order.paymentStatus
        ? (
            STATUS_META[task.order.paymentStatus] ?? {
              text: task.order.paymentStatus,
            }
          ).text
        : "",
    payRemainingText: fmtTime(task.payRemainingSec),
    pet: {
      ...(task.pet || {}),
      image: mediaUrl(task.pet?.image),
    },
    photos: (task.photos || []).map(mediaUrl),
    priceText: money(task.priceFen),
    refundAmountText: task.refund ? money(task.refund.amountFen) : "",
    refundStatusClass: refundMeta ? `status-${refundMeta.tone}` : "",
    refundStatusText: refundMeta ? refundMeta.text : "",
    remainingText: fmtTime(task.remainingSec),
    servicesInline: services.join("、"),
    servicesText: services.join(" · "),
    serviceTitle: isWalking
      ? `上门遛狗${task.walkDurationMinutes ? ` ${task.walkDurationMinutes}分钟` : ""}`
      : services.length
        ? `${services[0]}等${services.length}项`
        : "上门照护",
    settlementStatusClass: settleMeta ? `status-${settleMeta.tone}` : "",
    settlementStatusText: settleMeta ? settleMeta.text : "",
    sitterFeeBps,
    sitterFeeRateText: formatRatePercent(sitterFeeBps),
    sitterFeeText: task.order ? money(task.order.sitterFeeFen || 0) : "0",
    statusClass: `status-${meta.tone}`,
    statusText: meta.text,
    studentReceiveText: task.order ? money(task.order.studentFen) : "",
    targetSitter,
    targetSitterAvatar: targetSitter ? targetSitter.avatar : "",
    targetSitterDistanceText:
      targetSitter?.distanceKm !== undefined && targetSitter.distanceKm > 0
        ? Number(targetSitter.distanceKm).toFixed(1)
        : "",
    targetSitterDoneCount: Number(targetSitter?.doneCount || 0),
    targetSitterInitial: (targetSitter?.name || "宠").slice(0, 1),
    targetSitterName: targetSitter?.name || "指定宠护师",
    targetSitterRatingText:
      targetSitterRating > 0 ? targetSitterRating.toFixed(1) : "新入驻",
    tierLabel: task.pricing?.tierLabel || "",
    visitDays,
    visitDaysText: visitDays > 1 ? `连约 ${visitDays} 天` : "单日服务",
    visitProgressText: isMultiDay
      ? `已完成 ${completedVisitsCount}/${totalDays} 天`
      : "",
    visits,
    winner,
    winnerAvatar: winner ? winner.avatar : "",
    winnerName: winner?.name || "",
  };
};

const decorateBid = (bid: BidInput): DecoratedBid => {
  const ownerFeeFen = bid.pricing ? bid.pricing.ownerFeeFen : 0;
  const ownerPayFen = bid.pricing ? bid.pricing.ownerPayFen : bid.priceFen;
  const rating = Number(bid.student.rating || 0);

  return {
    ...bid,
    avatar: mediaUrl(bid.student.avatar),
    distanceText: Number(bid.student.distanceKm || 0).toFixed(1),
    ownerFeeFen,
    ownerFeeRateText: formatRatePercent(bid.pricing?.ownerFeeBps ?? 0),
    ownerFeeText: money(ownerFeeFen),
    ownerPayFen,
    ownerPayText: money(ownerPayFen),
    priceText: money(bid.priceFen),
    ratingText: rating > 0 ? rating.toFixed(1) : "新入驻",
    student: {
      ...bid.student,
      avatar: mediaUrl(bid.student.avatar),
    },
    tierLabel: bid.pricing?.tierLabel || "",
  };
};

const tapFeedback = (): void => {
  if (typeof wx.vibrateShort === "function") {
    void wx.vibrateShort({ type: "light" });
  }
};

const relativeTime = (value?: null | number | string): string => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  const time = new Date(value).getTime();

  if (!Number.isFinite(time)) {
    return "";
  }

  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));

  if (seconds < 60) {
    return "刚刚";
  }

  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} 分钟前`;
  }

  if (seconds < 86400) {
    return `${Math.floor(seconds / 3600)} 小时前`;
  }

  if (seconds < 7 * 86400) {
    return `${Math.floor(seconds / 86400)} 天前`;
  }

  const date = new Date(value);

  return `${date.getMonth() + 1}月${date.getDate()}日`;
};

const decoratePost = (post: PostInput): DecoratedPost => {
  const author = post.author || {};
  const moderationStatus = post.moderationStatus || "APPROVED";
  const statusText =
    moderationStatus === "PENDING"
      ? "审核中"
      : moderationStatus === "MACHINE_REVIEWING"
        ? "机审中"
        : moderationStatus === "REJECTED"
          ? "未通过"
          : "";
  const statusClass =
    moderationStatus === "MACHINE_REVIEWING"
      ? "machine-reviewing"
      : moderationStatus.toLowerCase();
  const moodTheme = getMoodTheme(post.mood);
  const dateStamp = formatDateStamp(post.createdAt);

  return {
    ...post,
    author: {
      ...author,
      avatarUrl: mediaUrl(author.avatar),
      initial: (author.name || "宠").slice(0, 1),
      verified: Boolean(author.ownerVerified || author.studentVerified),
    },
    dateStamp,
    hugCount: Number(post.hugCount || 0),
    huggedByMe: Boolean(post.huggedByMe),
    images: (post.images || []).map((raw) => ({
      path: String(raw).split("?")[0] ?? "",
      url: mediaUrl(raw),
    })),
    isPrivate: (post.visibility || "PUBLIC") === "PRIVATE",
    mine: Boolean(post.mine),
    moderationStatus,
    mood: moodTheme.code,
    moodAccent: moodTheme.accent,
    moodAccentSoft: moodTheme.accentSoft,
    moodBg: moodTheme.bg,
    moodIcon: moodTheme.icon,
    moodName: moodTheme.name,
    moodPrompt: moodTheme.prompt,
    moodStamp: moodTheme.stamp,
    statusClass,
    statusText,
    timeText: relativeTime(post.createdAt),
    visibility: post.visibility || "PUBLIC",
  };
};

const isPostInput = (value: unknown): value is PostInput =>
  isRecord(value) &&
  (value.images === undefined || Array.isArray(value.images));

const parsePostInput = (value: unknown): PostInput => {
  if (!isPostInput(value)) {
    throw createApiError("动态数据格式不正确");
  }

  return value;
};

const isTaskInput = (value: unknown): value is TaskInput =>
  isRecord(value) &&
  typeof value.status === "string" &&
  (value.order === undefined ||
    value.order === null ||
    (isRecord(value.order) && typeof value.order.status === "string")) &&
  (value.visits === undefined ||
    value.visits === null ||
    Array.isArray(value.visits));

const parseTaskInput = (value: unknown): TaskInput => {
  if (!isTaskInput(value)) {
    throw createApiError("任务数据格式不正确");
  }

  const hasLatitude = "latitude" in value;
  const hasLongitude = "longitude" in value;
  const hasVisits = "visits" in value && value.visits !== undefined;

  if (!hasLatitude && !hasLongitude && !hasVisits) {
    return value;
  }

  return {
    ...value,
    ...(hasLatitude ? { latitude: parseFiniteCoordinate(value.latitude) } : {}),
    ...(hasLongitude
      ? { longitude: parseFiniteCoordinate(value.longitude) }
      : {}),
    ...(hasVisits ? { visits: parseTaskVisitList(value.visits) } : {}),
  };
};

const parseTaskList = (value: unknown): TaskInput[] =>
  expectArray(value, "任务列表格式不正确").map(parseTaskInput);

export {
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
};
