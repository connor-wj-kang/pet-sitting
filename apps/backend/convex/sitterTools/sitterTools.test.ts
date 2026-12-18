import { describe, expect, test } from "vitest";

import { internal } from "../_generated/api";
import { createTestConvex, createTestUserSession } from "../test.setup";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const MP4_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00,
]);

const uploadTestAsset = async (
  t: ReturnType<typeof createTestConvex>,
  token: string,
  kind: "image" | "video",
): Promise<{ path: string; storageId: string; url: string }> => {
  const form = new FormData();
  const bytes = kind === "video" ? MP4_BYTES : PNG_BYTES;
  const filename = kind === "video" ? "intro.mp4" : "visit.png";
  form.append("file", new Blob([bytes]), filename);

  const response = await t.fetch(
    kind === "video" ? "/v1/uploads/video" : "/v1/uploads",
    {
      body: form,
      headers: { Authorization: `Bearer ${token}` },
      method: "POST",
    },
  );
  expect(response.status).toBe(200);

  const payload = (await response.json()) as {
    data: { path: string; storageId: string; url: string };
  };

  return payload.data;
};

describe("sitterTools domain", () => {
  test("manages sitter public card, 30s intro video, rate sheet, and no-login public lookup", async () => {
    const t = createTestConvex();
    const sitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: [],
        earlyBird: true,
        earlyBirdQuota: 10,
        earlyBirdUsed: 1,
        maxDogWeightKg: 0,
        name: "林邻居",
        ownerVerified: true,
        phoneMask: "139****6666",
        rating: 4.9,
      },
    });
    const student = await createTestUserSession(t, {
      user: {
        name: "陈同学",
        ownerVerified: true,
        school: "北京理工大学",
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });

    const unauthCard = await t.fetch("/v1/sitter/card");
    expect(unauthCard.status).toBe(401);

    const initialResp = await t.fetch("/v1/sitter/card", {
      headers: { Authorization: `Bearer ${sitter.token}` },
    });
    expect(initialResp.status).toBe(200);

    const initialData = (
      (await initialResp.json()) as {
        data: {
          acceptedCategories: string[];
          feedBasePriceFen: number;
          maxDogWeightKg: number;
          persona: string;
          personaLabel: string;
        };
      }
    ).data;
    expect(initialData.persona).toBe("NEIGHBOR");
    expect(initialData.personaLabel).toBe("同小区邻居");
    expect(initialData.acceptedCategories).toEqual(["FEEDING", "WALKING"]);
    expect(initialData.maxDogWeightKg).toBe(15);
    expect(initialData.feedBasePriceFen).toBe(3900);

    const studentInitialResp = await t.fetch("/v1/sitter/card", {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    expect(studentInitialResp.status).toBe(200);
    const studentInitial = (
      (await studentInitialResp.json()) as {
        data: { persona: string; personaLabel: string };
      }
    ).data;
    expect(studentInitial.persona).toBe("STUDENT");
    expect(studentInitial.personaLabel).toBe("高校宠护师");

    const video = await uploadTestAsset(t, sitter.token, "video");
    const updateResp = await t.fetch("/v1/sitter/card", {
      body: JSON.stringify({
        acceptedCategories: ["FEEDING", "WALKING", "FEEDING", ""],
        extraPetPriceFen: 1500,
        feedBasePriceFen: 4500,
        holidayPriceFen: 6800,
        intro: "同小区住了 6 年，家里有 2 只英短，可顺路连刷。",
        introVideo: video.path,
        introVideoDurationSec: 24,
        maxDogWeightKg: 10,
        serviceCommunity: "魏公村·韦伯豪家园 1km",
        serviceRadiusKm: 3,
        sitterPersona: "HOMEMAKER",
        sitterTags: [
          "同小区1km邻居",
          "5年养猫经验",
          "可喂药护理",
          "同小区1km邻居",
          "  ",
        ],
        walkBasePriceFen: 5500,
      }),
      headers: {
        Authorization: `Bearer ${sitter.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(updateResp.status).toBe(200);

    const updated = (
      (await updateResp.json()) as {
        data: {
          extraPetPriceFen: number;
          feedBasePriceFen: number;
          holidayPriceFen: number;
          introVideoDurationSec: number;
          introVideoPath: string;
          introVideoUrl: string;
          persona: string;
          personaLabel: string;
          serviceCommunity: string;
          serviceRadiusKm: number;
          sitterTags: string[];
          walkBasePriceFen: number;
        };
      }
    ).data;
    expect(updated.persona).toBe("HOMEMAKER");
    expect(updated.personaLabel).toBe("全职宝妈");
    expect(updated.serviceCommunity).toBe("魏公村·韦伯豪家园 1km");
    expect(updated.feedBasePriceFen).toBe(4500);
    expect(updated.walkBasePriceFen).toBe(5500);
    expect(updated.extraPetPriceFen).toBe(1500);
    expect(updated.holidayPriceFen).toBe(6800);
    expect(updated.serviceRadiusKm).toBe(3);
    expect(updated.sitterTags).toEqual([
      "同小区1km邻居",
      "5年养猫经验",
      "可喂药护理",
    ]);
    expect(updated.introVideoPath).toBe(video.path);
    expect(updated.introVideoDurationSec).toBe(24);
    expect(updated.introVideoUrl.length).toBeGreaterThan(0);

    const publicResp = await t.fetch(
      `/v1/public/sitters/${sitter.userId}/card`,
    );
    expect(publicResp.status).toBe(200);
    const publicJson = (await publicResp.json()) as {
      data: Record<string, unknown>;
    };
    expect(publicJson.data.name).toBe("林邻居");
    expect(publicJson.data.persona).toBe("HOMEMAKER");
    expect(publicJson.data.introVideoUrl).toBe(updated.introVideoUrl);
    expect(publicJson.data.phoneMask).toBeUndefined();
    expect(publicJson.data.openId).toBeUndefined();

    const clearVideoResp = await t.fetch("/v1/sitter/card", {
      body: JSON.stringify({
        introVideo: "",
        sitterPersona: "",
      }),
      headers: {
        Authorization: `Bearer ${sitter.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(clearVideoResp.status).toBe(200);
    const cleared = (
      (await clearVideoResp.json()) as {
        data: { introVideoDurationSec: number; introVideoPath: string };
      }
    ).data;
    expect(cleared.introVideoPath).toBe("");
    expect(cleared.introVideoDurationSec).toBe(0);

    const notFoundPublic = await t.fetch("/v1/public/sitters/invalid_id/card");
    expect(notFoundPublic.status).toBe(404);

    const disabled = await createTestUserSession(t, {
      user: { accountStatus: "DISABLED", name: "停用用户" },
    });
    const disabledPublic = await t.fetch(
      `/v1/public/sitters/${disabled.userId}/card`,
    );
    expect(disabledPublic.status).toBe(404);
  });

  test("validates sitter card fields and registration persona/community", async () => {
    const t = createTestConvex();
    const sitter = await createTestUserSession(t);
    const other = await createTestUserSession(t);
    const otherVideo = await uploadTestAsset(t, other.token, "video");
    const myVideo = await uploadTestAsset(t, sitter.token, "video");

    const postCard = async (payload: Record<string, unknown>) =>
      await t.fetch("/v1/sitter/card", {
        body: JSON.stringify(payload),
        headers: {
          Authorization: `Bearer ${sitter.token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      });

    expect((await postCard({ intro: "a".repeat(201) })).status).toBe(400);
    expect((await postCard({ acceptedCategories: ["BATH"] })).status).toBe(400);
    expect((await postCard({ acceptedCategories: [] })).status).toBe(400);
    expect((await postCard({ maxDogWeightKg: 25 })).status).toBe(400);
    expect((await postCard({ serviceRadiusKm: 25 })).status).toBe(400);
    expect((await postCard({ serviceRadiusKm: 0 })).status).toBe(400);
    expect((await postCard({ sitterPersona: "ALIEN" })).status).toBe(400);
    expect((await postCard({ serviceCommunity: "长".repeat(41) })).status).toBe(
      400,
    );
    expect((await postCard({ feedBasePriceFen: 500 })).status).toBe(400);
    expect((await postCard({ feedBasePriceFen: 39.5 })).status).toBe(400);
    expect((await postCard({ extraPetPriceFen: -1 })).status).toBe(400);
    expect(
      (await postCard({ sitterTags: ["超长标签".repeat(6)] })).status,
    ).toBe(400);
    expect(
      (
        await postCard({
          sitterTags: ["一", "二", "三", "四", "五", "六", "七"],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postCard({
          introVideo: myVideo.path,
          introVideoDurationSec: 45,
        })
      ).status,
    ).toBe(400);
    expect((await postCard({ introVideo: otherVideo.path })).status).toBe(403);

    const registerResp = await t.fetch("/v1/sitter/register", {
      body: JSON.stringify({
        acceptedCategories: ["FEEDING"],
        intro: "本小区宝妈，白天可连刷",
        serviceCommunity: "太阳宫社区",
        serviceRadiusKm: 3,
        sitterPersona: "HOMEMAKER",
      }),
      headers: {
        Authorization: `Bearer ${sitter.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(registerResp.status).toBe(200);
    const regData = (
      (await registerResp.json()) as {
        data: {
          student: { serviceCommunity?: string; sitterPersona?: string };
        };
      }
    ).data;
    expect(regData.student.sitterPersona).toBe("HOMEMAKER");
    expect(regData.student.serviceCommunity).toBe("太阳宫社区");
  });

  test("creates, lists, deletes, and publicly previews standalone visit reports without login", async () => {
    const t = createTestConvex();
    const sitter = await createTestUserSession(t, {
      user: {
        name: "王阿姨",
        ownerVerified: true,
        serviceCommunity: "富力城北区",
        sitterPersona: "NEIGHBOR",
      },
    });
    const other = await createTestUserSession(t, { user: { name: "路人" } });
    const photo = await uploadTestAsset(t, sitter.token, "image");

    const createResp = await t.fetch("/v1/sitter/reports", {
      body: JSON.stringify({
        checkItems: ["已喂粮", "已换水", "已铲屎", "反锁门确认"],
        durationMinutes: 25,
        locationLabel: "富力城北区 · 近双井地铁",
        note: "糯米胃口很好，干饭两分钟吃完，已拍关门反锁视频发微信。",
        ownerLabel: "3号楼林女士",
        petName: "糯米",
        petType: "CAT",
        photos: [photo.path],
        visitTimeLabel: "19:10-19:35",
      }),
      headers: {
        Authorization: `Bearer ${sitter.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(createResp.status).toBe(201);

    const created = (
      (await createResp.json()) as {
        data: {
          checkItems: string[];
          communityLabel: string;
          id: string;
          photoUrls: string[];
          shareCode: string;
          visitDate: string;
        };
      }
    ).data;
    expect(created.communityLabel).toBe("富力城北区");
    expect(created.photoUrls).toHaveLength(1);
    expect(created.shareCode).toHaveLength(12);
    expect(created.visitDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const privateResp = await t.fetch("/v1/sitter/reports", {
      body: JSON.stringify({
        checkItems: ["已喂粮"],
        communityLabel: "百子湾家园",
        petName: "团子",
        petType: "DOG",
        publicVisible: false,
        visitDate: "2030-06-15",
      }),
      headers: {
        Authorization: `Bearer ${sitter.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(privateResp.status).toBe(201);
    const privateReport = (
      (await privateResp.json()) as { data: { id: string; shareCode: string } }
    ).data;

    const listResp = await t.fetch("/v1/sitter/reports?limit=10", {
      headers: { Authorization: `Bearer ${sitter.token}` },
    });
    expect(listResp.status).toBe(200);
    const listed = ((await listResp.json()) as { data: Array<{ id: string }> })
      .data;
    expect(listed).toHaveLength(2);

    const listLimitFallback = await t.query(
      internal.sitterTools.ops.listStandaloneReports,
      { limit: 0, sitterId: sitter.userId },
    );
    expect(listLimitFallback).toHaveLength(2);

    const publicReportResp = await t.fetch(
      `/v1/public/reports/${created.shareCode.toUpperCase()}`,
    );
    expect(publicReportResp.status).toBe(200);
    const publicReport = (
      (await publicReportResp.json()) as {
        data: {
          protectionNotice: string;
          report: { petName: string; shareCode: string };
          sitter: { id: string; name: string; personaLabel: string };
        };
      }
    ).data;
    expect(publicReport.report.petName).toBe("糯米");
    expect(publicReport.sitter.name).toBe("王阿姨");
    expect(publicReport.sitter.personaLabel).toBe("同小区邻居");
    expect(publicReport.protectionNotice).toContain("仅限小程序下单生效");

    const publicCardResp = await t.fetch(
      `/v1/public/sitters/${sitter.userId}/card`,
    );
    expect(publicCardResp.status).toBe(200);
    const publicCard = (
      (await publicCardResp.json()) as {
        data: { recentReports: Array<{ shareCode: string }> };
      }
    ).data;
    expect(publicCard.recentReports).toHaveLength(1);
    expect(publicCard.recentReports[0]?.shareCode).toBe(created.shareCode);

    const privatePublicLookup = await t.fetch(
      `/v1/public/reports/${privateReport.shareCode}`,
    );
    expect(privatePublicLookup.status).toBe(404);

    const missingPublicLookup = await t.fetch("/v1/public/reports/notexist999");
    expect(missingPublicLookup.status).toBe(404);

    const emptyShareCode = await t
      .query(internal.sitterTools.ops.getPublicReport, {
        now: Date.now(),
        shareCode: "   ",
      })
      .catch(() => "NOT_FOUND");
    expect(emptyShareCode).toBe("NOT_FOUND");

    const otherDeleteResp = await t.fetch(
      `/v1/sitter/reports/${created.id}/delete`,
      {
        headers: { Authorization: `Bearer ${other.token}` },
        method: "POST",
      },
    );
    expect(otherDeleteResp.status).toBe(403);

    const badDeleteResp = await t.fetch(
      "/v1/sitter/reports/invalid_id/delete",
      {
        headers: { Authorization: `Bearer ${sitter.token}` },
        method: "POST",
      },
    );
    expect(badDeleteResp.status).toBe(404);

    const deleteResp = await t.fetch(
      `/v1/sitter/reports/${created.id}/delete`,
      {
        headers: { Authorization: `Bearer ${sitter.token}` },
        method: "POST",
      },
    );
    expect(deleteResp.status).toBe(200);

    const deleteAgainResp = await t.fetch(
      `/v1/sitter/reports/${created.id}/delete`,
      {
        headers: { Authorization: `Bearer ${sitter.token}` },
        method: "POST",
      },
    );
    expect(deleteAgainResp.status).toBe(404);
  });

  test("enforces door-lock password ban and field validations on standalone visit reports", async () => {
    const t = createTestConvex();
    const sitter = await createTestUserSession(t);
    const photo = await uploadTestAsset(t, sitter.token, "image");

    const postReport = async (payload: Record<string, unknown>) =>
      await t.fetch("/v1/sitter/reports", {
        body: JSON.stringify(payload),
        headers: {
          Authorization: `Bearer ${sitter.token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      });

    const passwordInNote = await postReport({
      checkItems: ["已喂粮"],
      note: "今天顺利进门，门锁密码：123456 记得提醒主人",
      petName: "布丁",
    });
    expect(passwordInNote.status).toBe(400);

    const passwordInOwnerLabel = await postReport({
      checkItems: ["已喂粮"],
      ownerLabel: "林女士 密码锁 889900",
      petName: "布丁",
    });
    expect(passwordInOwnerLabel.status).toBe(400);

    expect(
      (await postReport({ checkItems: ["已喂粮"], petName: "   " })).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          petName: "布丁",
          petType: "BIRD",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          ownerLabel: "x".repeat(33),
          petName: "布丁",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          communityLabel: "x".repeat(41),
          petName: "布丁",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          locationLabel: "x".repeat(61),
          petName: "布丁",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          note: "x".repeat(301),
          petName: "布丁",
        })
      ).status,
    ).toBe(400);
    expect((await postReport({ checkItems: [], petName: "布丁" })).status).toBe(
      400,
    );
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          durationMinutes: 2,
          petName: "布丁",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          petName: "布丁",
          visitDate: "2030/06/15",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          petName: "布丁",
          visitTimeLabel: "x".repeat(25),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postReport({
          checkItems: ["已喂粮"],
          petName: "布丁",
          photos: [photo.path, photo.path, photo.path, photo.path, photo.path],
        })
      ).status,
    ).toBe(400);

    const disabledSitter = await createTestUserSession(t, {
      user: { name: "待停用宠护师" },
    });
    const okResp = await t.fetch("/v1/sitter/reports", {
      body: JSON.stringify({
        checkItems: ["已喂粮"],
        petName: "奶糖",
        petType: "OTHER",
      }),
      headers: {
        Authorization: `Bearer ${disabledSitter.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(okResp.status).toBe(201);
    const created = ((await okResp.json()) as { data: { shareCode: string } })
      .data;

    await t.run(async (ctx) => {
      await ctx.db.patch("users", disabledSitter.userId, {
        accountStatus: "DISABLED",
      });
    });

    const hiddenAfterDisable = await t.fetch(
      `/v1/public/reports/${created.shareCode}`,
    );
    expect(hiddenAfterDisable.status).toBe(404);
  });
});
