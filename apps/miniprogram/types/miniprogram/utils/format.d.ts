export type BidInput = {
  id?: string;
  message?: string;
  priceFen: number;
  student: {
    avatar?: string;
    distanceKm?: number;
    doneCount?: number;
    name?: string;
    rating?: number;
  };
};

export type DecoratedBid = BidInput & {
  avatar: string;
  distanceText: string;
  priceText: string;
  ratingText: string;
};

export type DecoratedFulfillment = {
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

export type DecoratedPost = PostInput & {
  author: {
    avatar?: string;
    avatarUrl: string;
    initial: string;
    name?: string;
    ownerVerified?: boolean;
    studentVerified?: boolean;
    verified: boolean;
  };
  dateStamp: { day: string; full: string; monthEn: string };
  hugCount: number;
  huggedByMe: boolean;
  images: Array<{ path: string; url: string }>;
  isPrivate: boolean;
  moderationStatus: string;
  mood: string;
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

export type DecoratedTask = TaskInput & {
  amountText: string;
  baseAmountText: string;
  budgetText: string;
  canDispute: boolean;
  canPay: boolean;
  canRefund: boolean;
  categoryLabel: string;
  distanceText: string;
  feeText: string;
  fulfillment: DecoratedFulfillment | null;
  hasOrder: boolean;
  isDone: boolean;
  isFulfilling: boolean;
  isWalking: boolean;
  orderStatusText: string;
  ownerFeeText: string;
  paymentStatusText: string;
  payRemainingText: string;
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
  sitterFeeText: string;
  statusClass: string;
  statusText: string;
  studentReceiveText: string;
  visitDays: number;
  visitDaysText: string;
  winnerAvatar: string;
  winnerName: string;
};

export type PostInput = {
  author?: {
    avatar?: string;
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
  moderationStatus?: string;
  mood?: string;
  petBreed?: string;
  petName?: string;
  visibility?: string;
};

export type StatusMetaEntry = {
  text: string;
  tone: string;
};

export type TaskInput = {
  budgetFen?: number;
  checklist?: string[];
  dispute?: null | { status?: string };
  distanceKm?: null | number;
  fulfillment?: null | {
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
  };
  id?: string;
  order?: null | {
    amountFen?: number;
    baseAmountFen?: number;
    feeFen?: number;
    ownerFeeFen?: number;
    paymentStatus?: string;
    sitterFeeFen?: number;
    status: string;
    studentFen?: number;
  };
  payRemainingSec?: number;
  pet?: null | { image?: string; name?: string };
  photos?: string[];
  priceFen?: number;
  refund?: null | { amountFen?: number; status: string };
  remainingSec?: number;
  serviceCategory?: string;
  services?: string[];
  settlement?: null | { status: string };
  status: string;
  visitDays?: number;
  walkDurationMinutes?: number;
  winner?: null | { avatar?: string; name?: string };
};

export const BADGE_LABELS: Record<string, string>;
export const STATUS_META: Record<string, StatusMetaEntry>;
export const decorateBid: (bid: BidInput) => DecoratedBid;
export const decoratePost: (post: PostInput) => DecoratedPost;
export const decorateTask: (task: TaskInput) => DecoratedTask;
export const fmtTime: (seconds?: null | number) => string;
export const money: (fen?: null | number) => string;
export const relativeTime: (value?: null | number | string) => string;
export const tapFeedback: () => void;
