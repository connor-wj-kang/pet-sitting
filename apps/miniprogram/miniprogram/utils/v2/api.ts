import type {
  AccessSecret,
  CreateClientInput,
  CreateOfflineInvoiceInput,
  CreateVisitBatchInput,
  CreateVisitBatchResponse,
  CreateVisitReportResponse,
  DeleteClientResponse,
  DeleteOfflineInvoiceResponse,
  DeleteVisitResponse,
  IntakeInvite,
  IntakeInviteStatus,
  PetSpecies,
  PublicIntakeInfo,
  PublicInvoice,
  PublicInvoiceItem,
  PublicInvoiceLineItem,
  RestoreClientResponse,
  SaveServicesResponse,
  ScheduleBootstrap,
  SitterClient,
  SitterClientPet,
  SitterOfflineInvoice,
  SitterOfflineInvoiceItem,
  SitterServiceRate,
  SitterServiceRateInput,
  SitterSummary,
  SitterTrip,
  SitterVisit,
  SubmitPublicIntakeInput,
  SubmitPublicIntakeResponse,
  UndoVisitBatchResponse,
  UpdateClientInput,
  UpdateClientResponse,
  UpdateOfflineInvoiceInput,
  UpdateTripPaidResponse,
  UpdateVisitInput,
  UpdateVisitResponse,
  UploadedPhoto,
  VisitChecklistItem,
  VisitStatus,
} from "./types.js";

import {
  createApiError,
  expectArray,
  isRecord,
  mediaUrl,
  requestData,
  upload,
} from "../api.js";
import { isIntakeInviteStatus, isPetSpecies, isVisitStatus } from "./types.js";

const expectRecord = (
  value: unknown,
  message = "响应格式不正确",
): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw createApiError(message);
  }

  return value;
};

const readString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

const readOptionalString = (value: unknown): null | string =>
  typeof value === "string" && value.length > 0 ? value : null;

const readNumber = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const readNullableNumber = (value: unknown): null | number =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const readBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === "boolean" ? value : fallback;

const readStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string");
};

const readEntityId = (record: Record<string, unknown>): string => {
  const id = readString(record.id) || readString(record._id);

  if (!id) {
    throw createApiError("记录缺少标识字段");
  }

  return id;
};

const parseSpecies = (value: unknown): PetSpecies =>
  isPetSpecies(value) ? value : "cat";

const parseVisitStatus = (value: unknown): VisitStatus =>
  isVisitStatus(value) ? value : "upcoming";

const parseIntakeStatus = (value: unknown): IntakeInviteStatus =>
  isIntakeInviteStatus(value) ? value : "OPEN";

const parseSitterSummary = (value: unknown): SitterSummary => {
  const record = expectRecord(value, "宠托师信息格式不正确");

  return {
    avatar: mediaUrl(readString(record.avatar)),
    id: readString(record.id) || readString(record._id),
    name: readString(record.name),
    verified: readBoolean(record.verified),
  };
};

const parseServiceRate = (value: unknown): SitterServiceRate => {
  const record = expectRecord(value, "服务项目格式不正确");

  return {
    ...(typeof record.createdAt === "number"
      ? { createdAt: record.createdAt }
      : {}),
    durationMinutes: readNumber(record.durationMinutes, 30),
    id: readEntityId(record),
    isCustom: readBoolean(record.isCustom),
    name: readString(record.name),
    rateFen: readNumber(record.rateFen, 0),
    sortOrder: readNumber(record.sortOrder, 0),
    ...(typeof record.updatedAt === "number"
      ? { updatedAt: record.updatedAt }
      : {}),
  };
};

const parseClientPet = (value: unknown): SitterClientPet => {
  const record = expectRecord(value, "宠物信息格式不正确");

  return {
    breed: readString(record.breed),
    id: readString(record.id),
    name: readString(record.name),
    species: parseSpecies(record.species),
  };
};

const parseClient = (value: unknown): SitterClient => {
  const record = expectRecord(value, "客户档案格式不正确");
  const rawPets = Array.isArray(record.pets) ? record.pets : [];

  return {
    accessHint: readString(record.accessHint),
    compound: readString(record.compound),
    ...(typeof record.createdAt === "number"
      ? { createdAt: record.createdAt }
      : {}),
    defaultChecklist: readStringArray(record.defaultChecklist),
    defaultRateFen: readNumber(record.defaultRateFen, 0),
    hasAccessCode: readBoolean(record.hasAccessCode),
    id: readEntityId(record),
    lastService: readString(record.lastService),
    latitude: readNullableNumber(record.latitude),
    longitude: readNullableNumber(record.longitude),
    owner: readString(record.owner),
    pets: rawPets.map(parseClientPet),
    phone: readString(record.phone),
    photoPath: readString(record.photoPath),
    photoUrl: mediaUrl(readString(record.photoUrl) || readString(record.photo)),
    unit: readString(record.unit),
    ...(typeof record.updatedAt === "number"
      ? { updatedAt: record.updatedAt }
      : {}),
    vet: readString(record.vet),
  };
};

const parseChecklistItem = (value: unknown): VisitChecklistItem => {
  const record = expectRecord(value, "护理清单格式不正确");

  return {
    done: readBoolean(record.done),
    text: readString(record.text),
  };
};

const parseVisit = (value: unknown): SitterVisit => {
  const record = expectRecord(value, "上门记录格式不正确");
  const rawChecklist = Array.isArray(record.checklist) ? record.checklist : [];
  const rawPhotos =
    record.photoUrls !== undefined
      ? readStringArray(record.photoUrls)
      : readStringArray(record.photos);

  return {
    accessHint: readString(record.accessHint),
    address: readString(record.address),
    area: readString(record.area),
    batchId: readOptionalString(record.batchId),
    checklist: rawChecklist.map(parseChecklistItem),
    clientId: readString(record.clientId),
    ...(typeof record.createdAt === "number"
      ? { createdAt: record.createdAt }
      : {}),
    date: readString(record.date),
    durationMinutes: readNumber(record.durationMinutes, 30),
    hasAccessCode: readBoolean(record.hasAccessCode),
    id: readEntityId(record),
    invoiceShareCode: readString(record.invoiceShareCode),
    latitude: readNullableNumber(record.latitude),
    longitude: readNullableNumber(record.longitude),
    note: readString(record.note),
    owner: readString(record.owner),
    paid: readBoolean(record.paid),
    pet: readString(record.pet),
    petIds: readStringArray(record.petIds),
    photoPath: readString(record.photoPath),
    photoPaths: readStringArray(record.photoPaths),
    photoUrl: mediaUrl(readString(record.photoUrl) || readString(record.photo)),
    photoUrls: rawPhotos.map((item) => mediaUrl(item)).filter(Boolean),
    rateFen: readNumber(record.rateFen, 0),
    reportShareCode: readString(record.reportShareCode),
    service: readString(record.service),
    species: parseSpecies(record.species),
    start: readString(record.start),
    status: parseVisitStatus(record.status),
    tags: readStringArray(record.tags),
    tripId: readOptionalString(record.tripId),
    ...(typeof record.updatedAt === "number"
      ? { updatedAt: record.updatedAt }
      : {}),
    vet: readString(record.vet),
  };
};

const parseTrip = (value: unknown): SitterTrip => {
  const record = expectRecord(value, "行程数据格式不正确");

  return {
    batchId: readOptionalString(record.batchId),
    clientId: readString(record.clientId),
    ...(typeof record.createdAt === "number"
      ? { createdAt: record.createdAt }
      : {}),
    id: readEntityId(record),
    invoiceShareCode: readString(record.invoiceShareCode),
    owner: readString(record.owner),
    paid: readBoolean(record.paid),
    pet: readString(record.pet),
    service: readString(record.service),
    totalFen: readNumber(record.totalFen, 0),
    ...(typeof record.updatedAt === "number"
      ? { updatedAt: record.updatedAt }
      : {}),
    visitIds: readStringArray(record.visitIds),
  };
};

const parseNullableTrip = (value: unknown): null | SitterTrip =>
  value === null || value === undefined ? null : parseTrip(value);

const parseOfflineInvoiceItem = (value: unknown): SitterOfflineInvoiceItem => {
  const record = expectRecord(value, "线下账单项目格式不正确");

  return {
    id: readString(record.id),
    name: readString(record.name),
    quantity: Math.max(1, Math.round(readNumber(record.quantity, 1))),
    unitRateFen: readNumber(record.unitRateFen, 0),
  };
};

const parseOfflineInvoice = (value: unknown): SitterOfflineInvoice => {
  const record = expectRecord(value, "线下账单格式不正确");
  const rawItems = Array.isArray(record.items) ? record.items : [];

  return {
    clientId: readString(record.clientId),
    ...(typeof record.createdAt === "number"
      ? { createdAt: record.createdAt }
      : {}),
    endDate: readOptionalString(record.endDate),
    id: readEntityId(record),
    invoiceShareCode: readString(record.invoiceShareCode),
    items: rawItems.map(parseOfflineInvoiceItem),
    note: readString(record.note),
    owner: readString(record.owner),
    paid: readBoolean(record.paid),
    paidAt: readNullableNumber(record.paidAt),
    pet: readString(record.pet),
    petIds: readStringArray(record.petIds),
    service: readString(record.service),
    serviceDate: readString(record.serviceDate),
    totalFen: readNumber(record.totalFen, 0),
    ...(typeof record.updatedAt === "number"
      ? { updatedAt: record.updatedAt }
      : {}),
  };
};

const parseDeleteOfflineInvoiceResponse = (
  value: unknown,
): DeleteOfflineInvoiceResponse => {
  const record = expectRecord(value, "线下账单删除结果格式不正确");

  return {
    deletedInvoiceId: readString(record.deletedInvoiceId),
  };
};

const parseBootstrap = (value: unknown): ScheduleBootstrap => {
  const record = expectRecord(value, "日程初始化数据格式不正确");

  return {
    clients: expectArray(record.clients, "客户列表格式不正确").map(parseClient),
    offlineInvoices:
      record.offlineInvoices !== undefined
        ? expectArray(record.offlineInvoices, "线下账单列表格式不正确").map(
            parseOfflineInvoice,
          )
        : [],
    services: expectArray(record.services, "服务价目表格式不正确").map(
      parseServiceRate,
    ),
    sitter: parseSitterSummary(record.sitter),
    trips: expectArray(record.trips, "行程列表格式不正确").map(parseTrip),
    visits: expectArray(record.visits, "上门列表格式不正确").map(parseVisit),
  };
};

const parseSaveServicesResponse = (value: unknown): SaveServicesResponse => {
  const record = expectRecord(value, "服务保存结果格式不正确");

  return {
    services: expectArray(record.services, "服务价目表格式不正确").map(
      parseServiceRate,
    ),
  };
};

const parseUpdateClientResponse = (value: unknown): UpdateClientResponse => {
  const record = expectRecord(value, "客户更新结果格式不正确");

  return {
    client: parseClient(record.client),
    updatedVisitIds: readStringArray(record.updatedVisitIds),
  };
};

const parseDeleteClientResponse = (value: unknown): DeleteClientResponse => {
  const record = expectRecord(value, "客户删除结果格式不正确");

  return {
    deletedClientId: readString(record.deletedClientId),
    removedTripIds: readStringArray(record.removedTripIds),
    removedVisitIds: readStringArray(record.removedVisitIds),
  };
};

const parseRestoreClientResponse = (value: unknown): RestoreClientResponse => {
  const record = expectRecord(value, "客户恢复结果格式不正确");

  return {
    client: parseClient(record.client),
    restoredTripIds: readStringArray(record.restoredTripIds),
    restoredVisitIds: readStringArray(record.restoredVisitIds),
  };
};

const parseAccessSecret = (value: unknown): AccessSecret => {
  const record = expectRecord(value, "门禁信息格式不正确");

  return {
    accessCode: readString(record.accessCode),
    accessHint: readString(record.accessHint),
  };
};

const parseCreateVisitBatchResponse = (
  value: unknown,
): CreateVisitBatchResponse => {
  const record = expectRecord(value, "批量排单结果格式不正确");

  return {
    batchId: readString(record.batchId),
    trip: parseNullableTrip(record.trip),
    visits: expectArray(record.visits, "上门列表格式不正确").map(parseVisit),
  };
};

const parseUndoVisitBatchResponse = (
  value: unknown,
): UndoVisitBatchResponse => {
  const record = expectRecord(value, "撤销排单结果格式不正确");

  return {
    removedTripId: readOptionalString(record.removedTripId),
    removedVisitIds: readStringArray(record.removedVisitIds),
  };
};

const parseUpdateVisitResponse = (value: unknown): UpdateVisitResponse => {
  const record = expectRecord(value, "上门更新结果格式不正确");

  return {
    trip: parseNullableTrip(record.trip),
    visit: parseVisit(record.visit),
  };
};

const parseDeleteVisitResponse = (value: unknown): DeleteVisitResponse => {
  const record = expectRecord(value, "上门删除结果格式不正确");

  return {
    deletedVisitId: readString(record.deletedVisitId),
    trip: parseNullableTrip(record.trip),
  };
};

const parseUpdateTripPaidResponse = (
  value: unknown,
): UpdateTripPaidResponse => {
  const record = expectRecord(value, "收款状态结果格式不正确");

  return {
    trip: parseTrip(record.trip),
    visitIds: readStringArray(record.visitIds),
  };
};

const parseCreateVisitReportResponse = (
  value: unknown,
): CreateVisitReportResponse => {
  const record = expectRecord(value, "喂养报告结果格式不正确");

  return {
    reportId: readString(record.reportId),
    shareCode: readString(record.shareCode),
  };
};

const parseIntakeInvite = (value: unknown): IntakeInvite => {
  const record = expectRecord(value, "建档邀请格式不正确");

  return {
    code: readString(record.code),
    expiresAt: readNumber(record.expiresAt, 0),
    sitterName: readString(record.sitterName),
  };
};

const parsePublicIntakeInfo = (value: unknown): PublicIntakeInfo => {
  const record = expectRecord(value, "建档页面信息格式不正确");

  return {
    expiresAt: readNumber(record.expiresAt, 0),
    sitterAvatar: mediaUrl(readString(record.sitterAvatar)),
    sitterName: readString(record.sitterName),
    status: parseIntakeStatus(record.status),
  };
};

const parseSubmitPublicIntakeResponse = (
  value: unknown,
): SubmitPublicIntakeResponse => {
  const record = expectRecord(value, "建档提交结果格式不正确");

  return {
    ok: readBoolean(record.ok, true),
    status: parseIntakeStatus(record.status),
  };
};

const parsePublicInvoiceItem = (value: unknown): PublicInvoiceItem => {
  const record = expectRecord(value, "账单明细格式不正确");

  return {
    date: readString(record.date),
    durationMinutes: readNumber(record.durationMinutes, 30),
    rateFen: readNumber(record.rateFen, 0),
    start: readString(record.start),
    status: parseVisitStatus(record.status),
  };
};

const parsePublicInvoiceLineItem = (value: unknown): PublicInvoiceLineItem => {
  const record = expectRecord(value, "线下账单明细格式不正确");
  const quantity = Math.max(1, Math.round(readNumber(record.quantity, 1)));
  const unitRateFen = readNumber(record.unitRateFen, 0);

  return {
    amountFen: readNumber(record.amountFen, quantity * unitRateFen),
    name: readString(record.name),
    quantity,
    unitRateFen,
  };
};

const parsePublicInvoice = (value: unknown): PublicInvoice => {
  const record = expectRecord(value, "账单数据格式不正确");
  const kind =
    record.kind === "offline"
      ? "offline"
      : record.kind === "trip"
        ? "trip"
        : "visit";

  return {
    ...(record.endDate !== undefined
      ? { endDate: readOptionalString(record.endDate) }
      : {}),
    items: expectArray(record.items, "账单明细列表格式不正确").map(
      parsePublicInvoiceItem,
    ),
    kind,
    ...(record.lineItems !== undefined
      ? {
          lineItems: expectArray(
            record.lineItems,
            "线下账单明细列表格式不正确",
          ).map(parsePublicInvoiceLineItem),
        }
      : {}),
    ...(typeof record.note === "string" ? { note: record.note } : {}),
    ownerName: readString(record.ownerName),
    paid: readBoolean(record.paid),
    petNames: readString(record.petNames),
    service: readString(record.service),
    ...(typeof record.serviceDate === "string"
      ? { serviceDate: record.serviceDate }
      : {}),
    shareCode: readString(record.shareCode),
    sitterAvatar: mediaUrl(readString(record.sitterAvatar)),
    sitterName: readString(record.sitterName),
    totalFen: readNumber(record.totalFen, 0),
  };
};

const fetchScheduleBootstrap = (): Promise<ScheduleBootstrap> =>
  requestData("/v1/sitter/schedule/bootstrap", parseBootstrap, {
    method: "GET",
  });

const saveServiceRates = (
  services: SitterServiceRateInput[],
): Promise<SaveServicesResponse> =>
  requestData("/v1/sitter/schedule/services", parseSaveServicesResponse, {
    data: { services },
    method: "POST",
  });

const createScheduleClient = (
  input: CreateClientInput,
): Promise<SitterClient> =>
  requestData("/v1/sitter/schedule/clients", parseClient, {
    data: input,
    method: "POST",
  });

const updateScheduleClient = (
  clientId: string,
  input: UpdateClientInput,
): Promise<UpdateClientResponse> =>
  requestData(
    `/v1/sitter/schedule/clients/${encodeURIComponent(clientId)}/update`,
    parseUpdateClientResponse,
    {
      data: input,
      method: "POST",
    },
  );

const deleteScheduleClient = (
  clientId: string,
): Promise<DeleteClientResponse> =>
  requestData(
    `/v1/sitter/schedule/clients/${encodeURIComponent(clientId)}/delete`,
    parseDeleteClientResponse,
    {
      method: "POST",
    },
  );

const restoreScheduleClient = (
  clientId: string,
): Promise<RestoreClientResponse> =>
  requestData(
    `/v1/sitter/schedule/clients/${encodeURIComponent(clientId)}/restore`,
    parseRestoreClientResponse,
    {
      method: "POST",
    },
  );

const fetchClientAccess = (clientId: string): Promise<AccessSecret> =>
  requestData(
    `/v1/sitter/schedule/clients/${encodeURIComponent(clientId)}/access`,
    parseAccessSecret,
    {
      method: "GET",
    },
  );

const createVisitBatch = (
  input: CreateVisitBatchInput,
): Promise<CreateVisitBatchResponse> =>
  requestData(
    "/v1/sitter/schedule/visits/batch",
    parseCreateVisitBatchResponse,
    {
      data: input,
      method: "POST",
    },
  );

const undoVisitBatch = (batchId: string): Promise<UndoVisitBatchResponse> =>
  requestData(
    `/v1/sitter/schedule/batches/${encodeURIComponent(batchId)}/undo`,
    parseUndoVisitBatchResponse,
    {
      method: "POST",
    },
  );

const updateScheduleVisit = (
  visitId: string,
  input: UpdateVisitInput,
): Promise<UpdateVisitResponse> =>
  requestData(
    `/v1/sitter/schedule/visits/${encodeURIComponent(visitId)}/update`,
    parseUpdateVisitResponse,
    {
      data: input,
      method: "POST",
    },
  );

const deleteScheduleVisit = (visitId: string): Promise<DeleteVisitResponse> =>
  requestData(
    `/v1/sitter/schedule/visits/${encodeURIComponent(visitId)}/delete`,
    parseDeleteVisitResponse,
    {
      method: "POST",
    },
  );

const fetchVisitAccess = (visitId: string): Promise<AccessSecret> =>
  requestData(
    `/v1/sitter/schedule/visits/${encodeURIComponent(visitId)}/access`,
    parseAccessSecret,
    {
      method: "GET",
    },
  );

const updateTripPaid = (
  tripId: string,
  paid: boolean,
): Promise<UpdateTripPaidResponse> =>
  requestData(
    `/v1/sitter/schedule/trips/${encodeURIComponent(tripId)}/paid`,
    parseUpdateTripPaidResponse,
    {
      data: { paid },
      method: "POST",
    },
  );

const createOfflineInvoice = (
  input: CreateOfflineInvoiceInput,
): Promise<SitterOfflineInvoice> =>
  requestData("/v1/sitter/schedule/offline-invoices", parseOfflineInvoice, {
    data: input,
    method: "POST",
  });

const updateOfflineInvoice = (
  invoiceId: string,
  input: UpdateOfflineInvoiceInput,
): Promise<SitterOfflineInvoice> =>
  requestData(
    `/v1/sitter/schedule/offline-invoices/${encodeURIComponent(invoiceId)}/update`,
    parseOfflineInvoice,
    {
      data: input,
      method: "POST",
    },
  );

const deleteOfflineInvoice = (
  invoiceId: string,
): Promise<DeleteOfflineInvoiceResponse> =>
  requestData(
    `/v1/sitter/schedule/offline-invoices/${encodeURIComponent(invoiceId)}/delete`,
    parseDeleteOfflineInvoiceResponse,
    {
      method: "POST",
    },
  );

const restoreOfflineInvoice = (
  invoiceId: string,
): Promise<SitterOfflineInvoice> =>
  requestData(
    `/v1/sitter/schedule/offline-invoices/${encodeURIComponent(invoiceId)}/restore`,
    parseOfflineInvoice,
    {
      method: "POST",
    },
  );

const createVisitReport = (
  visitId: string,
): Promise<CreateVisitReportResponse> =>
  requestData(
    `/v1/sitter/schedule/visits/${encodeURIComponent(visitId)}/report`,
    parseCreateVisitReportResponse,
    {
      method: "POST",
    },
  );

const createIntakeInvite = (): Promise<IntakeInvite> =>
  requestData("/v1/sitter/schedule/intake-invites", parseIntakeInvite, {
    method: "POST",
  });

const fetchPublicIntake = (code: string): Promise<PublicIntakeInfo> =>
  requestData(
    `/v1/public/intake/${encodeURIComponent(code)}`,
    parsePublicIntakeInfo,
    {
      auth: false,
      method: "GET",
    },
  );

const submitPublicIntake = (
  code: string,
  input: SubmitPublicIntakeInput,
): Promise<SubmitPublicIntakeResponse> =>
  requestData(
    `/v1/public/intake/${encodeURIComponent(code)}`,
    parseSubmitPublicIntakeResponse,
    {
      auth: false,
      data: input,
      method: "POST",
    },
  );

const fetchPublicInvoice = (code: string): Promise<PublicInvoice> =>
  requestData(
    `/v1/public/invoices/${encodeURIComponent(code)}`,
    parsePublicInvoice,
    {
      auth: false,
      method: "GET",
    },
  );

const uploadSchedulePhoto = async (
  filePath: string,
): Promise<UploadedPhoto> => {
  const uploaded = await upload(filePath);

  return {
    path: uploaded.path,
    ...(uploaded.storageId !== undefined
      ? { storageId: uploaded.storageId }
      : {}),
    url: mediaUrl(uploaded.url),
  };
};

export {
  createIntakeInvite,
  createOfflineInvoice,
  createScheduleClient,
  createVisitBatch,
  createVisitReport,
  deleteOfflineInvoice,
  deleteScheduleClient,
  deleteScheduleVisit,
  fetchClientAccess,
  fetchPublicIntake,
  fetchPublicInvoice,
  fetchScheduleBootstrap,
  fetchVisitAccess,
  restoreOfflineInvoice,
  restoreScheduleClient,
  saveServiceRates,
  submitPublicIntake,
  undoVisitBatch,
  updateOfflineInvoice,
  updateScheduleClient,
  updateScheduleVisit,
  updateTripPaid,
  uploadSchedulePhoto,
};
