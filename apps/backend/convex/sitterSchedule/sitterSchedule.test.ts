import { describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";

import { internal } from "../_generated/api";
import { isEncryptedPii } from "../lib/piiCrypto";
import { getShanghaiDateString } from "../lib/time";
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
} from "../test.setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const MP4_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00,
]);
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const uploadTestVideo = async (
  t: ReturnType<typeof createTestConvex>,
  token: string,
): Promise<{ path: string; storageId: string; url: string }> => {
  const form = new FormData();
  form.append("file", new Blob([MP4_BYTES]), "pet.mp4");

  const response = await t.fetch("/v1/uploads/video", {
    body: form,
    headers: { Authorization: `Bearer ${token}` },
    method: "POST",
  });
  expect(response.status).toBe(200);

  const payload = (await response.json()) as {
    data: { path: string; storageId: string; url: string };
  };

  return payload.data;
};

const uploadTestImage = async (
  t: ReturnType<typeof createTestConvex>,
  token: string,
  filename = "pet.png",
  salt = 1,
): Promise<{ path: string; storageId: string; url: string }> => {
  const bytes = new Uint8Array([...PNG_BYTES, salt]);
  const form = new FormData();
  form.append("file", new Blob([bytes]), filename);

  const response = await t.fetch("/v1/uploads", {
    body: form,
    headers: { Authorization: `Bearer ${token}` },
    method: "POST",
  });
  expect(response.status).toBe(200);

  const payload = (await response.json()) as {
    data: { path: string; storageId: string; url: string };
  };

  return payload.data;
};

describe("sitterSchedule domain", () => {
  test("bootstraps default service catalog idempotently and updates catalog for future bookings only", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitter = await createTestUserSession(t, {
      user: {
        name: "林宠护师",
        ownerVerified: true,
      },
    });
    const otherSitter = await createTestUserSession(t, {
      user: { name: "其他宠护师" },
    });

    const unauth = await http.get("/v1/sitter/schedule/bootstrap");
    expect(unauth.status).toBe(401);

    const firstBoot = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    expect(firstBoot.status).toBe(200);
    const bootData = (
      firstBoot.json as {
        data: {
          clients: unknown[];
          services: Array<{
            durationMinutes: number;
            id: string;
            isCustom: boolean;
            name: string;
            rateFen: number;
            sortOrder: number;
          }>;
          sitter: {
            avatar: string;
            id: string;
            name: string;
            verified: boolean;
          };
          trips: unknown[];
          visits: unknown[];
        };
      }
    ).data;

    expect(bootData.sitter).toEqual({
      avatar: "",
      id: sitter.userId,
      name: "林宠护师",
      verified: true,
    });
    expect(
      bootData.services.map((s) => [s.name, s.durationMinutes, s.rateFen]),
    ).toEqual([
      ["上门喂猫", 30, 6800],
      ["上门遛狗", 45, 8800],
      ["基础陪玩", 30, 7500],
      ["长时遛狗", 60, 11800],
      ["节日特护", 60, 15800],
    ]);
    expect(bootData.clients).toEqual([]);
    expect(bootData.visits).toEqual([]);
    expect(bootData.trips).toEqual([]);

    const secondBoot = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    expect(secondBoot.status).toBe(200);
    expect(
      (secondBoot.json as { data: { services: unknown[] } }).data.services,
    ).toHaveLength(5);

    const noopSeed = await t.mutation(
      internal.sitterSchedule.ops.ensureDefaultServices,
      { now: Date.now(), sitterId: sitter.userId },
    );
    expect(noopSeed).toHaveLength(5);

    const clientRes = await http.post("/v1/sitter/schedule/clients", {
      body: {
        owner: "周女士",
        pets: [{ breed: "英短", name: "橘子", species: "cat" }],
      },
      token: sitter.token,
    });
    expect(clientRes.status).toBe(201);
    const client = (
      clientRes.json as { data: { id: string; pets: Array<{ id: string }> } }
    ).data;
    const todayIso = getShanghaiDateString(Date.now());

    const beforeEditBatch = await http.post(
      "/v1/sitter/schedule/visits/batch",
      {
        body: {
          clientId: client.id,
          dates: [todayIso],
          paid: false,
          petIds: [client.pets[0]?.id],
          rateFen: 6800,
          service: "上门喂猫",
          slots: [{ start: "09:00" }],
        },
        token: sitter.token,
      },
    );
    expect(beforeEditBatch.status).toBe(201);
    const existingVisit = (
      beforeEditBatch.json as {
        data: {
          visits: Array<{
            durationMinutes: number;
            id: string;
            rateFen: number;
          }>;
        };
      }
    ).data.visits[0];
    expect(existingVisit?.durationMinutes).toBe(30);
    expect(existingVisit?.rateFen).toBe(6800);

    const firstSvc = bootData.services[0];
    const secondSvc = bootData.services[1];
    expect(firstSvc).toBeDefined();
    expect(secondSvc).toBeDefined();

    const saveRes = await http.post("/v1/sitter/schedule/services", {
      body: {
        services: [
          {
            durationMinutes: 40,
            id: firstSvc?.id,
            isCustom: false,
            name: "上门喂猫",
            rateFen: 7800,
          },
          {
            durationMinutes: secondSvc?.durationMinutes,
            id: secondSvc?.id,
            isCustom: false,
            name: secondSvc?.name,
            rateFen: secondSvc?.rateFen,
          },
          {
            durationMinutes: 50,
            name: "老年猫护理",
            rateFen: 12800,
          },
        ],
      },
      token: sitter.token,
    });
    expect(saveRes.status).toBe(200);
    const savedServices = (
      saveRes.json as {
        data: {
          services: Array<{
            durationMinutes: number;
            id: string;
            isCustom: boolean;
            name: string;
            rateFen: number;
            sortOrder: number;
          }>;
        };
      }
    ).data.services;
    expect(savedServices).toHaveLength(3);
    expect(savedServices[0]?.rateFen).toBe(7800);
    expect(savedServices[2]?.name).toBe("老年猫护理");
    expect(savedServices[2]?.isCustom).toBe(true);

    const afterEditBatch = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: client.id,
        dates: [getShanghaiDateString(Date.now() + DAY_MS)],
        paid: false,
        petIds: [client.pets[0]?.id],
        rateFen: 7800,
        service: "上门喂猫",
        slots: [{ start: "10:00" }],
      },
      token: sitter.token,
    });
    expect(afterEditBatch.status).toBe(201);
    const futureVisit = (
      afterEditBatch.json as {
        data: { visits: Array<{ durationMinutes: number; rateFen: number }> };
      }
    ).data.visits[0];
    expect(futureVisit?.durationMinutes).toBe(40);
    expect(futureVisit?.rateFen).toBe(7800);

    const bootAfter = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    const allVisits = (
      bootAfter.json as {
        data: {
          visits: Array<{
            durationMinutes: number;
            id: string;
            rateFen: number;
          }>;
        };
      }
    ).data.visits;
    const preservedVisit = allVisits.find((v) => v.id === existingVisit?.id);
    expect(preservedVisit?.durationMinutes).toBe(30);
    expect(preservedVisit?.rateFen).toBe(6800);

    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                id: firstSvc?.id,
                isCustom: false,
                name: "越权改价",
                rateFen: 6800,
              },
            ],
          },
          token: otherSitter.token,
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: { services: [] },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: Array.from({ length: 31 }, (_, i) => ({
              durationMinutes: 30,
              isCustom: true,
              name: `服务${String(i)}`,
              rateFen: 5000,
            })),
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                isCustom: true,
                name: "  ",
                rateFen: 5000,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                isCustom: true,
                name: "重复项",
                rateFen: 5000,
              },
              {
                durationMinutes: 45,
                isCustom: true,
                name: "重复项",
                rateFen: 6000,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                id: firstSvc?.id,
                isCustom: false,
                name: "A",
                rateFen: 5000,
              },
              {
                durationMinutes: 30,
                id: firstSvc?.id,
                isCustom: false,
                name: "B",
                rateFen: 5000,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                id: "bad_id",
                isCustom: true,
                name: "坏ID",
                rateFen: 5000,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                id: bootData.services[4]?.id,
                isCustom: false,
                name: "已删除服务",
                rateFen: 5000,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 2,
                isCustom: true,
                name: "太短",
                rateFen: 5000,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/services", {
          body: {
            services: [
              {
                durationMinutes: 30,
                isCustom: true,
                name: "太便宜",
                rateFen: 50,
              },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);

    await expect(
      t.mutation(internal.sitterSchedule.ops.saveServiceRates, {
        now: Date.now(),
        services: [],
        sitterId: sitter.userId,
      }),
    ).rejects.toThrow();
  });

  test("encrypts client & visit PII at rest, hides accessCode in lists, propagates edits to non-done visits, and deletes/restores atomically", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitter = await createTestUserSession(t, {
      user: { name: "王宠护师" },
    });
    const otherSitter = await createTestUserSession(t, {
      user: { name: "旁观宠护师" },
    });
    const avatarA = await uploadTestImage(t, sitter.token, "cat-a.png");
    const avatarB = await uploadTestImage(t, sitter.token, "cat-b.png");
    const otherPhoto = await uploadTestImage(t, otherSitter.token, "other.png");

    const createRes = await http.post("/v1/sitter/schedule/clients", {
      body: {
        accessCode: "4821#",
        accessHint: "入户指纹密码锁",
        compound: "绿城桂花城",
        defaultChecklist: ["喂粮换水", "铲猫砂", "喂粮换水", "  "],
        defaultRateFen: 7200,
        lastService: "上门喂猫",
        latitude: 30.281,
        longitude: 120.115,
        owner: "陈女士",
        pets: [
          { breed: "英短", id: "pet_1", name: "橘子", species: "cat" },
          { breed: "布偶", id: "pet_1", name: "味增", species: "cat" },
        ],
        phone: "138-0013-8888",
        photoPath: avatarA.path,
        unit: "6栋1402",
        vet: "瑞鹏宠物医院",
      },
      token: sitter.token,
    });
    expect(createRes.status).toBe(201);
    const createdClient = (
      createRes.json as {
        data: Record<string, unknown> & {
          accessHint: string;
          defaultChecklist: string[];
          hasAccessCode: boolean;
          id: Id<"sitterClients">;
          pets: Array<{ id: string; name: string }>;
          phone: string;
          photoPath: string;
          photoUrl: string;
          unit: string;
        };
      }
    ).data;
    expect(createdClient.hasAccessCode).toBe(true);
    expect("accessCode" in createdClient).toBe(false);
    expect(createdClient.accessHint).toBe("入户指纹密码锁");
    expect(createdClient.phone).toBe("138-0013-8888");
    expect(createdClient.unit).toBe("6栋1402");
    expect(createdClient.photoPath).toBe(avatarA.path);
    expect(createdClient.photoUrl.length).toBeGreaterThan(0);
    expect(createdClient.defaultChecklist).toEqual(["喂粮换水", "铲猫砂"]);
    expect(createdClient.pets).toHaveLength(2);
    expect(createdClient.pets[0]?.id).toBe("pet_1");
    expect(createdClient.pets[1]?.id).not.toBe("pet_1");

    const rawClient = await t.run(async (ctx) => {
      return await ctx.db.get("sitterClients", createdClient.id);
    });
    expect(rawClient).not.toBeNull();
    expect(isEncryptedPii(rawClient?.phone ?? "")).toBe(true);
    expect(isEncryptedPii(rawClient?.unit ?? "")).toBe(true);
    expect(isEncryptedPii(rawClient?.accessHint ?? "")).toBe(true);
    expect(isEncryptedPii(rawClient?.accessCode ?? "")).toBe(true);
    expect(rawClient?.phone).not.toContain("138-0013-8888");
    expect(rawClient?.unit).not.toContain("6栋1402");
    expect(rawClient?.accessHint).not.toContain("指纹");
    expect(rawClient?.accessCode).not.toContain("4821#");

    const revealClient = await http.get(
      `/v1/sitter/schedule/clients/${createdClient.id}/access`,
      { token: sitter.token },
    );
    expect(revealClient.status).toBe(200);
    expect(revealClient.headers["cache-control"]).toBe("no-store");
    expect(revealClient.json).toEqual({
      data: {
        accessCode: "4821#",
        accessHint: "入户指纹密码锁",
      },
    });

    const d1 = getShanghaiDateString(Date.now());
    const d2 = getShanghaiDateString(Date.now() + DAY_MS);
    const d3 = getShanghaiDateString(Date.now() + 2 * DAY_MS);
    const d4 = getShanghaiDateString(Date.now() + 3 * DAY_MS);

    const partialTripBatch = await http.post(
      "/v1/sitter/schedule/visits/batch",
      {
        body: {
          clientId: createdClient.id,
          dates: [d1, d2],
          note: "注意喂半片关节药",
          paid: false,
          petIds: [createdClient.pets[0]?.id],
          rateFen: 7200,
          service: "上门喂猫",
          slots: [{ start: "09:00" }],
        },
        token: sitter.token,
      },
    );
    expect(partialTripBatch.status).toBe(201);
    const partialBatchData = (
      partialTripBatch.json as {
        data: {
          trip: { id: Id<"sitterTrips">; totalFen: number };
          visits: Array<{ id: Id<"sitterVisits">; tags: string[] }>;
        };
      }
    ).data;
    const doneVisitId = partialBatchData.visits[0]?.id;
    const upcomingInPartialTripId = partialBatchData.visits[1]?.id;
    expect(partialBatchData.visits[0]?.tags).toEqual(["meds", "cat"]);
    expect(doneVisitId).toBeDefined();
    expect(upcomingInPartialTripId).toBeDefined();

    const fullUpcomingTripBatch = await http.post(
      "/v1/sitter/schedule/visits/batch",
      {
        body: {
          clientId: createdClient.id,
          dates: [d3, d4],
          paid: false,
          petIds: createdClient.pets.map((p) => p.id),
          rateFen: 7200,
          service: "上门喂猫",
          slots: [{ start: "18:00" }],
        },
        token: sitter.token,
      },
    );
    expect(fullUpcomingTripBatch.status).toBe(201);
    const fullTripData = (
      fullUpcomingTripBatch.json as {
        data: {
          trip: { id: Id<"sitterTrips"> };
          visits: Array<{ id: Id<"sitterVisits"> }>;
        };
      }
    ).data;

    const markDoneRes = await http.post(
      `/v1/sitter/schedule/visits/${String(doneVisitId)}/update`,
      {
        body: { paid: true, status: "done" },
        token: sitter.token,
      },
    );
    expect(markDoneRes.status).toBe(200);

    const rawVisit = await t.run(async (ctx) => {
      return await ctx.db.get(
        "sitterVisits",
        upcomingInPartialTripId as Id<"sitterVisits">,
      );
    });
    expect(isEncryptedPii(rawVisit?.address ?? "")).toBe(true);
    expect(isEncryptedPii(rawVisit?.accessHint ?? "")).toBe(true);
    expect(isEncryptedPii(rawVisit?.accessCode ?? "")).toBe(true);

    const updatePreserveCode = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/update`,
      {
        body: {
          accessHint: "鞋柜钥匙盒",
          compound: "绿城桂花城二期",
          latitude: 30.29,
          longitude: 120.12,
          owner: "陈小姐",
          pets: [
            { breed: "英短", id: "pet_1", name: "大橘", species: "cat" },
            {
              breed: "布偶",
              id: createdClient.pets[1]?.id,
              name: "小味增",
              species: "cat",
            },
          ],
          photoPath: avatarB.path,
          unit: "8栋501",
          vet: "新瑞鹏医院",
        },
        token: sitter.token,
      },
    );
    expect(updatePreserveCode.status).toBe(200);
    const updated1 = (
      updatePreserveCode.json as {
        data: {
          client: {
            hasAccessCode: boolean;
            owner: string;
            photoPath: string;
          };
          updatedVisitIds: string[];
        };
      }
    ).data;
    expect(updated1.client.hasAccessCode).toBe(true);
    expect(updated1.client.owner).toBe("陈小姐");
    expect(updated1.client.photoPath).toBe(avatarB.path);
    expect(updated1.updatedVisitIds).toHaveLength(3);
    expect(updated1.updatedVisitIds).not.toContain(doneVisitId);

    const revealAfterPreserve = await http.get(
      `/v1/sitter/schedule/clients/${createdClient.id}/access`,
      { token: sitter.token },
    );
    expect(revealAfterPreserve.json).toEqual({
      data: { accessCode: "4821#", accessHint: "鞋柜钥匙盒" },
    });

    const revealUpcomingVisit = await http.get(
      `/v1/sitter/schedule/visits/${String(upcomingInPartialTripId)}/access`,
      { token: sitter.token },
    );
    expect(revealUpcomingVisit.status).toBe(200);
    expect(revealUpcomingVisit.headers["cache-control"]).toBe("no-store");
    expect(revealUpcomingVisit.json).toEqual({
      data: { accessCode: "4821#", accessHint: "鞋柜钥匙盒" },
    });

    const bootAfterUpdate = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    const bootVisits = (
      bootAfterUpdate.json as {
        data: {
          clients: Array<Record<string, unknown>>;
          trips: Array<{ id: string; owner: string }>;
          visits: Array<
            Record<string, unknown> & {
              address: string;
              area: string;
              hasAccessCode: boolean;
              id: string;
              owner: string;
              pet: string;
              photoPath: string;
              vet: string;
            }
          >;
        };
      }
    ).data;
    for (const c of bootVisits.clients) {
      expect("accessCode" in c).toBe(false);
    }
    for (const v of bootVisits.visits) {
      expect("accessCode" in v).toBe(false);
    }
    const doneVisitView = bootVisits.visits.find((v) => v.id === doneVisitId);
    const upcomingVisitView = bootVisits.visits.find(
      (v) => v.id === upcomingInPartialTripId,
    );
    expect(doneVisitView?.owner).toBe("陈女士");
    expect(doneVisitView?.pet).toBe("橘子");
    expect(doneVisitView?.address).toBe("绿城桂花城 6栋1402");
    expect(upcomingVisitView?.owner).toBe("陈小姐");
    expect(upcomingVisitView?.pet).toBe("大橘");
    expect(upcomingVisitView?.area).toBe("绿城桂花城二期");
    expect(upcomingVisitView?.address).toBe("绿城桂花城二期 8栋501");
    expect(upcomingVisitView?.vet).toBe("新瑞鹏医院");
    expect(upcomingVisitView?.photoPath).toBe(avatarB.path);
    expect(
      bootVisits.trips.find((tr) => tr.id === partialBatchData.trip.id)?.owner,
    ).toBe("陈小姐");

    const updateNewCodeAndPets = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/update`,
      {
        body: {
          accessCode: "9988*",
          latitude: null,
          longitude: null,
          pets: [{ breed: "柯基", name: "肉包", species: "dog" }],
          photoPath: "",
        },
        token: sitter.token,
      },
    );
    expect(updateNewCodeAndPets.status).toBe(200);
    const revealNewVisitCode = await http.get(
      `/v1/sitter/schedule/visits/${String(upcomingInPartialTripId)}/access`,
      { token: sitter.token },
    );
    expect(revealNewVisitCode.json).toEqual({
      data: { accessCode: "9988*", accessHint: "鞋柜钥匙盒" },
    });

    const clearCodeRes = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/update`,
      {
        body: { accessCode: "" },
        token: sitter.token,
      },
    );
    expect(clearCodeRes.status).toBe(200);
    expect(
      (clearCodeRes.json as { data: { client: { hasAccessCode: boolean } } })
        .data.client.hasAccessCode,
    ).toBe(false);

    const nonVisitUpdateRes = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/update`,
      {
        body: {
          defaultChecklist: ["只喂水"],
          defaultRateFen: 8800,
          lastService: "上门遛狗",
          phone: "139-9999-0000",
        },
        token: sitter.token,
      },
    );
    expect(nonVisitUpdateRes.status).toBe(200);
    expect(
      (nonVisitUpdateRes.json as { data: { updatedVisitIds: string[] } }).data
        .updatedVisitIds,
    ).toEqual([]);

    const deleteRes = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/delete`,
      { token: sitter.token },
    );
    expect(deleteRes.status).toBe(200);
    const deletedData = (
      deleteRes.json as {
        data: {
          deletedClientId: string;
          removedTripIds: string[];
          removedVisitIds: string[];
        };
      }
    ).data;
    expect(deletedData.deletedClientId).toBe(createdClient.id);
    expect(deletedData.removedVisitIds).toHaveLength(3);
    expect(deletedData.removedVisitIds).not.toContain(doneVisitId);
    expect(deletedData.removedTripIds).toEqual([fullTripData.trip.id]);

    const bootAfterDelete = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    const afterDelBoot = (
      bootAfterDelete.json as {
        data: {
          clients: unknown[];
          trips: Array<{ id: string; paid: boolean; totalFen: number }>;
          visits: Array<{ id: string }>;
        };
      }
    ).data;
    expect(afterDelBoot.clients).toHaveLength(0);
    expect(afterDelBoot.visits.map((v) => v.id)).toEqual([doneVisitId]);
    expect(afterDelBoot.trips).toHaveLength(1);
    expect(afterDelBoot.trips[0]?.id).toBe(partialBatchData.trip.id);
    expect(afterDelBoot.trips[0]?.totalFen).toBe(7200);
    expect(afterDelBoot.trips[0]?.paid).toBe(true);

    const restoreRes = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/restore`,
      { token: sitter.token },
    );
    expect(restoreRes.status).toBe(200);
    const restoredData = (
      restoreRes.json as {
        data: {
          client: { id: string };
          restoredTripIds: string[];
          restoredVisitIds: string[];
        };
      }
    ).data;
    expect(restoredData.client.id).toBe(createdClient.id);
    expect(restoredData.restoredVisitIds).toHaveLength(3);
    expect(restoredData.restoredTripIds).toEqual([fullTripData.trip.id]);

    const bootAfterRestore = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    const restoredBoot = (
      bootAfterRestore.json as {
        data: {
          clients: unknown[];
          trips: Array<{ id: string; paid: boolean; totalFen: number }>;
          visits: unknown[];
        };
      }
    ).data;
    expect(restoredBoot.clients).toHaveLength(1);
    expect(restoredBoot.visits).toHaveLength(4);
    expect(restoredBoot.trips).toHaveLength(2);
    const restoredPartialTrip = restoredBoot.trips.find(
      (tr) => tr.id === partialBatchData.trip.id,
    );
    expect(restoredPartialTrip?.totalFen).toBe(14400);
    expect(restoredPartialTrip?.paid).toBe(false);

    const restoreActiveConflict = await http.post(
      `/v1/sitter/schedule/clients/${createdClient.id}/restore`,
      { token: sitter.token },
    );
    expect(restoreActiveConflict.status).toBe(409);

    expect(
      (
        await http.post("/v1/sitter/schedule/clients", {
          body: {
            owner: "   ",
            pets: [{ name: "咪咪", species: "cat" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/clients", {
          body: {
            owner: "测试",
            pets: [{ name: "   ", species: "cat" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/clients", {
          body: {
            owner: "测试",
            pets: Array.from({ length: 13 }, (_, i) => ({
              name: `宠${String(i)}`,
              species: "cat",
            })),
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/clients", {
          body: {
            latitude: 30.2,
            longitude: null,
            owner: "测试",
            pets: [{ name: "豆豆", species: "dog" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/clients", {
          body: {
            defaultChecklist: Array.from(
              { length: 31 },
              (_, i) => `项${String(i)}`,
            ),
            owner: "测试",
            pets: [{ name: "豆豆", species: "dog" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/clients", {
          body: {
            owner: "测试",
            pets: [{ name: "豆豆", species: "dog" }],
            photoPath: otherPhoto.path,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/clients/${createdClient.id}/update`,
          {
            body: { owner: "   " },
            token: sitter.token,
          },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/clients/invalid_id/update", {
          body: { owner: "李女士" },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);
  });

  test("handles batch undo, visit updates/deletes, trip recalculation, trip paid toggle, and visit report creation", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitter = await createTestUserSession(t, {
      user: { name: "赵宠护师", serviceCommunity: "默认小区" },
    });
    const photo1 = await uploadTestImage(t, sitter.token, "visit-1.png", 1);
    const photo2 = await uploadTestImage(t, sitter.token, "visit-2.png", 2);

    const dogClientRes = await http.post("/v1/sitter/schedule/clients", {
      body: {
        accessCode: "7788#",
        accessHint: "物业取钥匙",
        compound: "保利天悦",
        owner: "苏女士",
        pets: [{ breed: "金毛", name: "饼干", species: "dog" }],
        unit: "4栋502",
      },
      token: sitter.token,
    });
    expect(dogClientRes.status).toBe(201);
    const dogClient = (
      dogClientRes.json as {
        data: {
          defaultChecklist: string[];
          defaultRateFen: number;
          id: string;
          lastService: string;
          pets: Array<{ id: string }>;
        };
      }
    ).data;
    expect(dogClient.lastService).toBe("上门遛狗");
    expect(dogClient.defaultRateFen).toBe(8800);
    expect(dogClient.defaultChecklist).toEqual([
      "遛弯30分钟",
      "换水擦爪",
      "拍视频反馈",
    ]);

    const d1 = getShanghaiDateString(Date.now());
    const d2 = getShanghaiDateString(Date.now() + DAY_MS);

    const singleBatchRes = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: dogClient.id,
        dates: [d1],
        note: "普通遛弯",
        paid: false,
        petIds: [dogClient.pets[0]?.id, dogClient.pets[0]?.id, "  "],
        rateFen: 8800,
        service: "上门遛狗",
        slots: [{ start: "08:30" }],
      },
      token: sitter.token,
    });
    expect(singleBatchRes.status).toBe(201);
    const singleBatch = (
      singleBatchRes.json as {
        data: {
          batchId: string;
          trip: null;
          visits: Array<{
            durationMinutes: number;
            id: string;
            tags: string[];
          }>;
        };
      }
    ).data;
    expect(singleBatch.trip).toBeNull();
    expect(singleBatch.visits[0]?.durationMinutes).toBe(45);
    expect(singleBatch.visits[0]?.tags).toEqual([]);

    const singleUndo = await http.post(
      `/v1/sitter/schedule/batches/${singleBatch.batchId}/undo`,
      { token: sitter.token },
    );
    expect(singleUndo.status).toBe(200);
    expect(singleUndo.json).toEqual({
      data: {
        removedTripId: null,
        removedVisitIds: [singleBatch.visits[0]?.id],
      },
    });
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/batches/${singleBatch.batchId}/undo`,
          { token: sitter.token },
        )
      ).status,
    ).toBe(404);

    const multiBatchRes = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: dogClient.id,
        dates: [d2, d1],
        note: "需要滴眼药水，门锁密码：7788# 别忘锁门",
        paid: false,
        petIds: [dogClient.pets[0]?.id],
        rateFen: 9000,
        service: "自定义护理",
        slots: [{ start: "18:00" }, { start: "08:30" }],
      },
      token: sitter.token,
    });
    expect(multiBatchRes.status).toBe(201);
    const multiBatch = (
      multiBatchRes.json as {
        data: {
          batchId: string;
          trip: {
            id: string;
            paid: boolean;
            totalFen: number;
            visitIds: string[];
          };
          visits: Array<{
            durationMinutes: number;
            id: string;
            tags: string[];
          }>;
        };
      }
    ).data;
    expect(multiBatch.visits).toHaveLength(4);
    expect(multiBatch.visits[0]?.durationMinutes).toBe(30);
    expect(multiBatch.visits[0]?.tags).toEqual(["meds"]);
    expect(multiBatch.trip.totalFen).toBe(36000);
    expect(multiBatch.trip.paid).toBe(false);
    expect(multiBatch.trip.visitIds).toHaveLength(4);

    const undoMultiBatchRes = await http.post(
      "/v1/sitter/schedule/visits/batch",
      {
        body: {
          clientId: dogClient.id,
          dates: [d1, d2],
          paid: false,
          petIds: [dogClient.pets[0]?.id],
          rateFen: 8800,
          service: "上门遛狗",
          slots: [{ start: "12:00" }],
        },
        token: sitter.token,
      },
    );
    const undoMulti = (
      undoMultiBatchRes.json as {
        data: { batchId: string; trip: { id: string } };
      }
    ).data;
    const undoTripRes = await http.post(
      `/v1/sitter/schedule/batches/${undoMulti.batchId}/undo`,
      { token: sitter.token },
    );
    expect(undoTripRes.status).toBe(200);
    expect(
      (
        undoTripRes.json as {
          data: { removedTripId: string; removedVisitIds: string[] };
        }
      ).data,
    ).toMatchObject({
      removedTripId: undoMulti.trip.id,
    });

    const v0 = multiBatch.visits[0]?.id ?? "";
    const v1 = multiBatch.visits[1]?.id ?? "";
    const v2 = multiBatch.visits[2]?.id ?? "";
    const v3 = multiBatch.visits[3]?.id ?? "";

    const updateVisitRes = await http.post(
      `/v1/sitter/schedule/visits/${v0}/update`,
      {
        body: {
          checklist: [
            { done: true, text: "遛弯30分钟" },
            { done: false, text: "换水擦爪" },
            { done: true, text: "   " },
          ],
          date: d1,
          note: "今天状态很棒，记得门锁密码 7788# 关好门",
          paid: true,
          photoPaths: [photo1.path, photo2.path],
          rateFen: 10000,
          start: "08:45",
          status: "live",
        },
        token: sitter.token,
      },
    );
    expect(updateVisitRes.status).toBe(200);
    const updatedVisitData = (
      updateVisitRes.json as {
        data: {
          trip: { paid: boolean; totalFen: number };
          visit: {
            checklist: Array<{ done: boolean; text: string }>;
            photoPaths: string[];
            photoUrls: string[];
            rateFen: number;
            status: string;
            tags: string[];
          };
        };
      }
    ).data;
    expect(updatedVisitData.visit.status).toBe("live");
    expect(updatedVisitData.visit.rateFen).toBe(10000);
    expect(updatedVisitData.visit.tags).toEqual([]);
    expect(updatedVisitData.visit.checklist).toHaveLength(2);
    expect(updatedVisitData.visit.photoPaths).toEqual([
      photo1.path,
      photo2.path,
    ]);
    expect(updatedVisitData.visit.photoUrls).toHaveLength(2);
    expect(updatedVisitData.trip.totalFen).toBe(37000);
    expect(updatedVisitData.trip.paid).toBe(false);

    const reportRes = await http.post(
      `/v1/sitter/schedule/visits/${v0}/report`,
      { token: sitter.token },
    );
    expect(reportRes.status).toBe(201);
    const reportData = (
      reportRes.json as { data: { reportId: string; shareCode: string } }
    ).data;
    expect(reportData.shareCode).toHaveLength(12);
    expect(reportData.reportId).toBeTruthy();

    const publicReportRes = await http.get(
      `/v1/public/reports/${reportData.shareCode}`,
    );
    expect(publicReportRes.status).toBe(200);
    const publicReport = (
      publicReportRes.json as {
        data: {
          report: {
            checkItems: string[];
            locationLabel: string;
            note: string;
            petName: string;
            petType: string;
            photoUrls: string[];
          };
        };
      }
    ).data.report;
    expect(publicReport.petName).toBe("饼干");
    expect(publicReport.petType).toBe("DOG");
    expect(publicReport.checkItems).toEqual(["遛弯30分钟"]);
    expect(publicReport.photoUrls).toHaveLength(2);
    expect(publicReport.locationLabel).toBe("保利天悦");
    expect(publicReport.note).not.toContain("7788#");
    expect(JSON.stringify(publicReport)).not.toContain("4栋502");

    const reportNoDoneItems = await http.post(
      `/v1/sitter/schedule/visits/${v1}/report`,
      { token: sitter.token },
    );
    expect(reportNoDoneItems.status).toBe(201);

    await http.post(`/v1/sitter/schedule/visits/${v2}/update`, {
      body: { checklist: [] },
      token: sitter.token,
    });
    const reportEmptyChecklist = await http.post(
      `/v1/sitter/schedule/visits/${v2}/report`,
      { token: sitter.token },
    );
    expect(reportEmptyChecklist.status).toBe(201);

    const tripPaidTrue = await http.post(
      `/v1/sitter/schedule/trips/${multiBatch.trip.id}/paid`,
      {
        body: { paid: true },
        token: sitter.token,
      },
    );
    expect(tripPaidTrue.status).toBe(200);
    const tripPaidData = (
      tripPaidTrue.json as {
        data: { trip: { paid: boolean }; visitIds: string[] };
      }
    ).data;
    expect(tripPaidData.trip.paid).toBe(true);
    expect(tripPaidData.visitIds).toHaveLength(4);

    const tripPaidNoop = await http.post(
      `/v1/sitter/schedule/trips/${multiBatch.trip.id}/paid`,
      {
        body: { paid: true },
        token: sitter.token,
      },
    );
    expect(tripPaidNoop.status).toBe(200);

    const delV1 = await http.post(`/v1/sitter/schedule/visits/${v1}/delete`, {
      token: sitter.token,
    });
    expect(delV1.status).toBe(200);
    expect(
      (
        delV1.json as {
          data: { deletedVisitId: string; trip: { totalFen: number } };
        }
      ).data,
    ).toMatchObject({
      deletedVisitId: v1,
      trip: { totalFen: 28000 },
    });

    await http.post(`/v1/sitter/schedule/visits/${v0}/delete`, {
      token: sitter.token,
    });
    await http.post(`/v1/sitter/schedule/visits/${v2}/delete`, {
      token: sitter.token,
    });
    const delLast = await http.post(`/v1/sitter/schedule/visits/${v3}/delete`, {
      token: sitter.token,
    });
    expect(delLast.status).toBe(200);
    expect(delLast.json).toEqual({
      data: {
        deletedVisitId: v3,
        trip: null,
      },
    });

    const delTripAgain = await http.post(
      `/v1/sitter/schedule/trips/${multiBatch.trip.id}/paid`,
      {
        body: { paid: false },
        token: sitter.token,
      },
    );
    expect(delTripAgain.status).toBe(404);

    const standaloneRes = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: dogClient.id,
        dates: [d1],
        paid: false,
        petIds: [dogClient.pets[0]?.id],
        rateFen: 8800,
        service: "上门遛狗",
        slots: [{ start: "15:00" }],
      },
      token: sitter.token,
    });
    const standaloneId = (
      standaloneRes.json as { data: { visits: Array<{ id: string }> } }
    ).data.visits[0]?.id;
    const standaloneUpd = await http.post(
      `/v1/sitter/schedule/visits/${String(standaloneId)}/update`,
      {
        body: { status: "done" },
        token: sitter.token,
      },
    );
    expect(standaloneUpd.status).toBe(200);
    expect(
      (standaloneUpd.json as { data: { trip: null } }).data.trip,
    ).toBeNull();
    const standaloneDel = await http.post(
      `/v1/sitter/schedule/visits/${String(standaloneId)}/delete`,
      { token: sitter.token },
    );
    expect(standaloneDel.status).toBe(200);
    expect(
      (standaloneDel.json as { data: { trip: null } }).data.trip,
    ).toBeNull();

    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: [d1],
            paid: false,
            petIds: ["missing_pet"],
            rateFen: 8800,
            service: "上门遛狗",
            slots: [{ start: "09:00" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: [d1],
            paid: false,
            petIds: ["   "],
            rateFen: 8800,
            service: "上门遛狗",
            slots: [{ start: "09:00" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: [d1],
            paid: false,
            petIds: [dogClient.pets[0]?.id],
            rateFen: 8800,
            service: "   ",
            slots: [{ start: "09:00" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: ["2030/06/15"],
            paid: false,
            petIds: [dogClient.pets[0]?.id],
            rateFen: 8800,
            service: "上门遛狗",
            slots: [{ start: "09:00" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: [d1],
            paid: false,
            petIds: [dogClient.pets[0]?.id],
            rateFen: 8800,
            service: "上门遛狗",
            slots: [{ start: "25:99" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: Array.from({ length: 61 }, (_, i) =>
              getShanghaiDateString(Date.now() + i * DAY_MS),
            ),
            paid: false,
            petIds: [dogClient.pets[0]?.id],
            rateFen: 8800,
            service: "上门遛狗",
            slots: [{ start: "09:00" }],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: [d1],
            paid: false,
            petIds: [dogClient.pets[0]?.id],
            rateFen: 8800,
            service: "上门遛狗",
            slots: Array.from({ length: 9 }, (_, i) => ({
              start: `0${String(i)}:00`,
            })),
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: dogClient.id,
            dates: Array.from({ length: 25 }, (_, i) =>
              getShanghaiDateString(Date.now() + i * DAY_MS),
            ),
            paid: false,
            petIds: [dogClient.pets[0]?.id],
            rateFen: 8800,
            service: "上门遛狗",
            slots: [
              { start: "08:00" },
              { start: "10:00" },
              { start: "12:00" },
              { start: "15:00" },
              { start: "18:00" },
            ],
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post(`/v1/sitter/schedule/visits/invalid_id/update`, {
          body: { status: "done" },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await http.post(`/v1/sitter/schedule/trips/invalid_id/paid`, {
          body: { paid: true },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await http.post(`/v1/sitter/schedule/visits/${v0}/update`, {
          body: { status: "done" },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);

    const activeForVal = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: dogClient.id,
        dates: [d1],
        paid: false,
        petIds: [dogClient.pets[0]?.id],
        rateFen: 8800,
        service: "上门遛狗",
        slots: [{ start: "16:00" }],
      },
      token: sitter.token,
    });
    const activeVisitId = (
      activeForVal.json as { data: { visits: Array<{ id: string }> } }
    ).data.visits[0]?.id;
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/visits/${String(activeVisitId)}/update`,
          {
            body: {
              photoPaths: Array.from({ length: 10 }, () => photo1.path),
            },
            token: sitter.token,
          },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/visits/${String(activeVisitId)}/update`,
          {
            body: {
              checklist: Array.from({ length: 31 }, (_, i) => ({
                done: false,
                text: `项目${String(i)}`,
              })),
            },
            token: sitter.token,
          },
        )
      ).status,
    ).toBe(400);

    await expect(
      t.mutation(internal.sitterSchedule.ops.undoBatch, {
        batchId: "   ",
        now: Date.now(),
        sitterId: sitter.userId,
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(internal.sitterSchedule.ops.createBatchVisits, {
        clientId: dogClient.id,
        dates: [],
        now: Date.now(),
        paid: false,
        petIds: [dogClient.pets[0]?.id ?? ""],
        rateFen: 8800,
        service: "上门遛狗",
        sitterId: sitter.userId,
        slots: [{ start: "09:00" }],
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(internal.sitterSchedule.ops.createBatchVisits, {
        clientId: dogClient.id,
        dates: [d1],
        now: Date.now(),
        paid: false,
        petIds: [dogClient.pets[0]?.id ?? ""],
        rateFen: 8800,
        service: "上门遛狗",
        sitterId: sitter.userId,
        slots: [],
      }),
    ).rejects.toThrow();
  });

  test("enforces strict cross-sitter authorization denial across all CRM endpoints", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitterA = await createTestUserSession(t, {
      user: { name: "宠护师A" },
    });
    const sitterB = await createTestUserSession(t, {
      user: { name: "宠护师B" },
    });

    const clientRes = await http.post("/v1/sitter/schedule/clients", {
      body: {
        accessCode: "1122#",
        accessHint: "密码锁",
        owner: "私密客户",
        pets: [{ name: "奶牛", species: "cat" }],
      },
      token: sitterA.token,
    });
    const client = (
      clientRes.json as { data: { id: string; pets: Array<{ id: string }> } }
    ).data;

    const d1 = getShanghaiDateString(Date.now());
    const d2 = getShanghaiDateString(Date.now() + DAY_MS);
    const batchRes = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: client.id,
        dates: [d1, d2],
        paid: false,
        petIds: [client.pets[0]?.id],
        rateFen: 6800,
        service: "上门喂猫",
        slots: [{ start: "09:00" }],
      },
      token: sitterA.token,
    });
    const batch = (
      batchRes.json as {
        data: {
          batchId: string;
          trip: { id: string };
          visits: Array<{ id: string }>;
        };
      }
    ).data;
    const visitId = batch.visits[0]?.id ?? "";

    const invoiceRes = await http.post("/v1/sitter/schedule/offline-invoices", {
      body: {
        clientId: client.id,
        items: [{ name: "上门喂猫", quantity: 2, unitRateFen: 6800 }],
        serviceDate: d1,
      },
      token: sitterA.token,
    });
    expect(invoiceRes.status).toBe(201);
    const invoiceId = (invoiceRes.json as { data: { id: string } }).data.id;

    expect(
      (
        await http.post(`/v1/sitter/schedule/clients/${client.id}/update`, {
          body: { owner: "篡改" },
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/clients/${client.id}/delete`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/clients/${client.id}/restore`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.get(`/v1/sitter/schedule/clients/${client.id}/access`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post("/v1/sitter/schedule/visits/batch", {
          body: {
            clientId: client.id,
            dates: [d1],
            paid: false,
            petIds: [client.pets[0]?.id],
            rateFen: 6800,
            service: "上门喂猫",
            slots: [{ start: "10:00" }],
          },
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/batches/${batch.batchId}/undo`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/visits/${visitId}/update`, {
          body: { status: "done" },
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/visits/${visitId}/delete`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.get(`/v1/sitter/schedule/visits/${visitId}/access`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/trips/${batch.trip.id}/paid`, {
          body: { paid: true },
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/sitter/schedule/visits/${visitId}/report`, {
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "代购猫砂", quantity: 1, unitRateFen: 4500 }],
            serviceDate: d1,
          },
          token: sitterB.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/offline-invoices/${invoiceId}/update`,
          {
            body: { paid: true },
            token: sitterB.token,
          },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/offline-invoices/${invoiceId}/delete`,
          {
            token: sitterB.token,
          },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/offline-invoices/${invoiceId}/restore`,
          {
            token: sitterB.token,
          },
        )
      ).status,
    ).toBe(403);
  });

  test("manages single-use 7-day expiring public intake invites without leaking submitted PII", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitter = await createTestUserSession(t, {
      user: { name: "周宠护师" },
    });

    await http.post("/v1/sitter/schedule/services", {
      body: {
        services: [
          {
            durationMinutes: 30,
            isCustom: false,
            name: "上门喂猫",
            rateFen: 7900,
          },
        ],
      },
      token: sitter.token,
    });

    const createdNow = Date.now();
    const inviteRes = await http.post("/v1/sitter/schedule/intake-invites", {
      token: sitter.token,
    });
    expect(inviteRes.status).toBe(201);
    const invite = (
      inviteRes.json as {
        data: { code: string; expiresAt: number; sitterName: string };
      }
    ).data;
    expect(invite.code).toHaveLength(12);
    expect(invite.sitterName).toBe("周宠护师");
    expect(invite.expiresAt).toBe(createdNow + 7 * DAY_MS);

    const openInfo = await http.get(
      `/v1/public/intake/${invite.code.toUpperCase()}`,
    );
    expect(openInfo.status).toBe(200);
    expect(openInfo.headers["cache-control"]).toBe("no-store");
    expect(openInfo.json).toEqual({
      data: {
        expiresAt: invite.expiresAt,
        sitterAvatar: "",
        sitterName: "周宠护师",
        status: "OPEN",
      },
    });

    const ownerSession = await createTestUserSession(t, {
      user: { name: "家长用户" },
    });
    const ownerPetPhoto = await uploadTestImage(
      t,
      ownerSession.token,
      "intake-pet.png",
      9,
    );
    const ownerVideo = await uploadTestVideo(t, ownerSession.token);

    const submitRes = await http.post(`/v1/public/intake/${invite.code}`, {
      body: {
        accessCode: "3391#",
        accessHint: "家长自助密码锁",
        compound: "绿城桂花城",
        defaultChecklist: ["主食罐+冻干", "铲猫砂"],
        latitude: 30.28,
        longitude: 120.11,
        owner: "陈雨桐",
        pets: [
          { breed: "银渐层", name: "豆包", species: "cat" },
          { breed: "布偶", name: "汤圆", species: "cat" },
        ],
        phone: "137-1111-2222",
        photoPath: ownerPetPhoto.path,
        unit: "3栋502",
        vet: "瑞鹏动物医院",
      },
    });
    expect(submitRes.status).toBe(201);
    expect(submitRes.json).toEqual({
      data: { ok: true, status: "SUBMITTED" },
    });

    const afterSubmitInfo = await http.get(`/v1/public/intake/${invite.code}`);
    expect(afterSubmitInfo.status).toBe(200);
    const afterSubmitPayload = (
      afterSubmitInfo.json as { data: Record<string, unknown> }
    ).data;
    expect(Object.keys(afterSubmitPayload).sort()).toEqual([
      "expiresAt",
      "sitterAvatar",
      "sitterName",
      "status",
    ]);
    expect(afterSubmitPayload.status).toBe("SUBMITTED");
    expect(JSON.stringify(afterSubmitPayload)).not.toContain("陈雨桐");
    expect(JSON.stringify(afterSubmitPayload)).not.toContain("3391#");
    expect(JSON.stringify(afterSubmitPayload)).not.toContain("137-1111-2222");

    const replayRes = await http.post(`/v1/public/intake/${invite.code}`, {
      body: {
        owner: "重复提交",
        pets: [{ name: "小黑", species: "dog" }],
      },
    });
    expect(replayRes.status).toBe(409);

    const boot = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    const syncedClients = (
      boot.json as {
        data: {
          clients: Array<{
            defaultRateFen: number;
            hasAccessCode: boolean;
            id: Id<"sitterClients">;
            owner: string;
            phone: string;
            photoPath: string;
            photoUrl: string;
            unit: string;
          }>;
        };
      }
    ).data.clients;
    expect(syncedClients).toHaveLength(1);
    expect(syncedClients[0]?.owner).toBe("陈雨桐");
    expect(syncedClients[0]?.defaultRateFen).toBe(7900);
    expect(syncedClients[0]?.hasAccessCode).toBe(true);
    expect(syncedClients[0]?.phone).toBe("137-1111-2222");
    expect(syncedClients[0]?.photoPath).toBe(ownerPetPhoto.path);
    expect(syncedClients[0]?.photoUrl.length).toBeGreaterThan(0);
    expect(syncedClients[0]?.unit).toBe("3栋502");

    const sitterKeepIntakePhotoUpdate = await http.post(
      `/v1/sitter/schedule/clients/${String(syncedClients[0]?.id)}/update`,
      {
        body: {
          photoPath: ownerPetPhoto.path,
          vet: "新瑞鹏猫科医院",
        },
        token: sitter.token,
      },
    );
    expect(sitterKeepIntakePhotoUpdate.status).toBe(200);
    expect(
      (
        sitterKeepIntakePhotoUpdate.json as {
          data: { client: { photoPath: string; vet: string } };
        }
      ).data.client,
    ).toMatchObject({
      photoPath: ownerPetPhoto.path,
      vet: "新瑞鹏猫科医院",
    });

    const rawSyncedClient = await t.run(async (ctx) => {
      return await ctx.db.get(
        "sitterClients",
        syncedClients[0]?.id as Id<"sitterClients">,
      );
    });
    expect(isEncryptedPii(rawSyncedClient?.phone ?? "")).toBe(true);
    expect(isEncryptedPii(rawSyncedClient?.unit ?? "")).toBe(true);
    expect(isEncryptedPii(rawSyncedClient?.accessHint ?? "")).toBe(true);
    expect(isEncryptedPii(rawSyncedClient?.accessCode ?? "")).toBe(true);

    const expiringInviteRes = await http.post(
      "/v1/sitter/schedule/intake-invites",
      { token: sitter.token },
    );
    const expiringCode = (expiringInviteRes.json as { data: { code: string } })
      .data.code;

    const dogInviteRes = await http.post("/v1/sitter/schedule/intake-invites", {
      token: sitter.token,
    });
    const dogInviteCode = (dogInviteRes.json as { data: { code: string } }).data
      .code;
    const badOwnerIntake = await http.post(
      `/v1/public/intake/${dogInviteCode}`,
      {
        body: {
          owner: "   ",
          pets: [{ name: "大黄", species: "dog" }],
        },
      },
    );
    expect(badOwnerIntake.status).toBe(400);

    expect(
      (
        await http.post(`/v1/public/intake/${dogInviteCode}`, {
          body: {
            owner: "非法外链图",
            pets: [{ name: "大黄", species: "dog" }],
            photoPath: "https://evil.example/pet.png",
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post(`/v1/public/intake/${dogInviteCode}`, {
          body: {
            owner: "复用已绑定图",
            pets: [{ name: "大黄", species: "dog" }],
            photoPath: ownerPetPhoto.path,
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http.post(`/v1/public/intake/${dogInviteCode}`, {
          body: {
            owner: "视频充图片",
            pets: [{ name: "大黄", species: "dog" }],
            photoPath: ownerVideo.path,
          },
        })
      ).status,
    ).toBe(400);

    const rawUnrecordedBlobId = await t.run(async (ctx) => {
      return await ctx.storage.store(new Blob([PNG_BYTES]));
    });
    expect(
      (
        await http.post(`/v1/public/intake/${dogInviteCode}`, {
          body: {
            owner: "无上传记录",
            pets: [{ name: "大黄", species: "dog" }],
            photoPath: `storage:${rawUnrecordedBlobId}`,
          },
        })
      ).status,
    ).toBe(403);

    const deletedBlobUpload = await uploadTestImage(
      t,
      ownerSession.token,
      "deleted.png",
      11,
    );
    await t.run(async (ctx) => {
      await ctx.storage.delete(deletedBlobUpload.storageId as Id<"_storage">);
    });
    expect(
      (
        await http.post(`/v1/public/intake/${dogInviteCode}`, {
          body: {
            owner: "已失效图",
            pets: [{ name: "大黄", species: "dog" }],
            photoPath: deletedBlobUpload.path,
          },
        })
      ).status,
    ).toBe(400);

    const okDogIntake = await http.post(`/v1/public/intake/${dogInviteCode}`, {
      body: {
        owner: "刘先生",
        pets: [{ name: "大黄", species: "dog" }],
        photoPath: null,
      },
    });
    expect(okDogIntake.status).toBe(201);

    vi.setSystemTime(Date.now() + 7 * DAY_MS + 1000);

    const expiredInfo = await http.get(`/v1/public/intake/${expiringCode}`);
    expect(expiredInfo.status).toBe(200);
    expect((expiredInfo.json as { data: { status: string } }).data.status).toBe(
      "EXPIRED",
    );

    const expiredSubmit = await http.post(`/v1/public/intake/${expiringCode}`, {
      body: {
        owner: "超时家长",
        pets: [{ name: "花花", species: "cat" }],
      },
    });
    expect(expiredSubmit.status).toBe(409);

    expect((await http.get("/v1/public/intake/notexist1234")).status).toBe(404);
    expect(
      (
        await http.post("/v1/public/intake/notexist1234", {
          body: { owner: "无", pets: [{ name: "猫", species: "cat" }] },
        })
      ).status,
    ).toBe(404);

    await expect(
      t.query(internal.sitterSchedule.ops.getPublicIntake, {
        code: "   ",
        now: Date.now(),
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(internal.sitterSchedule.ops.submitPublicIntake, {
        code: "   ",
        now: Date.now(),
        owner: "空码",
        pets: [{ name: "猫", species: "cat" }],
      }),
    ).rejects.toThrow();

    await t.run(async (ctx) => {
      await ctx.db.patch("users", sitter.userId, { accountStatus: "DISABLED" });
    });
    expect((await http.get(`/v1/public/intake/${invite.code}`)).status).toBe(
      404,
    );
    expect(
      (
        await http.post(`/v1/public/intake/${expiringCode}`, {
          body: { owner: "停用", pets: [{ name: "猫", species: "cat" }] },
        })
      ).status,
    ).toBe(404);
  });

  test("serves privacy-scrubbed public invoices for trips and standalone visits and hides deleted records", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitter = await createTestUserSession(t, {
      user: { name: "钱宠护师" },
    });

    const clientRes = await http.post("/v1/sitter/schedule/clients", {
      body: {
        accessCode: "9090#",
        accessHint: "门口消防栓钥匙盒",
        compound: "滨江金茂府",
        owner: "林先生",
        pets: [{ breed: "柴犬", name: "麻薯", species: "dog" }],
        phone: "136-8888-7777",
        unit: "2栋801",
        vet: "芭比堂动物医院",
      },
      token: sitter.token,
    });
    const client = (
      clientRes.json as { data: { id: string; pets: Array<{ id: string }> } }
    ).data;

    const d1 = getShanghaiDateString(Date.now());
    const d2 = getShanghaiDateString(Date.now() + DAY_MS);

    const tripBatchRes = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: client.id,
        dates: [d1, d2],
        paid: false,
        petIds: [client.pets[0]?.id],
        rateFen: 7500,
        service: "基础陪玩",
        slots: [{ start: "09:00" }],
      },
      token: sitter.token,
    });
    const tripBatch = (
      tripBatchRes.json as {
        data: {
          trip: { id: string; invoiceShareCode: string };
          visits: Array<{ id: string }>;
        };
      }
    ).data;

    const singleBatchRes = await http.post("/v1/sitter/schedule/visits/batch", {
      body: {
        clientId: client.id,
        dates: [d1],
        paid: true,
        petIds: [client.pets[0]?.id],
        rateFen: 8800,
        service: "上门遛狗",
        slots: [{ start: "16:00" }],
      },
      token: sitter.token,
    });
    const singleVisit = (
      singleBatchRes.json as {
        data: { visits: Array<{ id: string; invoiceShareCode: string }> };
      }
    ).data.visits[0];
    expect(singleVisit).toBeDefined();

    const tripInvoiceRes = await http.get(
      `/v1/public/invoices/${tripBatch.trip.invoiceShareCode.toUpperCase()}`,
    );
    expect(tripInvoiceRes.status).toBe(200);
    expect(tripInvoiceRes.headers["cache-control"]).toBe("no-store");
    const tripInvoice = (
      tripInvoiceRes.json as {
        data: Record<string, unknown> & {
          items: Array<{
            date: string;
            durationMinutes: number;
            rateFen: number;
            start: string;
            status: string;
          }>;
          kind: string;
          ownerName: string;
          paid: boolean;
          petNames: string;
          service: string;
          totalFen: number;
        };
      }
    ).data;
    expect(Object.keys(tripInvoice).sort()).toEqual([
      "items",
      "kind",
      "ownerName",
      "paid",
      "petNames",
      "service",
      "shareCode",
      "sitterAvatar",
      "sitterName",
      "totalFen",
    ]);
    expect(tripInvoice.kind).toBe("trip");
    expect(tripInvoice.ownerName).toBe("林先生");
    expect(tripInvoice.petNames).toBe("麻薯");
    expect(tripInvoice.service).toBe("基础陪玩");
    expect(tripInvoice.paid).toBe(false);
    expect(tripInvoice.totalFen).toBe(15000);
    expect(tripInvoice.items).toHaveLength(2);
    expect(JSON.stringify(tripInvoice)).not.toContain("136-8888-7777");
    expect(JSON.stringify(tripInvoice)).not.toContain("2栋801");
    expect(JSON.stringify(tripInvoice)).not.toContain("滨江金茂府");
    expect(JSON.stringify(tripInvoice)).not.toContain("消防栓");
    expect(JSON.stringify(tripInvoice)).not.toContain("9090#");
    expect(JSON.stringify(tripInvoice)).not.toContain("芭比堂");

    const visitInvoiceRes = await http.get(
      `/v1/public/invoices/${String(singleVisit?.invoiceShareCode)}`,
    );
    expect(visitInvoiceRes.status).toBe(200);
    const visitInvoice = (
      visitInvoiceRes.json as {
        data: Record<string, unknown> & {
          items: unknown[];
          kind: string;
          paid: boolean;
          totalFen: number;
        };
      }
    ).data;
    expect(Object.keys(visitInvoice).sort()).toEqual([
      "items",
      "kind",
      "ownerName",
      "paid",
      "petNames",
      "service",
      "shareCode",
      "sitterAvatar",
      "sitterName",
      "totalFen",
    ]);
    expect(visitInvoice.kind).toBe("visit");
    expect(visitInvoice.paid).toBe(true);
    expect(visitInvoice.totalFen).toBe(8800);
    expect(visitInvoice.items).toHaveLength(1);
    expect(JSON.stringify(visitInvoice)).not.toContain("9090#");
    expect(JSON.stringify(visitInvoice)).not.toContain("2栋801");

    await http.post(
      `/v1/sitter/schedule/visits/${String(singleVisit?.id)}/delete`,
      {
        token: sitter.token,
      },
    );
    expect(
      (
        await http.get(
          `/v1/public/invoices/${String(singleVisit?.invoiceShareCode)}`,
        )
      ).status,
    ).toBe(404);

    await t.run(async (ctx) => {
      await ctx.db.patch("users", sitter.userId, { accountStatus: "DISABLED" });
    });
    expect(
      (await http.get(`/v1/public/invoices/${tripBatch.trip.invoiceShareCode}`))
        .status,
    ).toBe(404);

    expect((await http.get("/v1/public/invoices/nonexistent99")).status).toBe(
      404,
    );
    await expect(
      t.query(internal.sitterSchedule.ops.getPublicInvoice, {
        code: "   ",
      }),
    ).rejects.toThrow();
  });

  test("manages offline invoices lifecycle, validation, soft-deleted client edits, restore, and privacy-scrubbed public share", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const sitter = await createTestUserSession(t, {
      user: { name: "周宠护师" },
    });

    const d1 = getShanghaiDateString(Date.now());
    const d2 = getShanghaiDateString(Date.now() + DAY_MS);
    const d3 = getShanghaiDateString(Date.now() + 2 * DAY_MS);

    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: "any",
            items: [{ name: "上门喂猫", quantity: 1, unitRateFen: 6800 }],
            serviceDate: d1,
          },
        })
      ).status,
    ).toBe(401);

    const clientRes = await http.post("/v1/sitter/schedule/clients", {
      body: {
        accessCode: "8899#",
        accessHint: "鞋柜抽屉备用钥匙",
        compound: "锦绣华城",
        lastService: "上门喂猫",
        owner: "陈女士",
        pets: [
          { breed: "英短", name: "汤圆", species: "cat" },
          { breed: "柯基", name: "元宝", species: "dog" },
        ],
        phone: "138-1234-5678",
        unit: "5栋1202",
        vet: "瑞鹏宠物医院",
      },
      token: sitter.token,
    });
    expect(clientRes.status).toBe(201);
    const client = (
      clientRes.json as {
        data: { id: string; pets: Array<{ id: string; name: string }> };
      }
    ).data;
    const pet1Id = client.pets[0]?.id ?? "";
    const pet2Id = client.pets[1]?.id ?? "";

    const singleCreateRes = await http.post(
      "/v1/sitter/schedule/offline-invoices",
      {
        body: {
          clientId: client.id,
          endDate: d1,
          items: [{ name: "上门喂猫", quantity: 3, unitRateFen: 6800 }],
          note: "微信转账，门锁密码: 889912",
          serviceDate: d1,
        },
        token: sitter.token,
      },
    );
    expect(singleCreateRes.status).toBe(201);
    const firstInvoice = (
      singleCreateRes.json as {
        data: {
          clientId: string;
          createdAt: number;
          endDate: null | string;
          id: string;
          invoiceShareCode: string;
          items: Array<{
            id: string;
            name: string;
            quantity: number;
            unitRateFen: number;
          }>;
          note: string;
          owner: string;
          paid: boolean;
          paidAt: null | number;
          pet: string;
          petIds: string[];
          service: string;
          serviceDate: string;
          totalFen: number;
          updatedAt: number;
        };
      }
    ).data;
    expect(firstInvoice.clientId).toBe(client.id);
    expect(firstInvoice.owner).toBe("陈女士");
    expect(firstInvoice.pet).toBe("汤圆 & 元宝");
    expect(firstInvoice.petIds).toEqual([pet1Id, pet2Id]);
    expect(firstInvoice.service).toBe("上门喂猫");
    expect(firstInvoice.serviceDate).toBe(d1);
    expect(firstInvoice.endDate).toBeNull();
    expect(firstInvoice.totalFen).toBe(20400);
    expect(firstInvoice.paid).toBe(false);
    expect(firstInvoice.paidAt).toBeNull();
    expect(firstInvoice.items).toHaveLength(1);
    expect(firstInvoice.items[0]?.id).toMatch(/^item_/);
    expect(firstInvoice.invoiceShareCode.length).toBeGreaterThanOrEqual(12);

    vi.setSystemTime(Date.now() + 1000);
    const multiCreateRes = await http.post(
      "/v1/sitter/schedule/offline-invoices",
      {
        body: {
          clientId: client.id,
          endDate: d3,
          items: [
            { id: "line_a", name: "节日特护", quantity: 2, unitRateFen: 15800 },
            { id: "line_a", name: "代购猫砂", quantity: 1, unitRateFen: 4500 },
          ],
          note: "已现金结清",
          paid: true,
          petIds: [pet1Id, pet1Id],
          serviceDate: d1,
        },
        token: sitter.token,
      },
    );
    expect(multiCreateRes.status).toBe(201);
    const secondInvoice = (
      multiCreateRes.json as {
        data: {
          createdAt: number;
          endDate: null | string;
          id: string;
          invoiceShareCode: string;
          items: Array<{ id: string; name: string }>;
          paid: boolean;
          paidAt: null | number;
          pet: string;
          petIds: string[];
          service: string;
          totalFen: number;
        };
      }
    ).data;
    expect(secondInvoice.pet).toBe("汤圆");
    expect(secondInvoice.petIds).toEqual([pet1Id]);
    expect(secondInvoice.service).toBe("节日特护 等2项");
    expect(secondInvoice.endDate).toBe(d3);
    expect(secondInvoice.totalFen).toBe(36100);
    expect(secondInvoice.paid).toBe(true);
    expect(secondInvoice.paidAt).toBe(secondInvoice.createdAt);
    expect(secondInvoice.items[0]?.id).toBe("line_a");
    expect(secondInvoice.items[1]?.id).not.toBe("line_a");
    expect(secondInvoice.invoiceShareCode).not.toBe(
      firstInvoice.invoiceShareCode,
    );

    const bootRes = await http.get("/v1/sitter/schedule/bootstrap", {
      token: sitter.token,
    });
    expect(bootRes.status).toBe(200);
    const boot = (
      bootRes.json as {
        data: {
          clients: Array<{ id: string; lastService: string }>;
          offlineInvoices: Array<{ id: string }>;
          trips: unknown[];
          visits: unknown[];
        };
      }
    ).data;
    expect(boot.offlineInvoices.map((inv) => inv.id)).toEqual([
      secondInvoice.id,
      firstInvoice.id,
    ]);
    expect(boot.visits).toEqual([]);
    expect(boot.trips).toEqual([]);
    expect(boot.clients[0]?.lastService).toBe("上门喂猫");

    vi.setSystemTime(Date.now() + 1000);
    const noopRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/update`,
      {
        body: {
          note: firstInvoice.note,
          paid: false,
        },
        token: sitter.token,
      },
    );
    expect(noopRes.status).toBe(200);
    expect(
      (noopRes.json as { data: { updatedAt: number } }).data.updatedAt,
    ).toBe(firstInvoice.updatedAt);

    vi.setSystemTime(Date.now() + 1000);
    const markPaidRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/update`,
      {
        body: { paid: true },
        token: sitter.token,
      },
    );
    expect(markPaidRes.status).toBe(200);
    const paidView = (
      markPaidRes.json as {
        data: { paid: boolean; paidAt: null | number; updatedAt: number };
      }
    ).data;
    expect(paidView.paid).toBe(true);
    expect(paidView.paidAt).toBe(paidView.updatedAt);

    vi.setSystemTime(Date.now() + 1000);
    const markUnpaidRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/update`,
      {
        body: { paid: false },
        token: sitter.token,
      },
    );
    expect(markUnpaidRes.status).toBe(200);
    expect(
      (markUnpaidRes.json as { data: { paid: boolean; paidAt: null | number } })
        .data,
    ).toMatchObject({ paid: false, paidAt: null });

    vi.setSystemTime(Date.now() + 1000);
    const clearEndDateRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${secondInvoice.id}/update`,
      {
        body: {
          endDate: null,
          items: [
            { id: "line_a", name: "上门遛狗", quantity: 1, unitRateFen: 8800 },
          ],
          petIds: [pet2Id],
        },
        token: sitter.token,
      },
    );
    expect(clearEndDateRes.status).toBe(200);
    expect(
      (
        clearEndDateRes.json as {
          data: {
            endDate: null | string;
            pet: string;
            petIds: string[];
            service: string;
            totalFen: number;
          };
        }
      ).data,
    ).toMatchObject({
      endDate: null,
      pet: "元宝",
      petIds: [pet2Id],
      service: "上门遛狗",
      totalFen: 8800,
    });

    const publicRes = await http.get(
      `/v1/public/invoices/${firstInvoice.invoiceShareCode.toUpperCase()}`,
    );
    expect(publicRes.status).toBe(200);
    expect(publicRes.headers["cache-control"]).toBe("no-store");
    const publicOffline = (
      publicRes.json as {
        data: {
          endDate: null | string;
          items: unknown[];
          kind: string;
          lineItems: Array<{
            amountFen: number;
            name: string;
            quantity: number;
            unitRateFen: number;
          }>;
          note: string;
          ownerName: string;
          paid: boolean;
          petNames: string;
          service: string;
          serviceDate: string;
          shareCode: string;
          sitterName: string;
          totalFen: number;
        };
      }
    ).data;
    expect(publicOffline.kind).toBe("offline");
    expect(publicOffline.items).toEqual([]);
    expect(publicOffline.ownerName).toBe("陈女士");
    expect(publicOffline.petNames).toBe("汤圆 & 元宝");
    expect(publicOffline.service).toBe("上门喂猫");
    expect(publicOffline.serviceDate).toBe(d1);
    expect(publicOffline.endDate).toBeNull();
    expect(publicOffline.totalFen).toBe(20400);
    expect(publicOffline.paid).toBe(false);
    expect(publicOffline.sitterName).toBe("周宠护师");
    expect(publicOffline.lineItems).toEqual([
      {
        amountFen: 20400,
        name: "上门喂猫",
        quantity: 3,
        unitRateFen: 6800,
      },
    ]);
    expect(publicOffline.note).toContain("[门禁信息已隐藏]");
    expect(publicOffline.note).not.toContain("889912");
    expect(JSON.stringify(publicOffline)).not.toContain("138-1234-5678");
    expect(JSON.stringify(publicOffline)).not.toContain("5栋1202");
    expect(JSON.stringify(publicOffline)).not.toContain("锦绣华城");
    expect(JSON.stringify(publicOffline)).not.toContain("8899#");
    expect(JSON.stringify(publicOffline)).not.toContain("瑞鹏");

    expect(
      (
        await http.post(`/v1/sitter/schedule/clients/${client.id}/delete`, {
          token: sitter.token,
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "上门喂猫", quantity: 1, unitRateFen: 6800 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);

    vi.setSystemTime(Date.now() + 1000);
    const editAfterClientDeleteRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/update`,
      {
        body: {
          endDate: d2,
          items: [
            { name: "上门喂猫", quantity: 2, unitRateFen: 7000 },
            { name: "加急费", quantity: 1, unitRateFen: 2000 },
          ],
          note: "已确认转账",
          paid: true,
          serviceDate: d1,
        },
        token: sitter.token,
      },
    );
    expect(editAfterClientDeleteRes.status).toBe(200);
    expect(
      (
        editAfterClientDeleteRes.json as {
          data: {
            endDate: null | string;
            owner: string;
            paid: boolean;
            pet: string;
            petIds: string[];
            service: string;
            totalFen: number;
          };
        }
      ).data,
    ).toMatchObject({
      endDate: d2,
      owner: "陈女士",
      paid: true,
      pet: "汤圆 & 元宝",
      petIds: [pet1Id, pet2Id],
      service: "上门喂猫 等2项",
      totalFen: 16000,
    });

    const bootAfterClientDelete = (
      (
        await http.get("/v1/sitter/schedule/bootstrap", {
          token: sitter.token,
        })
      ).json as { data: { offlineInvoices: Array<{ id: string }> } }
    ).data;
    expect(bootAfterClientDelete.offlineInvoices).toHaveLength(2);

    expect(
      (
        await http.post(
          `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/restore`,
          { token: sitter.token },
        )
      ).status,
    ).toBe(409);

    const deleteRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/delete`,
      { token: sitter.token },
    );
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.json).toEqual({
      data: { deletedInvoiceId: firstInvoice.id },
    });
    expect(
      (await http.get(`/v1/public/invoices/${firstInvoice.invoiceShareCode}`))
        .status,
    ).toBe(404);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/update`,
          { body: { paid: false }, token: sitter.token },
        )
      ).status,
    ).toBe(404);

    const restoreRes = await http.post(
      `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/restore`,
      { token: sitter.token },
    );
    expect(restoreRes.status).toBe(200);
    expect((restoreRes.json as { data: { id: string } }).data.id).toBe(
      firstInvoice.id,
    );
    expect(
      (await http.get(`/v1/public/invoices/${firstInvoice.invoiceShareCode}`))
        .status,
    ).toBe(200);

    expect(
      (
        await http.post(`/v1/sitter/schedule/clients/${client.id}/restore`, {
          token: sitter.token,
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: Array.from({ length: 21 }, (_, idx) => ({
              name: `项目${String(idx)}`,
              quantity: 1,
              unitRateFen: 1000,
            })),
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "   ", quantity: 1, unitRateFen: 1000 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "上门喂猫", quantity: 0, unitRateFen: 1000 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "上门喂猫", quantity: 100, unitRateFen: 1000 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "上门喂猫", quantity: 1, unitRateFen: 50 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "天价项目", quantity: 15, unitRateFen: 2_000_000 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            endDate: d1,
            items: [{ name: "上门喂猫", quantity: 1, unitRateFen: 6800 }],
            serviceDate: d2,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: client.id,
            items: [{ name: "上门喂猫", quantity: 1, unitRateFen: 6800 }],
            petIds: ["pet_foreign"],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices", {
          body: {
            clientId: "not_a_valid_id",
            items: [{ name: "上门喂猫", quantity: 1, unitRateFen: 6800 }],
            serviceDate: d1,
          },
          token: sitter.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await http.post(
          `/v1/sitter/schedule/offline-invoices/${firstInvoice.id}/update`,
          {
            body: { serviceDate: d3 },
            token: sitter.token,
          },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await http.post("/v1/sitter/schedule/offline-invoices/bad_id/delete", {
          token: sitter.token,
        })
      ).status,
    ).toBe(404);

    await t.run(async (ctx) => {
      await ctx.db.patch("users", sitter.userId, { accountStatus: "DISABLED" });
    });
    expect(
      (await http.get(`/v1/public/invoices/${firstInvoice.invoiceShareCode}`))
        .status,
    ).toBe(404);
  });
});
