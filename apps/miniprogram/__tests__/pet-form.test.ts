import {
  AGE_PRESETS,
  buildFlagOptions,
  getBreedPresets,
  getDefaultPetImage,
  hasPetFormChanges,
  isDefaultPetImage,
  normalizePetSpecies,
  parsePetRecord,
  validatePetName,
} from "@miniprogram-legacy/utils/pet-form.js";
import { describe, expect, it } from "vitest";

describe("miniprogram utils/pet-form.ts", () => {
  it("normalizes pet species and returns matching breed presets and default images", () => {
    expect(AGE_PRESETS.length).toBeGreaterThan(0);
    expect(normalizePetSpecies("狗")).toBe("狗");
    expect(normalizePetSpecies("猫")).toBe("猫");
    expect(normalizePetSpecies("其他")).toBe("猫");
    expect(normalizePetSpecies(undefined)).toBe("猫");

    expect(getBreedPresets("猫")).toContain("英短");
    expect(getBreedPresets("狗")).toContain("柯基");

    expect(getDefaultPetImage("猫")).toBe("/assets/pets/cat.jpg");
    expect(getDefaultPetImage("狗")).toBe("/assets/pets/dog.jpg");
    expect(isDefaultPetImage("")).toBe(true);
    expect(isDefaultPetImage(undefined)).toBe(true);
    expect(isDefaultPetImage("/assets/pets/cat.jpg")).toBe(true);
    expect(isDefaultPetImage("/assets/pets/dog.jpg")).toBe(true);
    expect(isDefaultPetImage("https://api.homepet.cn/api/storage/abc")).toBe(
      false,
    );
  });

  it("hydrates preset flag options while preserving deduplicated custom flags", () => {
    const empty = buildFlagOptions();
    expect(empty.every((item) => !item.selected)).toBe(true);

    const hydrated = buildFlagOptions([
      "温顺粘人",
      " 怕吸尘器 ",
      "怕吸尘器",
      "",
    ]);
    expect(
      hydrated.filter((item) => item.selected).map((item) => item.value),
    ).toEqual(["温顺粘人", "怕吸尘器"]);
    expect(hydrated.some((item) => item.value === "怕吸尘器")).toBe(true);
  });

  it("parses valid pet records and rejects malformed payloads", () => {
    expect(
      parsePetRecord({
        age: "2 岁",
        breed: "英短",
        flags: ["温顺粘人", 123, " 温顺粘人 ", "爱玩互动"],
        id: "pet_1",
        image: "https://api.homepet.cn/api/storage/pet1",
        name: "糯米",
        note: "爱喝流动水",
        species: "猫",
      }),
    ).toEqual({
      age: "2 岁",
      breed: "英短",
      flags: ["温顺粘人", "爱玩互动"],
      id: "pet_1",
      image: "https://api.homepet.cn/api/storage/pet1",
      name: "糯米",
      note: "爱喝流动水",
      species: "猫",
    });

    expect(parsePetRecord({ id: "pet_2" })).toEqual({
      age: "",
      breed: "",
      flags: [],
      id: "pet_2",
      image: "",
      name: "",
      note: "",
      species: "猫",
    });

    expect(() => parsePetRecord(null)).toThrow("宠物信息格式不正确");
    expect(() => parsePetRecord({ id: "   " })).toThrow("宠物信息格式不正确");
  });

  it("validates pet names for empty and max length boundaries", () => {
    expect(validatePetName("   ")).toBe("先给毛孩子填个名字吧");
    expect(validatePetName("糯米")).toBe("");
    expect(validatePetName("猫".repeat(30))).toBe("");
    expect(validatePetName("猫".repeat(31))).toBe("宠物名字不能超过 30 个字");
  });

  it("detects dirty changes accurately across fields, flags, and photo changes", () => {
    const initial = {
      age: "1–3 岁",
      breed: "英短",
      imageChanged: false,
      name: "糯米",
      note: "爱喝流动水",
      selectedFlags: ["温顺粘人"],
      species: "猫" as const,
    };

    expect(
      hasPetFormChanges(initial, {
        ...initial,
        name: " 糯米 ",
        note: "爱喝流动水 ",
      }),
    ).toBe(false);
    expect(hasPetFormChanges(initial, { ...initial, imageChanged: true })).toBe(
      true,
    );
    expect(hasPetFormChanges(initial, { ...initial, species: "狗" })).toBe(
      true,
    );
    expect(hasPetFormChanges(initial, { ...initial, name: "汤圆" })).toBe(true);
    expect(
      hasPetFormChanges(initial, {
        ...initial,
        selectedFlags: ["温顺粘人", "爱玩互动"],
      }),
    ).toBe(true);
    expect(
      hasPetFormChanges(initial, {
        ...initial,
        selectedFlags: ["慢热怕生"],
      }),
    ).toBe(true);
  });
});
