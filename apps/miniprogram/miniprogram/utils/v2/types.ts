export type AccessSecret = {
  accessCode: string;
  accessHint: string;
};

export type BatchVisitSlotInput = {
  start: string;
};

export type BillingFilter = "all" | "paid" | "unpaid";

export type BillingItem = {
  dateSpan: string;
  doneCount: number;
  id: string;
  invoiceShareCode: string;
  kind: "offline" | "trip" | "visit";
  monthKey: string;
  owner: string;
  paid: boolean;
  pet: string;
  primaryDate: string;
  service: string;
  totalCount: number;
  totalFen: number;
  totalYuanText: string;
  visitIds: string[];
};

export type BookingFrequency = "multi" | "once" | "recurring";

export type ClientListItem = {
  client: SitterClient;
  defaultRateText: string;
  id: string;
  nextVisitLabel: string;
  petsLabel: string;
  primarySpecies: PetSpecies;
};

export type ClientPetInput = {
  breed?: string;
  id?: string;
  name: string;
  species: PetSpecies;
};

export type CreateClientInput = {
  accessCode?: string;
  accessHint?: string;
  compound?: string;
  defaultChecklist?: string[];
  defaultRateFen?: number;
  lastService?: string;
  latitude?: null | number;
  longitude?: null | number;
  owner: string;
  pets: ClientPetInput[];
  phone?: string;
  photoPath?: null | string;
  unit?: string;
  vet?: string;
};

export type CreateOfflineInvoiceInput = {
  clientId: string;
  endDate?: null | string;
  items: SitterOfflineInvoiceItemInput[];
  note?: string;
  paid?: boolean;
  petIds?: string[];
  serviceDate: string;
};

export type CreateVisitBatchInput = {
  clientId: string;
  dates: string[];
  note?: string;
  paid: boolean;
  petIds: string[];
  rateFen: number;
  service: string;
  slots: BatchVisitSlotInput[];
};

export type CreateVisitBatchResponse = {
  batchId: string;
  trip: null | SitterTrip;
  visits: SitterVisit[];
};

export type CreateVisitReportResponse = {
  reportId: string;
  shareCode: string;
};

export type DayStats = {
  doneCount: number;
  totalCount: number;
  totalFen: number;
  totalYuanText: string;
};

export type DayTimelineSummary = {
  doneCount: number;
  isToday: boolean;
  items: TimelineItem[];
  nowLabel: string;
  showNowLineAtEnd: boolean;
  totalCount: number;
  totalFen: number;
  totalYuanText: string;
};

export type DeleteClientResponse = {
  deletedClientId: string;
  removedTripIds: string[];
  removedVisitIds: string[];
};

export type DeleteOfflineInvoiceResponse = {
  deletedInvoiceId: string;
};

export type DeleteVisitResponse = {
  deletedVisitId: string;
  trip: null | SitterTrip;
};

export type IntakeInvite = {
  code: string;
  expiresAt: number;
  sitterName: string;
};

export type IntakeInviteStatus = "EXPIRED" | "OPEN" | "SUBMITTED";

export type MonthlyBillingSummary = {
  allCount: number;
  items: BillingItem[];
  monthKey: string;
  monthLabel: string;
  paidCount: number;
  paidFen: number;
  paidYuanText: string;
  totalFen: number;
  totalYuanText: string;
  unpaidCount: number;
  unpaidFen: number;
  unpaidYuanText: string;
};

export type PetSpecies = "cat" | "dog";

export type PublicIntakeInfo = {
  expiresAt: number;
  sitterAvatar: string;
  sitterName: string;
  status: IntakeInviteStatus;
};

export type PublicInvoice = {
  endDate?: null | string;
  items: PublicInvoiceItem[];
  kind: "offline" | "trip" | "visit";
  lineItems?: PublicInvoiceLineItem[];
  note?: string;
  ownerName: string;
  paid: boolean;
  petNames: string;
  service: string;
  serviceDate?: string;
  shareCode: string;
  sitterAvatar: string;
  sitterName: string;
  totalFen: number;
};

export type PublicInvoiceItem = {
  date: string;
  durationMinutes: number;
  rateFen: number;
  start: string;
  status: VisitStatus;
};

export type PublicInvoiceLineItem = {
  amountFen: number;
  name: string;
  quantity: number;
  unitRateFen: number;
};

export type RestoreClientResponse = {
  client: SitterClient;
  restoredTripIds: string[];
  restoredVisitIds: string[];
};

export type SaveServicesResponse = {
  services: SitterServiceRate[];
};

export type ScheduleBootstrap = {
  clients: SitterClient[];
  offlineInvoices: SitterOfflineInvoice[];
  services: SitterServiceRate[];
  sitter: SitterSummary;
  trips: SitterTrip[];
  visits: SitterVisit[];
};

export type ScheduleTab = "billing" | "clients" | "today";

export type SitterClient = {
  accessHint: string;
  compound: string;
  createdAt?: number;
  defaultChecklist: string[];
  defaultRateFen: number;
  hasAccessCode: boolean;
  id: string;
  lastService: string;
  latitude: null | number;
  longitude: null | number;
  owner: string;
  pets: SitterClientPet[];
  phone: string;
  photoPath: string;
  photoUrl: string;
  unit: string;
  updatedAt?: number;
  vet: string;
};

export type SitterClientPet = {
  breed: string;
  id: string;
  name: string;
  species: PetSpecies;
};

export type SitterOfflineInvoice = {
  clientId: string;
  createdAt?: number;
  endDate: null | string;
  id: string;
  invoiceShareCode: string;
  items: SitterOfflineInvoiceItem[];
  note: string;
  owner: string;
  paid: boolean;
  paidAt: null | number;
  pet: string;
  petIds: string[];
  service: string;
  serviceDate: string;
  totalFen: number;
  updatedAt?: number;
};

export type SitterOfflineInvoiceItem = {
  id: string;
  name: string;
  quantity: number;
  unitRateFen: number;
};

export type SitterOfflineInvoiceItemInput = {
  id?: string;
  name: string;
  quantity: number;
  unitRateFen: number;
};

export type SitterServiceRate = {
  createdAt?: number;
  durationMinutes: number;
  id: string;
  isCustom: boolean;
  name: string;
  rateFen: number;
  sortOrder: number;
  updatedAt?: number;
};

export type SitterServiceRateInput = {
  durationMinutes: number;
  id?: string;
  isCustom: boolean;
  name: string;
  rateFen: number;
};

export type SitterSummary = {
  avatar: string;
  id: string;
  name: string;
  verified: boolean;
};

export type SitterTrip = {
  batchId: null | string;
  clientId: string;
  createdAt?: number;
  id: string;
  invoiceShareCode: string;
  owner: string;
  paid: boolean;
  pet: string;
  service: string;
  totalFen: number;
  updatedAt?: number;
  visitIds: string[];
};

export type SitterVisit = {
  accessHint: string;
  address: string;
  area: string;
  batchId: null | string;
  checklist: VisitChecklistItem[];
  clientId: string;
  createdAt?: number;
  date: string;
  durationMinutes: number;
  hasAccessCode: boolean;
  id: string;
  invoiceShareCode: string;
  latitude: null | number;
  longitude: null | number;
  note: string;
  owner: string;
  paid: boolean;
  pet: string;
  petIds: string[];
  photoPath: string;
  photoPaths: string[];
  photoUrl: string;
  photoUrls: string[];
  rateFen: number;
  reportShareCode: string;
  service: string;
  species: PetSpecies;
  start: string;
  status: VisitStatus;
  tags: string[];
  tripId: null | string;
  updatedAt?: number;
  vet: string;
};

export type SubmitPublicIntakeInput = {
  accessCode?: string;
  accessHint?: string;
  compound?: string;
  defaultChecklist?: string[];
  latitude?: null | number;
  longitude?: null | number;
  owner: string;
  pets: ClientPetInput[];
  phone?: string;
  photoPath?: string;
  unit?: string;
  vet?: string;
};

export type SubmitPublicIntakeResponse = {
  ok: boolean;
  status: IntakeInviteStatus;
};

export type TimelineItem = {
  countdownLabel: string;
  cueLabel: string;
  cueTone: "" | "cat" | "meds" | "trip";
  id: string;
  isDone: boolean;
  isFocus: boolean;
  isLive: boolean;
  showNowLineBefore: boolean;
  tripIndex: number;
  tripTotal: number;
  visit: SitterVisit;
};

export type TwoWeekGridCell = {
  date: string;
  dayNumber: number;
  isSelected: boolean;
  isToday: boolean;
};

export type UndoVisitBatchResponse = {
  removedTripId: null | string;
  removedVisitIds: string[];
};

export type UpdateClientInput = Partial<CreateClientInput>;

export type UpdateClientResponse = {
  client: SitterClient;
  updatedVisitIds: string[];
};

export type UpdateOfflineInvoiceInput = {
  endDate?: null | string;
  items?: SitterOfflineInvoiceItemInput[];
  note?: string;
  paid?: boolean;
  petIds?: string[];
  serviceDate?: string;
};

export type UpdateTripPaidResponse = {
  trip: SitterTrip;
  visitIds: string[];
};

export type UpdateVisitInput = {
  checklist?: VisitChecklistItem[];
  date?: string;
  note?: string;
  paid?: boolean;
  photoPaths?: string[];
  rateFen?: number;
  start?: string;
  status?: VisitStatus;
};

export type UpdateVisitResponse = {
  trip: null | SitterTrip;
  visit: SitterVisit;
};

export type UploadedPhoto = {
  path: string;
  storageId?: string;
  url: string;
};

export type ValidationResult = {
  error: string;
  valid: boolean;
};

export type VisitChecklistItem = {
  done: boolean;
  text: string;
};

export type VisitStatus = "done" | "live" | "upcoming";

export type VisitWindowId = "afternoon" | "evening" | "midday" | "morning";

export type VisitWindowOption = {
  defaultStart: string;
  endMinutes: number;
  hoursLabel: string;
  id: VisitWindowId;
  label: string;
  startMinutes: number;
};

export type WeekCarouselPane = {
  days: WeekDayCell[];
  slot: WeekSlotIndex;
  weekStart: string;
};

export type WeekDayCell = {
  date: string;
  dayNumber: number;
  dots: Array<{ tone: "active" | "done" | "meds" }>;
  dowLabel: string;
  isSelected: boolean;
  isToday: boolean;
  visitCount: number;
};

export type WeekdayOption = {
  dow: number;
  fullLabel: string;
  shortLabel: string;
};

export type WeekHeaderColumn = {
  date: string;
  dow: number;
  isToday: boolean;
  label: string;
};

export type WeekJumpPlan = {
  direction: -1 | 0 | 1;
  needsRefresh: boolean;
  nextSlot: WeekSlotIndex;
  panes: WeekCarouselPane[];
};

export type WeekSlotIndex = 0 | 1 | 2;

export type WindowConflict = {
  count: number;
  date: string;
  message: string;
  sameCompoundCount: number;
  windowId: VisitWindowId;
  windowLabel: string;
};

const isIntakeInviteStatus = (value: unknown): value is IntakeInviteStatus =>
  value === "OPEN" || value === "SUBMITTED" || value === "EXPIRED";

const isPetSpecies = (value: unknown): value is PetSpecies =>
  value === "cat" || value === "dog";

const isVisitStatus = (value: unknown): value is VisitStatus =>
  value === "done" || value === "live" || value === "upcoming";

export { isIntakeInviteStatus, isPetSpecies, isVisitStatus };
