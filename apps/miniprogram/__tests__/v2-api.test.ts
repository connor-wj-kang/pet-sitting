import {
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
} from "@miniprogram/utils/v2/api.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MockApp = {
  clearSession: ReturnType<typeof vi.fn>;
  ensureAuth: ReturnType<typeof vi.fn>;
  globalData: { apiBase: string };
};

type MockWx = {
  request: ReturnType<typeof vi.fn<(options: MockWxRequestOptions) => void>>;
  uploadFile: ReturnType<typeof vi.fn<(options: MockWxUploadOptions) => void>>;
};

type MockWxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  header?: Record<string, string>;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  timeout?: number;
  url: string;
};

type MockWxUploadOptions = {
  fail?: (error: { errMsg?: string }) => void;
  filePath: string;
  header?: Record<string, string>;
  name: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  timeout?: number;
  url: string;
};

const sampleClientDto = {
  accessHint: "指纹锁",
  compound: "绿城桂花城",
  createdAt: 1000,
  defaultChecklist: ["喂粮换水"],
  defaultRateFen: 6800,
  hasAccessCode: true,
  id: "c1",
  lastService: "上门喂猫",
  latitude: 30.27,
  longitude: 120.15,
  owner: "陈女士",
  pets: [{ breed: "橘猫", id: "p1", name: "橘子", species: "cat" }],
  phone: "13800138000",
  photoPath: "storage:img1",
  photoUrl: "/uploads/cat.jpg",
  unit: "6栋1402",
  updatedAt: 2000,
  vet: "瑞鹏宠物医院",
};

const sampleVisitDto = {
  accessHint: "指纹锁",
  address: "绿城桂花城 6栋1402",
  area: "绿城桂花城",
  batchId: "b1",
  checklist: [{ done: true, text: "喂粮换水" }],
  clientId: "c1",
  createdAt: 1000,
  date: "2030-06-15",
  durationMinutes: 30,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_v1",
  latitude: 30.27,
  longitude: 120.15,
  note: "拌半片药",
  owner: "陈女士",
  paid: false,
  pet: "橘子",
  petIds: ["p1"],
  photoPath: "storage:img1",
  photoPaths: ["storage:p1"],
  photoUrl: "https://api.homepet.cn/api/storage/img1",
  photoUrls: ["/uploads/proof1.jpg"],
  rateFen: 6800,
  reportShareCode: "rep_1",
  service: "上门喂猫",
  species: "cat",
  start: "08:30",
  status: "live",
  tags: ["meds", "cat"],
  tripId: "t1",
  updatedAt: 2000,
  vet: "瑞鹏宠物医院",
};

const sampleTripDto = {
  batchId: "b1",
  clientId: "c1",
  createdAt: 1000,
  id: "t1",
  invoiceShareCode: "inv_t1",
  owner: "陈女士",
  paid: false,
  pet: "橘子",
  service: "上门喂猫",
  totalFen: 13600,
  updatedAt: 2000,
  visitIds: ["v1", "v2"],
};

const sampleServiceDto = {
  createdAt: 1000,
  durationMinutes: 30,
  id: "s1",
  isCustom: false,
  name: "上门喂猫",
  rateFen: 6800,
  sortOrder: 0,
  updatedAt: 2000,
};

describe("miniprogram utils/v2/api", () => {
  let app: MockApp;
  let wxMock: MockWx;

  const mockNextSuccess = (payload: unknown, statusCode = 200) => {
    wxMock.request.mockImplementationOnce((options) => {
      options.success?.({ data: { data: payload }, statusCode });
    });
  };

  beforeEach(() => {
    app = {
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("sitter-token"),
      globalData: { apiBase: "https://site.homepet.cn" },
    };
    wxMock = {
      request: vi.fn<(options: MockWxRequestOptions) => void>(),
      uploadFile: vi.fn<(options: MockWxUploadOptions) => void>(),
    };
    Object.assign(globalThis, {
      getApp: () => app,
      wx: wxMock,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("loads schedule bootstrap and saves service catalog", async () => {
    mockNextSuccess({
      clients: [sampleClientDto],
      services: [sampleServiceDto],
      sitter: {
        avatar: "/uploads/avatar.jpg",
        id: "u1",
        name: "Jordan",
        verified: true,
      },
      trips: [sampleTripDto],
      visits: [sampleVisitDto],
    });

    const bootstrap = await fetchScheduleBootstrap();
    expect(bootstrap.sitter.avatar).toBe(
      "https://site.homepet.cn/uploads/avatar.jpg",
    );
    expect(bootstrap.clients[0]?.photoUrl).toBe(
      "https://site.homepet.cn/uploads/cat.jpg",
    );
    expect(bootstrap.visits[0]?.photoUrls).toEqual([
      "https://site.homepet.cn/uploads/proof1.jpg",
    ]);
    expect(bootstrap.trips[0]?.visitIds).toEqual(["v1", "v2"]);
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        header: {
          Authorization: "Bearer sitter-token",
          "content-type": "application/json",
        },
        method: "GET",
        url: "https://site.homepet.cn/v1/sitter/schedule/bootstrap",
      }),
    );

    mockNextSuccess({ services: [sampleServiceDto] });
    const saved = await saveServiceRates([
      { durationMinutes: 30, isCustom: false, name: "上门喂猫", rateFen: 6800 },
    ]);
    expect(saved.services).toHaveLength(1);
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "https://site.homepet.cn/v1/sitter/schedule/services",
      }),
    );
  });

  it("calls client create, update, delete, restore, and access endpoints", async () => {
    mockNextSuccess(sampleClientDto, 201);
    const created = await createScheduleClient({
      owner: "陈女士",
      pets: [{ breed: "橘猫", id: "p1", name: "橘子", species: "cat" }],
    });
    expect(created.id).toBe("c1");
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "https://site.homepet.cn/v1/sitter/schedule/clients",
      }),
    );

    mockNextSuccess({ client: sampleClientDto, updatedVisitIds: ["v1"] });
    const updated = await updateScheduleClient("c/1", { owner: "陈女士" });
    expect(updated.updatedVisitIds).toEqual(["v1"]);
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: "https://site.homepet.cn/v1/sitter/schedule/clients/c%2F1/update",
      }),
    );

    mockNextSuccess({
      deletedClientId: "c1",
      removedTripIds: ["t1"],
      removedVisitIds: ["v1"],
    });
    const deleted = await deleteScheduleClient("c1");
    expect(deleted.deletedClientId).toBe("c1");

    mockNextSuccess({
      client: sampleClientDto,
      restoredTripIds: ["t1"],
      restoredVisitIds: ["v1"],
    });
    const restored = await restoreScheduleClient("c1");
    expect(restored.restoredVisitIds).toEqual(["v1"]);

    mockNextSuccess({ accessCode: "7042*", accessHint: "指纹锁" });
    const access = await fetchClientAccess("c1");
    expect(access).toEqual({ accessCode: "7042*", accessHint: "指纹锁" });
  });

  it("calls visit batch, undo, update, delete, access, trip paid, and report endpoints", async () => {
    mockNextSuccess(
      { batchId: "b1", trip: sampleTripDto, visits: [sampleVisitDto] },
      201,
    );
    const batch = await createVisitBatch({
      clientId: "c1",
      dates: ["2030-06-15"],
      paid: false,
      petIds: ["p1"],
      rateFen: 6800,
      service: "上门喂猫",
      slots: [{ start: "08:30" }],
    });
    expect(batch.batchId).toBe("b1");
    expect(batch.trip?.id).toBe("t1");

    mockNextSuccess({ removedTripId: "t1", removedVisitIds: ["v1"] });
    const undone = await undoVisitBatch("b1");
    expect(undone.removedTripId).toBe("t1");
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: "https://site.homepet.cn/v1/sitter/schedule/batches/b1/undo",
      }),
    );

    mockNextSuccess({
      trip: null,
      visit: { ...sampleVisitDto, status: "done" },
    });
    const updatedVisit = await updateScheduleVisit("v1", { status: "done" });
    expect(updatedVisit.visit.status).toBe("done");
    expect(updatedVisit.trip).toBeNull();

    mockNextSuccess({ deletedVisitId: "v1", trip: sampleTripDto });
    const deletedVisit = await deleteScheduleVisit("v1");
    expect(deletedVisit.deletedVisitId).toBe("v1");

    mockNextSuccess({ accessCode: "4821#", accessHint: "入户密码锁" });
    const visitAccess = await fetchVisitAccess("v1");
    expect(visitAccess.accessCode).toBe("4821#");

    mockNextSuccess({
      trip: { ...sampleTripDto, paid: true },
      visitIds: ["v1"],
    });
    const paidTrip = await updateTripPaid("t1", true);
    expect(paidTrip.trip.paid).toBe(true);
    expect(paidTrip.visitIds).toEqual(["v1"]);

    mockNextSuccess({ reportId: "r1", shareCode: "rep_code" }, 201);
    const report = await createVisitReport("v1");
    expect(report).toEqual({ reportId: "r1", shareCode: "rep_code" });
  });

  it("calls intake invite, public intake, public invoice, and upload helpers", async () => {
    mockNextSuccess(
      { code: "inc_1", expiresAt: 999999, sitterName: "Jordan" },
      201,
    );
    const invite = await createIntakeInvite();
    expect(invite.code).toBe("inc_1");

    app.ensureAuth.mockClear();

    mockNextSuccess({
      expiresAt: 999999,
      sitterAvatar: "/uploads/s.jpg",
      sitterName: "Jordan",
      status: "OPEN",
    });
    const intakeInfo = await fetchPublicIntake("inc_1");
    expect(intakeInfo.status).toBe("OPEN");
    expect(intakeInfo.sitterAvatar).toBe(
      "https://site.homepet.cn/uploads/s.jpg",
    );
    expect(app.ensureAuth).not.toHaveBeenCalled();

    mockNextSuccess({
      expiresAt: 999999,
      sitterAvatar: "/uploads/s.jpg",
      sitterName: "Jordan",
      status: "EXPIRED",
    });
    expect((await fetchPublicIntake("inc_2")).status).toBe("EXPIRED");

    mockNextSuccess({
      expiresAt: 999999,
      sitterAvatar: "",
      sitterName: "Jordan",
      status: "INVALID",
    });
    expect((await fetchPublicIntake("inc_3")).status).toBe("OPEN");

    mockNextSuccess({ ok: true, status: "SUBMITTED" }, 201);
    const submitted = await submitPublicIntake("inc_1", {
      owner: "林薇",
      pets: [{ breed: "布偶", id: "p1", name: "年糕", species: "cat" }],
      photoPath: "storage:intake_pet_1",
    });
    expect(submitted).toEqual({ ok: true, status: "SUBMITTED" });
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          owner: "林薇",
          pets: [{ breed: "布偶", id: "p1", name: "年糕", species: "cat" }],
          photoPath: "storage:intake_pet_1",
        },
        method: "POST",
        url: "https://site.homepet.cn/v1/public/intake/inc_1",
      }),
    );
    expect(app.ensureAuth).not.toHaveBeenCalled();

    mockNextSuccess({
      items: [
        {
          date: "2030-06-15",
          durationMinutes: 30,
          rateFen: 6800,
          start: "08:30",
          status: "upcoming",
        },
      ],
      kind: "trip",
      ownerName: "周女士",
      paid: false,
      petNames: "橘子 & 味增",
      service: "上门喂猫",
      shareCode: "inv_t1",
      sitterAvatar: "/uploads/s.jpg",
      sitterName: "Jordan",
      totalFen: 6800,
    });
    const invoice = await fetchPublicInvoice("inv_t1");
    expect(invoice.kind).toBe("trip");
    expect(invoice.items).toHaveLength(1);
    expect(app.ensureAuth).not.toHaveBeenCalled();

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: JSON.stringify({
          data: {
            path: "storage:abc",
            storageId: "abc",
            url: "/uploads/abc.jpg",
          },
        }),
        statusCode: 200,
      });
    });
    const photo = await uploadSchedulePhoto("wxfile://tmp.jpg");
    expect(photo).toEqual({
      path: "storage:abc",
      storageId: "abc",
      url: "https://site.homepet.cn/uploads/abc.jpg",
    });
  });

  it("supports fallback DTO field names and rejects malformed payloads", async () => {
    mockNextSuccess({
      clients: [
        {
          _id: "c_legacy",
          owner: "王女士",
          pets: [{ breed: "金毛", id: "p9", name: "豆豆", species: "dog" }],
          photo: "/uploads/dog.jpg",
        },
      ],
      services: [{ _id: "s_legacy", name: "上门遛狗", rateFen: 8800 }],
      sitter: { _id: "u_legacy", name: "小王" },
      trips: [{ _id: "t_legacy", clientId: "c_legacy", owner: "王女士" }],
      visits: [
        {
          _id: "v_legacy",
          clientId: "c_legacy",
          date: "2030-06-15",
          photo: "/uploads/dog.jpg",
          photos: ["/uploads/p1.jpg"],
          species: "dog",
          status: "unknown",
        },
      ],
    });

    const bootstrap = await fetchScheduleBootstrap();
    expect(bootstrap.clients[0]?.id).toBe("c_legacy");
    expect(bootstrap.clients[0]?.photoUrl).toBe(
      "https://site.homepet.cn/uploads/dog.jpg",
    );
    expect(bootstrap.visits[0]?.status).toBe("upcoming");
    expect(bootstrap.visits[0]?.photoUrls).toEqual([
      "https://site.homepet.cn/uploads/p1.jpg",
    ]);

    mockNextSuccess("not-an-object");
    await expect(fetchScheduleBootstrap()).rejects.toThrow(
      "日程初始化数据格式不正确",
    );

    mockNextSuccess({ owner: "missing-id" });
    await expect(
      createScheduleClient({
        owner: "missing-id",
        pets: [{ breed: "", id: "p1", name: "猫", species: "cat" }],
      }),
    ).rejects.toThrow("记录缺少标识字段");
  });

  it("calls offline invoice create, update, delete, restore, bootstrap parsing, and offline public invoice", async () => {
    const sampleOfflineDto = {
      clientId: "c1",
      createdAt: 1000,
      endDate: "2030-06-18",
      id: "oi1",
      invoiceShareCode: "inv_oi1",
      items: [{ id: "i1", name: "上门喂猫", quantity: 2, unitRateFen: 6800 }],
      note: "线下结清",
      owner: "陈女士",
      paid: true,
      paidAt: 1500,
      pet: "橘子",
      petIds: ["p1"],
      service: "上门喂猫",
      serviceDate: "2030-06-15",
      totalFen: 13600,
      updatedAt: 2000,
    };

    mockNextSuccess({
      clients: [sampleClientDto],
      offlineInvoices: [sampleOfflineDto],
      services: [sampleServiceDto],
      sitter: { avatar: "", id: "u1", name: "Jordan", verified: true },
      trips: [],
      visits: [],
    });
    const bootstrap = await fetchScheduleBootstrap();
    expect(bootstrap.offlineInvoices).toHaveLength(1);
    expect(bootstrap.offlineInvoices[0]?.endDate).toBe("2030-06-18");

    mockNextSuccess(sampleOfflineDto, 201);
    const created = await createOfflineInvoice({
      clientId: "c1",
      endDate: "2030-06-18",
      items: [{ name: "上门喂猫", quantity: 2, unitRateFen: 6800 }],
      note: "线下结清",
      paid: true,
      petIds: ["p1"],
      serviceDate: "2030-06-15",
    });
    expect(created.id).toBe("oi1");
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "https://site.homepet.cn/v1/sitter/schedule/offline-invoices",
      }),
    );

    mockNextSuccess({ ...sampleOfflineDto, paid: false, paidAt: null });
    const updated = await updateOfflineInvoice("oi/1", { paid: false });
    expect(updated.paid).toBe(false);
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: "https://site.homepet.cn/v1/sitter/schedule/offline-invoices/oi%2F1/update",
      }),
    );

    mockNextSuccess({ deletedInvoiceId: "oi1" });
    const deleted = await deleteOfflineInvoice("oi1");
    expect(deleted.deletedInvoiceId).toBe("oi1");

    mockNextSuccess(sampleOfflineDto);
    const restored = await restoreOfflineInvoice("oi1");
    expect(restored.id).toBe("oi1");

    mockNextSuccess({
      endDate: "2030-06-18",
      items: [],
      kind: "offline",
      lineItems: [
        { amountFen: 13600, name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
      ],
      note: "线下结清",
      ownerName: "陈女士",
      paid: true,
      petNames: "橘子",
      service: "上门喂猫",
      serviceDate: "2030-06-15",
      shareCode: "inv_oi1",
      sitterAvatar: "",
      sitterName: "Jordan",
      totalFen: 13600,
    });
    const publicOffline = await fetchPublicInvoice("inv_oi1");
    expect(publicOffline.kind).toBe("offline");
    expect(publicOffline.lineItems).toHaveLength(1);
    expect(publicOffline.serviceDate).toBe("2030-06-15");
    expect(publicOffline.note).toBe("线下结清");
  });
});
