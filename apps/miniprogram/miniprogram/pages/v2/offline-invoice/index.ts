import type { V2ScheduleSnapshot } from "../../../utils/v2/modal-route.js";
import type {
  ClientPetPill,
  HighlightSegment,
} from "../../../utils/v2/search-helpers.js";
import type {
  PetSpecies,
  SitterClient,
  SitterOfflineInvoice,
  SitterOfflineInvoiceItemInput,
  SitterServiceRate,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  createOfflineInvoice,
  deleteOfflineInvoice,
  updateOfflineInvoice,
} from "../../../utils/v2/api.js";
import {
  getMonthKey,
  getTodayIso,
  parseIsoDate,
} from "../../../utils/v2/calendar.js";
import {
  applyOfflineInvoiceCreated,
  applyOfflineInvoiceDeleted,
  applyOfflineInvoiceUpdated,
  bindModalShell,
  consumePendingPickedClientId,
  createModalPageData,
  createModalPageRuntime,
  getOfflineInvoiceById,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  formatYuanLabel,
  MAX_OFFLINE_INVOICE_ITEM_QUANTITY,
  MAX_OFFLINE_INVOICE_ITEMS,
  stepYuanText,
  validateOfflineInvoiceInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import {
  buildClientPetPills,
  tokenizeHighlight,
} from "../../../utils/v2/search-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type ClientFilterId = "all" | "cat" | "dog";
type ConfirmActionMode = "" | "delete" | "discard";
type EditableInvoiceItemDraft = {
  id?: string;
  key: string;
  name: string;
  quantity: number;
  subtotalYuanText: string;
  unitRateYuanText: string;
};
type InvoiceStep = "client" | "details";
type OfflineInvoiceDerivedData = {
  canAddItem: boolean;
  canGoBackToClientStep: boolean;
  clientCountLabel: string;
  clientFilterChips: Array<{
    active: boolean;
    id: ClientFilterId;
    label: string;
  }>;
  clientRows: SelectableClientRow[];
  endDateDisplay: string;
  hasClients: boolean;
  itemCount: number;
  modalTitle: string;
  noteCharCount: number;
  petOptions: PetCheckOption[];
  selectedClientOwner: string;
  selectedClientPetSummary: string;
  selectedClientPhotoUrl: string;
  selectedClientSpecies: PetSpecies;
  selectedClientSub: string;
  serviceDateDisplay: string;
  servicePresets: ServicePresetChip[];
  submitDisabled: boolean;
  submitLabel: string;
  totalFen: number;
  totalYuanText: string;
};
type OfflineInvoiceDraftState = {
  clientDeletedSnapshot: boolean;
  clientFilter: ClientFilterId;
  clientId: string;
  clientQuery: string;
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: ConfirmActionMode;
  endDate: string;
  inputFocused: boolean;
  isDirty: boolean;
  isEditMode: boolean;
  itemDrafts: EditableInvoiceItemDraft[];
  keyboardInset: number;
  note: string;
  notFound: boolean;
  paid: boolean;
  scrollTop: number;
  selectedPetIds: string[];
  serviceDate: string;
  snapshotOwner: string;
  snapshotPet: string;
  step: InvoiceStep;
  stepAnimClass: string;
  submitting: boolean;
};
type OfflineInvoicePageData = OfflineInvoiceDerivedData &
  OfflineInvoiceDraftState &
  ReturnType<typeof createModalPageData>;
type OfflineInvoicePageInstance = {
  data: OfflineInvoicePageData;
  setData: (patch: Partial<OfflineInvoicePageData>) => void;
};
type OfflineInvoiceRuntime = {
  composing: boolean;
  defaultRateFen: number;
  editingInvoiceId: string;
  enteredAtDetails: boolean;
  hasUserEditedItems: boolean;
  itemKeyCounter: number;
  lastKeyboardHeight: number;
  nested: boolean;
  prefillClientId: string;
  prefillMonth: string;
  shell: null | ReturnType<typeof bindModalShell>;
  stepAnimToggle: boolean;
  unsubscribe: (() => void) | null;
};
type PetCheckOption = {
  checked: boolean;
  id: string;
  name: string;
  speciesLabel: string;
};
type SelectableClientRow = {
  addressParts: HighlightSegment[];
  defaultRateText: string;
  hasAddress: boolean;
  id: string;
  isCurrent: boolean;
  overflowCount: number;
  owner: string;
  ownerParts: HighlightSegment[];
  petPills: ClientPetPill[];
  photoUrl: string;
  primarySpecies: PetSpecies;
};
type ServicePresetChip = {
  name: string;
  rateFen: number;
  rateLabel: string;
};

const EXIT_ALERT_MESSAGE = "放弃当前未保存的线下账单草稿？";
const MONTH_KEY_PATTERN = /^\d{4}-\d{2}$/;
const DEFAULT_RATE_FEN = 6800;

const EMPTY_CONFIRM_SHEET: {
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: ConfirmActionMode;
} = {
  confirmLabel: "",
  confirmMessage: "",
  confirmMode: "",
};

const runtimes = createModalPageRuntime<OfflineInvoiceRuntime>(() => ({
  composing: false,
  defaultRateFen: DEFAULT_RATE_FEN,
  editingInvoiceId: "",
  enteredAtDetails: false,
  hasUserEditedItems: false,
  itemKeyCounter: 0,
  lastKeyboardHeight: 0,
  nested: false,
  prefillClientId: "",
  prefillMonth: "",
  shell: null,
  stepAnimToggle: false,
  unsubscribe: null,
}));

const nextItemKey = (runtime: OfflineInvoiceRuntime): string => {
  runtime.itemKeyCounter += 1;

  return `oi_${String(runtime.itemKeyCounter)}`;
};

const formatFullCnDate = (iso: string): string => {
  const trimmed = iso.trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  const parsed = parseIsoDate(trimmed);

  return `${String(parsed.getUTCFullYear())}年${String(parsed.getUTCMonth() + 1)}月${String(parsed.getUTCDate())}日`;
};

const resolveInitialServiceDate = (
  prefillMonth: string,
  todayIso: string,
): string => {
  if (
    MONTH_KEY_PATTERN.test(prefillMonth) &&
    prefillMonth !== getMonthKey(todayIso)
  ) {
    return `${prefillMonth}-01`;
  }

  return todayIso;
};

const findClient = (
  clients: readonly SitterClient[],
  clientId: string,
): null | SitterClient =>
  clientId ? (clients.find((client) => client.id === clientId) ?? null) : null;

const resolveDefaultService = (
  client: null | SitterClient,
  services: readonly SitterServiceRate[],
): string =>
  client?.lastService ||
  (client?.pets[0]?.species === "dog"
    ? "上门遛狗"
    : (services[0]?.name ?? "上门喂猫"));

const resolveServiceRateFen = (
  client: null | SitterClient,
  serviceName: string,
  services: readonly SitterServiceRate[],
): number => {
  const clientRateFen =
    client && client.defaultRateFen > 0 ? client.defaultRateFen : 0;

  return (
    (client?.lastService === serviceName ? clientRateFen : 0) ||
    services.find((service) => service.name === serviceName)?.rateFen ||
    clientRateFen ||
    services[0]?.rateFen ||
    DEFAULT_RATE_FEN
  );
};

const computeDraftSubtotalYuan = (
  quantity: number,
  unitRateYuanText: string,
): string => formatYuan(Math.max(1, quantity) * yuanToFen(unitRateYuanText));

const toLineItemInputs = (
  drafts: readonly EditableInvoiceItemDraft[],
): SitterOfflineInvoiceItemInput[] =>
  drafts.map((draft) => ({
    ...(draft.id ? { id: draft.id } : {}),
    name: draft.name.trim(),
    quantity: draft.quantity,
    unitRateFen: yuanToFen(draft.unitRateYuanText),
  }));

const setExitGuard = (
  page: OfflineInvoicePageInstance,
  enabled: boolean,
): void => {
  runtimes.peek(page)?.shell?.setExitAlert(enabled, EXIT_ALERT_MESSAGE);
};

const showToast = (page: OfflineInvoicePageInstance, message: string): void => {
  runtimes.peek(page)?.shell?.showToast(message);
};

const createEmptyDraftState = (): OfflineInvoiceDraftState => ({
  ...EMPTY_CONFIRM_SHEET,
  clientDeletedSnapshot: false,
  clientFilter: "all",
  clientId: "",
  clientQuery: "",
  endDate: "",
  inputFocused: false,
  isDirty: false,
  isEditMode: false,
  itemDrafts: [],
  keyboardInset: 0,
  note: "",
  notFound: false,
  paid: false,
  scrollTop: 0,
  selectedPetIds: [],
  serviceDate: getTodayIso(),
  snapshotOwner: "",
  snapshotPet: "",
  step: "client",
  stepAnimClass: "",
  submitting: false,
});

const buildSelectableClients = (
  clients: readonly SitterClient[],
  query: string,
  filter: ClientFilterId,
  currentClientId: string,
): {
  filterChips: Array<{ active: boolean; id: ClientFilterId; label: string }>;
  rows: SelectableClientRow[];
} => {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedDigits = normalizedQuery.replace(/\D/g, "");

  const queryMatched = clients.filter((client) => {
    if (!normalizedQuery) {
      return true;
    }

    const speciesWords = client.pets
      .map((pet) => (pet.species === "dog" ? "狗狗 狗" : "猫咪 猫"))
      .join(" ");
    const haystack = [
      client.owner,
      client.phone,
      client.compound,
      client.unit,
      client.lastService,
      speciesWords,
      ...client.pets.map((pet) => `${pet.name} ${pet.breed}`),
    ]
      .join(" ")
      .toLowerCase();

    if (haystack.includes(normalizedQuery)) {
      return true;
    }

    if (normalizedDigits.length >= 3) {
      return client.phone.replace(/\D/g, "").includes(normalizedDigits);
    }

    return false;
  });

  const catMatched = queryMatched.filter((client) =>
    client.pets.some((pet) => pet.species === "cat"),
  );
  const dogMatched = queryMatched.filter((client) =>
    client.pets.some((pet) => pet.species === "dog"),
  );

  const visibleClients =
    filter === "cat"
      ? catMatched
      : filter === "dog"
        ? dogMatched
        : queryMatched;

  const rows: SelectableClientRow[] = visibleClients.map((client) => {
    const firstPet = client.pets[0];
    const { overflowCount, pills } = buildClientPetPills(client.pets, query);
    const addressText = [client.compound.trim(), client.unit.trim()]
      .filter(Boolean)
      .join(" ");

    return {
      addressParts: addressText ? tokenizeHighlight(addressText, query) : [],
      defaultRateText: `${formatYuanLabel(client.defaultRateFen)}/次`,
      hasAddress: addressText.length > 0,
      id: client.id,
      isCurrent: client.id === currentClientId,
      overflowCount,
      owner: client.owner,
      ownerParts: tokenizeHighlight(client.owner, query),
      petPills: pills,
      photoUrl: client.photoUrl,
      primarySpecies: firstPet ? firstPet.species : "cat",
    };
  });

  return {
    filterChips: [
      {
        active: filter === "all",
        id: "all",
        label: `全部 ${String(queryMatched.length)}`,
      },
      {
        active: filter === "cat",
        id: "cat",
        label: `猫咪 ${String(catMatched.length)}`,
      },
      {
        active: filter === "dog",
        id: "dog",
        label: `狗狗 ${String(dogMatched.length)}`,
      },
    ],
    rows,
  };
};

const buildDerived = (
  data: OfflineInvoicePageData,
  runtime: OfflineInvoiceRuntime,
  snapshot: V2ScheduleSnapshot,
): OfflineInvoiceDerivedData => {
  const allClients = snapshot.clients;
  const selectedClient = findClient(allClients, data.clientId);
  const isDeletedSnapshot = data.isEditMode && selectedClient === null;
  const activePetIds = selectedClient
    ? data.selectedPetIds.filter((petId) =>
        selectedClient.pets.some((pet) => pet.id === petId),
      )
    : [];
  const { filterChips, rows } = buildSelectableClients(
    allClients,
    data.clientQuery,
    data.clientFilter,
    data.clientId,
  );
  const lineInputs = toLineItemInputs(data.itemDrafts);
  const totalFen = lineInputs.reduce(
    (sum, item) => sum + item.quantity * item.unitRateFen,
    0,
  );
  const totalYuanText = formatYuan(totalFen);
  const validation = validateOfflineInvoiceInput({
    clientId: data.clientId,
    endDate: data.endDate || null,
    items: lineInputs,
    note: data.note,
    petIds: activePetIds,
    requireClient: !isDeletedSnapshot,
    requirePets: !isDeletedSnapshot,
    serviceDate: data.serviceDate,
  });
  const submitDisabled = data.submitting || !validation.valid;
  const submitLabel = data.submitting
    ? "保存中..."
    : !validation.valid
      ? !isDeletedSnapshot && activePetIds.length === 0
        ? "请至少选择一只宠物"
        : "请完善收费项目与金额"
      : data.isEditMode
        ? `保存修改 · ¥${totalYuanText}`
        : `保存线下账单 · ¥${totalYuanText}`;
  const selectedClientSub = selectedClient
    ? [selectedClient.compound.trim(), selectedClient.unit.trim()]
        .filter(Boolean)
        .join(" ") || "未填写地址"
    : "历史客户快照";
  const canGoBackToClientStep =
    data.step === "details" && !data.isEditMode && !runtime.enteredAtDetails;
  const modalTitle =
    data.step === "client"
      ? "选择客户"
      : data.isEditMode
        ? "编辑线下账单"
        : "新建线下账单";

  return {
    canAddItem: data.itemDrafts.length < MAX_OFFLINE_INVOICE_ITEMS,
    canGoBackToClientStep,
    clientCountLabel: `${String(rows.length)} 位客户`,
    clientFilterChips: filterChips,
    clientRows: rows,
    endDateDisplay: data.endDate ? formatFullCnDate(data.endDate) : "",
    hasClients: allClients.length > 0,
    itemCount: data.itemDrafts.length,
    modalTitle,
    noteCharCount: data.note.length,
    petOptions: selectedClient
      ? selectedClient.pets.map((pet) => ({
          checked: activePetIds.includes(pet.id),
          id: pet.id,
          name: pet.name,
          speciesLabel: pet.species === "cat" ? "猫" : "狗",
        }))
      : [],
    selectedClientOwner: selectedClient?.owner ?? data.snapshotOwner,
    selectedClientPetSummary: selectedClient
      ? selectedClient.pets
          .filter((pet) => activePetIds.includes(pet.id))
          .map((pet) => pet.name)
          .join(" & ")
      : data.snapshotPet,
    selectedClientPhotoUrl: selectedClient?.photoUrl ?? "",
    selectedClientSpecies: selectedClient?.pets[0]?.species ?? "cat",
    selectedClientSub,
    serviceDateDisplay: formatFullCnDate(data.serviceDate),
    servicePresets: snapshot.services.map((service) => {
      const rateFen =
        selectedClient &&
        selectedClient.lastService === service.name &&
        selectedClient.defaultRateFen > 0
          ? selectedClient.defaultRateFen
          : service.rateFen;

      return {
        name: service.name,
        rateFen,
        rateLabel: `¥${formatYuan(rateFen)}`,
      };
    }),
    submitDisabled,
    submitLabel,
    totalFen,
    totalYuanText,
  };
};

const applyPatch = (
  page: OfflineInvoicePageInstance,
  patch: Partial<OfflineInvoicePageData>,
  syncAlert = true,
): void => {
  const runtime = runtimes.get(page);
  const nextData: OfflineInvoicePageData = { ...page.data, ...patch };
  const derived = buildDerived(nextData, runtime, getScheduleSnapshot());

  if (syncAlert) {
    setExitGuard(page, nextData.isDirty);
  }

  page.setData({ ...patch, ...derived });
};

const syncDerived = (page: OfflineInvoicePageInstance): void => {
  const runtime = runtimes.get(page);
  page.setData(buildDerived(page.data, runtime, getScheduleSnapshot()));
};

const markDraftChanged = (
  page: OfflineInvoicePageInstance,
  patch: Partial<OfflineInvoicePageData>,
): void => {
  applyPatch(page, { ...patch, isDirty: true });
};

const buildDefaultItemsForClient = (
  runtime: OfflineInvoiceRuntime,
  client: SitterClient,
  services: readonly SitterServiceRate[],
): EditableInvoiceItemDraft[] => {
  const serviceName = resolveDefaultService(client, services);
  const rateFen = resolveServiceRateFen(client, serviceName, services);
  runtime.defaultRateFen = rateFen;
  const rateText = formatYuan(rateFen);

  return [
    {
      key: nextItemKey(runtime),
      name: serviceName,
      quantity: 1,
      subtotalYuanText: rateText,
      unitRateYuanText: rateText,
    },
  ];
};

const buildDraftsFromInvoice = (
  runtime: OfflineInvoiceRuntime,
  invoice: SitterOfflineInvoice,
): EditableInvoiceItemDraft[] =>
  invoice.items.map((item) => {
    const rateText = formatYuan(item.unitRateFen);

    return {
      id: item.id,
      key: item.id || nextItemKey(runtime),
      name: item.name,
      quantity: item.quantity,
      subtotalYuanText: formatYuan(item.quantity * item.unitRateFen),
      unitRateYuanText: rateText,
    };
  });

const buildStepAnimClass = (
  forward: boolean,
  runtime: OfflineInvoiceRuntime,
): string => {
  runtime.stepAnimToggle = !runtime.stepAnimToggle;

  return forward
    ? runtime.stepAnimToggle
      ? "oi-step-fwd-b"
      : "oi-step-fwd-a"
    : runtime.stepAnimToggle
      ? "oi-step-back-b"
      : "oi-step-back-a";
};

const selectClientAndAdvance = (
  page: OfflineInvoicePageInstance,
  client: SitterClient,
  animate = true,
): void => {
  const runtime = runtimes.get(page);
  const snapshot = getScheduleSnapshot();
  const isSameClient = page.data.clientId === client.id;
  const shouldKeepExistingItems =
    (isSameClient && page.data.itemDrafts.length > 0) ||
    (runtime.hasUserEditedItems && page.data.itemDrafts.length > 0);
  const nextItems = shouldKeepExistingItems
    ? page.data.itemDrafts
    : buildDefaultItemsForClient(runtime, client, snapshot.services);

  if (shouldKeepExistingItems) {
    const serviceName = resolveDefaultService(client, snapshot.services);
    runtime.defaultRateFen = resolveServiceRateFen(
      client,
      serviceName,
      snapshot.services,
    );
  }

  const nextSelectedPetIds =
    isSameClient && page.data.selectedPetIds.length > 0
      ? page.data.selectedPetIds
      : client.pets.map((pet) => pet.id);

  applyPatch(page, {
    clientDeletedSnapshot: false,
    clientId: client.id,
    isDirty: page.data.isDirty || !isSameClient,
    itemDrafts: nextItems,
    scrollTop: 0,
    selectedPetIds: nextSelectedPetIds,
    snapshotOwner: client.owner,
    snapshotPet: client.pets.map((pet) => pet.name).join(" & "),
    step: "details",
    stepAnimClass: animate ? buildStepAnimClass(true, runtime) : "",
  });
};

const initPageState = (page: OfflineInvoicePageInstance): void => {
  const runtime = runtimes.get(page);
  const snapshot = getScheduleSnapshot();
  const todayIso = getTodayIso();
  setExitGuard(page, false);
  runtime.hasUserEditedItems = false;

  if (runtime.editingInvoiceId) {
    const invoice = getOfflineInvoiceById(runtime.editingInvoiceId);

    if (!invoice) {
      applyPatch(
        page,
        {
          ...createEmptyDraftState(),
          isEditMode: true,
          loadError: "",
          loading: false,
          notFound: true,
          step: "details",
        },
        false,
      );
      return;
    }

    const client = findClient(snapshot.clients, invoice.clientId);
    const serviceName = resolveDefaultService(client, snapshot.services);
    runtime.defaultRateFen = resolveServiceRateFen(
      client,
      serviceName,
      snapshot.services,
    );
    runtime.enteredAtDetails = true;
    runtime.hasUserEditedItems = true;
    const itemDrafts = buildDraftsFromInvoice(runtime, invoice);
    const validClientPetIds = client
      ? invoice.petIds.filter((petId) =>
          client.pets.some((pet) => pet.id === petId),
        )
      : [];

    applyPatch(
      page,
      {
        ...createEmptyDraftState(),
        clientDeletedSnapshot: client === null,
        clientId: invoice.clientId,
        endDate: invoice.endDate ?? "",
        isEditMode: true,
        itemDrafts,
        loadError: "",
        loading: false,
        note: invoice.note,
        notFound: false,
        paid: invoice.paid,
        selectedPetIds:
          client !== null
            ? validClientPetIds.length > 0
              ? validClientPetIds
              : client.pets.map((pet) => pet.id)
            : invoice.petIds,
        serviceDate: invoice.serviceDate,
        snapshotOwner: invoice.owner,
        snapshotPet: invoice.pet,
        step: "details",
      },
      false,
    );
    return;
  }

  const initialServiceDate = resolveInitialServiceDate(
    runtime.prefillMonth,
    todayIso,
  );
  const prefillClient = findClient(snapshot.clients, runtime.prefillClientId);

  if (prefillClient) {
    runtime.enteredAtDetails = true;
    const itemDrafts = buildDefaultItemsForClient(
      runtime,
      prefillClient,
      snapshot.services,
    );
    applyPatch(
      page,
      {
        ...createEmptyDraftState(),
        clientId: prefillClient.id,
        itemDrafts,
        loadError: "",
        loading: false,
        selectedPetIds: prefillClient.pets.map((pet) => pet.id),
        serviceDate: initialServiceDate,
        snapshotOwner: prefillClient.owner,
        snapshotPet: prefillClient.pets.map((pet) => pet.name).join(" & "),
        step: "details",
      },
      false,
    );
    return;
  }

  runtime.enteredAtDetails = false;
  applyPatch(
    page,
    {
      ...createEmptyDraftState(),
      loadError: "",
      loading: false,
      serviceDate: initialServiceDate,
      step: "client",
    },
    false,
  );
};

const boot = (page: OfflineInvoicePageInstance): void => {
  page.setData({ notFound: false });
  void runtimes
    .peek(page)
    ?.shell?.runBoot("加载线下账单数据失败，请重试", () => {
      initPageState(page);
    });
};

const openClientAdd = (prefillOwner = ""): void => {
  const queryParams = ["nested=1", "pick=1"];

  if (prefillOwner) {
    queryParams.push(`owner=${encodeURIComponent(prefillOwner)}`);
  }

  navigateToModalPage(`/pages/v2/client-edit/index?${queryParams.join("&")}`, {
    nested: true,
  });
};

const openIntakeShare = (): void => {
  navigateToModalPage("/pages/v2/share/index?kind=intake&nested=1", {
    nested: true,
  });
};

const isValidIndex = (index: number, length: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < length;

const initialData: OfflineInvoicePageData = {
  ...createModalPageData(),
  ...createEmptyDraftState(),
  canAddItem: true,
  canGoBackToClientStep: false,
  clientCountLabel: "0 位客户",
  clientFilterChips: [
    { active: true, id: "all", label: "全部 0" },
    { active: false, id: "cat", label: "猫咪 0" },
    { active: false, id: "dog", label: "狗狗 0" },
  ],
  clientRows: [],
  endDateDisplay: "",
  hasClients: false,
  itemCount: 0,
  modalTitle: "选择客户",
  noteCharCount: 0,
  petOptions: [],
  selectedClientOwner: "",
  selectedClientPetSummary: "",
  selectedClientPhotoUrl: "",
  selectedClientSpecies: "cat",
  selectedClientSub: "",
  serviceDateDisplay: "",
  servicePresets: [],
  submitDisabled: true,
  submitLabel: "请完善收费项目与金额",
  totalFen: 0,
  totalYuanText: "0",
};

Page({
  data: initialData,

  onAddBlankItem() {
    const runtime = runtimes.get(this);

    if (this.data.itemDrafts.length >= MAX_OFFLINE_INVOICE_ITEMS) {
      showToast(
        this,
        `最多添加 ${String(MAX_OFFLINE_INVOICE_ITEMS)} 项收费项目`,
      );
      return;
    }

    tapFeedback();
    runtime.hasUserEditedItems = true;
    const rateText = formatYuan(runtime.defaultRateFen);
    markDraftChanged(this, {
      itemDrafts: [
        ...this.data.itemDrafts,
        {
          key: nextItemKey(runtime),
          name: "",
          quantity: 1,
          subtotalYuanText: rateText,
          unitRateYuanText: rateText,
        },
      ],
    });
  },

  onAddServicePreset(event: {
    currentTarget: { dataset: { name?: string; rate?: number | string } };
  }) {
    const name = (event.currentTarget.dataset.name ?? "").trim();
    const rateFen = Number(event.currentTarget.dataset.rate);

    if (!name || !Number.isFinite(rateFen) || rateFen < 100) {
      return;
    }

    const runtime = runtimes.get(this);
    const rateText = formatYuan(rateFen);
    const drafts = this.data.itemDrafts;
    const onlyDraft = drafts.length === 1 ? drafts[0] : undefined;

    if (onlyDraft && !onlyDraft.name.trim()) {
      tapFeedback();
      runtime.hasUserEditedItems = true;
      markDraftChanged(this, {
        itemDrafts: [
          {
            ...onlyDraft,
            name,
            quantity: 1,
            subtotalYuanText: rateText,
            unitRateYuanText: rateText,
          },
        ],
      });
      return;
    }

    const matchIndex = drafts.findIndex(
      (item) =>
        item.name.trim() === name &&
        yuanToFen(item.unitRateYuanText) === Math.round(rateFen),
    );

    if (matchIndex >= 0) {
      const target = drafts[matchIndex];

      if (!target) {
        return;
      }

      if (target.quantity >= MAX_OFFLINE_INVOICE_ITEM_QUANTITY) {
        showToast(
          this,
          `单项数量最多 ${String(MAX_OFFLINE_INVOICE_ITEM_QUANTITY)}`,
        );
        return;
      }

      tapFeedback();
      runtime.hasUserEditedItems = true;
      const nextQty = target.quantity + 1;
      markDraftChanged(this, {
        itemDrafts: drafts.map((item, idx) =>
          idx === matchIndex
            ? {
                ...item,
                quantity: nextQty,
                subtotalYuanText: computeDraftSubtotalYuan(
                  nextQty,
                  item.unitRateYuanText,
                ),
              }
            : item,
        ),
      });
      return;
    }

    if (drafts.length >= MAX_OFFLINE_INVOICE_ITEMS) {
      showToast(
        this,
        `最多添加 ${String(MAX_OFFLINE_INVOICE_ITEMS)} 项收费项目`,
      );
      return;
    }

    tapFeedback();
    runtime.hasUserEditedItems = true;
    markDraftChanged(this, {
      itemDrafts: [
        ...drafts,
        {
          key: nextItemKey(runtime),
          name,
          quantity: 1,
          subtotalYuanText: rateText,
          unitRateYuanText: rateText,
        },
      ],
    });
  },

  onChangeClient() {
    if (this.data.isEditMode || this.data.submitting) {
      return;
    }

    const runtime = runtimes.get(this);
    tapFeedback();
    applyPatch(
      this,
      {
        scrollTop: 0,
        step: "client",
        stepAnimClass: buildStepAnimClass(false, runtime),
      },
      false,
    );
  },

  onClearEndDate() {
    if (!this.data.endDate) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, { endDate: "" });
  },

  onClearSearch() {
    tapFeedback();
    runtimes.get(this).composing = false;
    applyPatch(this, { clientQuery: "" }, false);
  },

  async onConfirmAction(event: { type: string }) {
    const data = this.data;
    const mode = data.confirmMode;
    this.setData(EMPTY_CONFIRM_SHEET);

    if (event.type !== "confirm") {
      return;
    }

    if (mode === "discard") {
      tapFeedback();
      setExitGuard(this, false);
      this.setData({ isDirty: false });
      navigateBackModal(1);
    } else if (mode === "delete") {
      const runtime = runtimes.peek(this);
      const editingInvoiceId = runtime?.editingInvoiceId ?? "";

      if (!editingInvoiceId || data.submitting) {
        return;
      }

      const nested = runtime?.nested ?? false;
      const owner = data.selectedClientOwner || data.snapshotOwner || "客户";
      tapFeedback();
      applyPatch(this, { submitting: true }, false);

      try {
        const response = await deleteOfflineInvoice(editingInvoiceId);

        if (runtimes.has(this)) {
          setExitGuard(this, false);
          this.setData({ isDirty: false, submitting: false });
        }

        applyOfflineInvoiceDeleted({
          deletedInvoiceId: response.deletedInvoiceId || editingInvoiceId,
          nested,
          owner,
        });

        if (runtimes.has(this)) {
          navigateBackModal(1);
        }
      } catch (error) {
        if (runtimes.has(this)) {
          applyPatch(this, { submitting: false }, false);
          showToast(this, getErrorMessage(error, "删除线下账单失败，请重试"));
        }
      }
    }
  },

  onEmptyQuickAdd() {
    openClientAdd();
  },

  onEmptyResetFilter() {
    tapFeedback();
    runtimes.get(this).composing = false;
    applyPatch(this, { clientFilter: "all", clientQuery: "" }, false);
  },

  onEmptyShareIntake() {
    openIntakeShare();
  },

  onEndDateChange(event: { detail: { value: string } }) {
    const value = event.detail.value.trim();

    if (!value) {
      return;
    }

    if (value < this.data.serviceDate) {
      showToast(this, "结束日期不能早于服务日期");
      return;
    }

    tapFeedback();
    markDraftChanged(this, {
      endDate: value === this.data.serviceDate ? "" : value,
    });
  },

  onItemNameInput(event: {
    currentTarget: { dataset: { index?: number | string } };
    detail: { value: string };
  }) {
    const index = Number(event.currentTarget.dataset.index);

    if (!isValidIndex(index, this.data.itemDrafts.length)) {
      return;
    }

    runtimes.get(this).hasUserEditedItems = true;
    const value = event.detail.value;
    markDraftChanged(this, {
      itemDrafts: this.data.itemDrafts.map((item, idx) =>
        idx === index ? { ...item, name: value } : item,
      ),
    });
  },

  onItemRateInput(event: {
    currentTarget: { dataset: { index?: number | string } };
    detail: { value: string };
  }) {
    const index = Number(event.currentTarget.dataset.index);

    if (!isValidIndex(index, this.data.itemDrafts.length)) {
      return;
    }

    runtimes.get(this).hasUserEditedItems = true;
    const value = event.detail.value;
    markDraftChanged(this, {
      itemDrafts: this.data.itemDrafts.map((item, idx) =>
        idx === index
          ? {
              ...item,
              subtotalYuanText: computeDraftSubtotalYuan(item.quantity, value),
              unitRateYuanText: value,
            }
          : item,
      ),
    });
  },

  onKeyboardHeightChange(event: { detail: { height?: number } }) {
    const rawHeight =
      typeof event.detail.height === "number" &&
      Number.isFinite(event.detail.height)
        ? Math.max(0, Math.round(event.detail.height))
        : 0;
    const runtime = runtimes.get(this);

    if (rawHeight === runtime.lastKeyboardHeight) {
      return;
    }

    runtime.lastKeyboardHeight = rawHeight;
    this.setData({ keyboardInset: rawHeight });
  },

  onLeftTap() {
    if (this.data.submitting) {
      return;
    }

    tapFeedback();

    if (this.data.canGoBackToClientStep) {
      const runtime = runtimes.get(this);
      applyPatch(
        this,
        {
          scrollTop: 0,
          step: "client",
          stepAnimClass: buildStepAnimClass(false, runtime),
        },
        false,
      );
      return;
    }

    if (this.data.isDirty) {
      this.setData({
        confirmLabel: this.data.isEditMode ? "放弃修改" : "放弃草稿",
        confirmMessage: this.data.isEditMode
          ? "放弃未保存的线下账单修改？"
          : "放弃当前未保存的线下账单草稿？",
        confirmMode: "discard",
      });
    } else {
      setExitGuard(this, false);
      navigateBackModal(1);
    }
  },

  onLoad(options?: Record<string, string | undefined>) {
    const runtime = runtimes.get(this);
    runtime.editingInvoiceId = safeDecodeParam(options?.id);
    runtime.prefillClientId = runtime.editingInvoiceId
      ? ""
      : safeDecodeParam(options?.clientId);
    const rawMonth = safeDecodeParam(options?.month);
    runtime.prefillMonth = MONTH_KEY_PATTERN.test(rawMonth) ? rawMonth : "";
    runtime.nested = options?.nested === "1";
    runtime.composing = false;
    runtime.lastKeyboardHeight = 0;
    consumePendingPickedClientId();
    runtime.shell?.unbind();
    runtime.shell = bindModalShell(this);
    runtime.unsubscribe?.();
    runtime.unsubscribe = subscribeScheduleStore(() => {
      if (!this.data.loading && !this.data.loadError && !this.data.notFound) {
        syncDerived(this);
      }
    });

    if (getScheduleSnapshot().loaded) {
      initPageState(this);
    } else {
      boot(this);
    }
  },

  onNoteInput(event: { detail: { value: string } }) {
    markDraftChanged(this, { note: event.detail.value });
  },

  onQuickAddClient() {
    tapFeedback();
    openClientAdd();
  },

  onQuickAddFromSearch() {
    tapFeedback();
    openClientAdd(this.data.clientQuery.trim());
  },

  onReady() {
    runtimes.peek(this)?.shell?.sync();
  },

  onRemoveItem(event: {
    currentTarget: { dataset: { index?: number | string } };
  }) {
    const index = Number(event.currentTarget.dataset.index);

    if (
      !isValidIndex(index, this.data.itemDrafts.length) ||
      this.data.itemDrafts.length <= 1
    ) {
      return;
    }

    tapFeedback();
    runtimes.get(this).hasUserEditedItems = true;
    markDraftChanged(this, {
      itemDrafts: this.data.itemDrafts.filter((_, idx) => idx !== index),
    });
  },

  onRequestDelete() {
    if (!this.data.isEditMode || this.data.submitting) {
      return;
    }

    tapFeedback();
    const owner =
      this.data.selectedClientOwner || this.data.snapshotOwner || "该客户";
    this.setData({
      confirmLabel: "删除账单",
      confirmMessage: `确定删除「${owner}」¥${this.data.totalYuanText} 的线下账单？`,
      confirmMode: "delete",
    });
  },

  onRetry() {
    tapFeedback();
    boot(this);
  },

  onSearchBlur() {
    this.setData({ inputFocused: false });
  },

  onSearchCompositionEnd(event: { detail: { value?: string } }) {
    runtimes.get(this).composing = false;
    const nextQuery =
      typeof event.detail.value === "string"
        ? event.detail.value
        : this.data.clientQuery;
    applyPatch(this, { clientQuery: nextQuery }, false);
  },

  onSearchCompositionStart() {
    runtimes.get(this).composing = true;
  },

  onSearchFocus() {
    this.setData({ inputFocused: true });
  },

  onSearchInput(event: { detail: { value: string } }) {
    const value = event.detail.value;

    if (runtimes.get(this).composing) {
      this.setData({ clientQuery: value });
      return;
    }

    applyPatch(this, { clientQuery: value }, false);
  },

  onSelectClient(event: { currentTarget: { dataset: { id?: string } } }) {
    const clientId = event.currentTarget.dataset.id ?? "";
    const client = findClient(getScheduleSnapshot().clients, clientId);

    if (!client) {
      return;
    }

    tapFeedback();
    selectClientAndAdvance(this, client, true);
  },

  onSelectClientFilter(event: {
    currentTarget: { dataset: { filter?: string } };
  }) {
    const filter = event.currentTarget.dataset.filter;

    if (
      (filter === "all" || filter === "cat" || filter === "dog") &&
      filter !== this.data.clientFilter
    ) {
      tapFeedback();
      applyPatch(this, { clientFilter: filter }, false);
    }
  },

  onSelectPaidStatus(event: { currentTarget: { dataset: { paid?: string } } }) {
    const nextPaid = event.currentTarget.dataset.paid === "1";

    if (nextPaid === this.data.paid) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, { paid: nextPaid });
  },

  onServiceDateChange(event: { detail: { value: string } }) {
    const value = event.detail.value.trim();

    if (!value) {
      return;
    }

    tapFeedback();
    const nextEndDate =
      this.data.endDate && this.data.endDate > value ? this.data.endDate : "";
    markDraftChanged(this, {
      endDate: nextEndDate,
      serviceDate: value,
    });
  },

  onShow() {
    const runtime = runtimes.peek(this);
    runtime?.shell?.onShow();

    if (
      !this.data.loading &&
      !this.data.loadError &&
      !this.data.notFound &&
      getScheduleSnapshot().loaded
    ) {
      const pickedClientId = consumePendingPickedClientId();
      const pickedClient = pickedClientId
        ? findClient(getScheduleSnapshot().clients, pickedClientId)
        : null;

      if (pickedClient && !this.data.isEditMode) {
        selectClientAndAdvance(this, pickedClient, true);
        showToast(this, `已新建并选中 ${pickedClient.owner}`);
      } else {
        syncDerived(this);
      }
    }
  },

  onStepItemQty(event: {
    currentTarget: {
      dataset: { delta?: number | string; index?: number | string };
    };
  }) {
    const index = Number(event.currentTarget.dataset.index);
    const delta = Number(event.currentTarget.dataset.delta);

    if (
      !isValidIndex(index, this.data.itemDrafts.length) ||
      !Number.isFinite(delta)
    ) {
      return;
    }

    const current = this.data.itemDrafts[index];

    if (!current) {
      return;
    }

    const nextQty = Math.min(
      MAX_OFFLINE_INVOICE_ITEM_QUANTITY,
      Math.max(1, current.quantity + Math.trunc(delta)),
    );

    if (nextQty === current.quantity) {
      return;
    }

    tapFeedback();
    runtimes.get(this).hasUserEditedItems = true;
    markDraftChanged(this, {
      itemDrafts: this.data.itemDrafts.map((item, idx) =>
        idx === index
          ? {
              ...item,
              quantity: nextQty,
              subtotalYuanText: computeDraftSubtotalYuan(
                nextQty,
                item.unitRateYuanText,
              ),
            }
          : item,
      ),
    });
  },

  onStepItemRate(event: {
    currentTarget: {
      dataset: { delta?: number | string; index?: number | string };
    };
  }) {
    const index = Number(event.currentTarget.dataset.index);
    const deltaYuan = Number(event.currentTarget.dataset.delta);

    if (
      !isValidIndex(index, this.data.itemDrafts.length) ||
      !Number.isFinite(deltaYuan)
    ) {
      return;
    }

    tapFeedback();
    runtimes.get(this).hasUserEditedItems = true;
    markDraftChanged(this, {
      itemDrafts: this.data.itemDrafts.map((item, idx) => {
        if (idx !== index) {
          return item;
        }

        const nextRateText = stepYuanText(item.unitRateYuanText, deltaYuan);

        return {
          ...item,
          subtotalYuanText: computeDraftSubtotalYuan(
            item.quantity,
            nextRateText,
          ),
          unitRateYuanText: nextRateText,
        };
      }),
    });
  },

  async onSubmit() {
    const data = this.data;

    if (data.submitting || data.loading || data.notFound) {
      return;
    }

    const runtime = runtimes.get(this);
    const snapshot = getScheduleSnapshot();
    const selectedClient = findClient(snapshot.clients, data.clientId);
    const isDeletedSnapshot = data.isEditMode && selectedClient === null;
    const activePetIds = selectedClient
      ? data.selectedPetIds.filter((petId) =>
          selectedClient.pets.some((pet) => pet.id === petId),
        )
      : [];
    const items = toLineItemInputs(data.itemDrafts);
    const normalizedEndDate =
      data.endDate && data.endDate !== data.serviceDate ? data.endDate : null;
    const validation = validateOfflineInvoiceInput({
      clientId: data.clientId,
      endDate: normalizedEndDate,
      items,
      note: data.note,
      petIds: activePetIds,
      requireClient: !isDeletedSnapshot,
      requirePets: !isDeletedSnapshot,
      serviceDate: data.serviceDate,
    });

    if (!validation.valid) {
      showToast(this, validation.error);
      return;
    }

    const nested = runtime.nested;
    const editingInvoiceId = runtime.editingInvoiceId;
    tapFeedback();
    applyPatch(this, { submitting: true }, false);

    try {
      if (data.isEditMode && editingInvoiceId) {
        const updated = await updateOfflineInvoice(editingInvoiceId, {
          endDate: normalizedEndDate,
          items,
          note: data.note.trim(),
          paid: data.paid,
          ...(!isDeletedSnapshot ? { petIds: activePetIds } : {}),
          serviceDate: data.serviceDate,
        });

        if (runtimes.has(this)) {
          setExitGuard(this, false);
          this.setData({ isDirty: false, submitting: false });
        }

        applyOfflineInvoiceUpdated(updated, {
          nested,
          toastMessage: "已保存线下账单",
        });
      } else {
        const created = await createOfflineInvoice({
          clientId: data.clientId,
          ...(normalizedEndDate ? { endDate: normalizedEndDate } : {}),
          items,
          note: data.note.trim(),
          paid: data.paid,
          petIds: activePetIds,
          serviceDate: data.serviceDate,
        });

        if (runtimes.has(this)) {
          setExitGuard(this, false);
          this.setData({ isDirty: false, submitting: false });
        }

        applyOfflineInvoiceCreated(created);
      }

      if (runtimes.has(this)) {
        navigateBackModal(1);
      }
    } catch (error) {
      if (runtimes.has(this)) {
        applyPatch(this, { submitting: false }, false);
        showToast(this, getErrorMessage(error, "保存线下账单失败，请重试"));
      }
    }
  },

  onToastDismiss() {
    runtimes.peek(this)?.shell?.dismissToast();
  },

  onTogglePet(event: { currentTarget: { dataset: { id?: string } } }) {
    const petId = event.currentTarget.dataset.id ?? "";

    if (!petId || this.data.clientDeletedSnapshot) {
      return;
    }

    tapFeedback();
    const exists = this.data.selectedPetIds.includes(petId);
    const nextPetIds = exists
      ? this.data.selectedPetIds.filter((id) => id !== petId)
      : [...this.data.selectedPetIds, petId];
    markDraftChanged(this, { selectedPetIds: nextPetIds });
  },

  onUnload() {
    const runtime = runtimes.peek(this);

    if (runtime) {
      consumePendingPickedClientId();
      runtime.shell?.unbind();
      runtime.unsubscribe?.();
      runtimes.delete(this);
    }
  },
});
