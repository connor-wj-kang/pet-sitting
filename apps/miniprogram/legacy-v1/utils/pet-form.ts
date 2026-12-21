import { createApiError, isRecord } from "../../miniprogram/utils/api.js";

export type FlagOption = {
  selected: boolean;
  value: string;
};

export type PetFormSnapshot = {
  age: string;
  breed: string;
  imageChanged: boolean;
  name: string;
  note: string;
  selectedFlags: string[];
  species: PetSpecies;
};

export type PetSpecies = "狗" | "猫";

type PetRecord = {
  age: string;
  breed: string;
  flags: string[];
  id: string;
  image: string;
  name: string;
  note: string;
  species: PetSpecies;
};

const DEFAULT_CAT_IMAGE = "/assets/pets/cat.jpg";
const DEFAULT_DOG_IMAGE = "/assets/pets/dog.jpg";
const MAX_PET_NAME_CHARS = 30;

const PET_FLAG_PRESETS = [
  "温顺粘人",
  "慢热怕生",
  "爱玩互动",
  "有点护食",
  "需要喂药",
  "老年慢养",
];
const CAT_BREEDS = ["英短", "美短", "布偶", "橘猫", "狸花猫", "银渐层"];
const DOG_BREEDS = ["柯基", "泰迪", "比熊", "柴犬", "博美", "金毛"];
const AGE_PRESETS = ["1 岁以内", "1–3 岁", "3–7 岁", "7 岁以上"];

const charCount = (value: string): number => Array.from(value).length;

const normalizePetSpecies = (raw?: string): PetSpecies =>
  raw === "狗" ? "狗" : "猫";

const getBreedPresets = (species: PetSpecies): string[] =>
  species === "狗" ? DOG_BREEDS : CAT_BREEDS;

const getDefaultPetImage = (species: PetSpecies): string =>
  species === "狗" ? DEFAULT_DOG_IMAGE : DEFAULT_CAT_IMAGE;

const isDefaultPetImage = (raw?: string): boolean => {
  const trimmed = (raw ?? "").trim();

  return (
    trimmed.length === 0 ||
    trimmed === DEFAULT_CAT_IMAGE ||
    trimmed === DEFAULT_DOG_IMAGE
  );
};

const normalizeFlags = (flags?: readonly string[]): string[] => {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of flags ?? []) {
    const trimmed = raw.trim();

    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }

    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
};

const buildFlagOptions = (selectedFlags?: readonly string[]): FlagOption[] => {
  const selected = normalizeFlags(selectedFlags);
  const selectedSet = new Set(selected);
  const options: FlagOption[] = PET_FLAG_PRESETS.map((value) => ({
    selected: selectedSet.has(value),
    value,
  }));
  const presetSet = new Set(PET_FLAG_PRESETS);

  for (const flag of selected) {
    if (!presetSet.has(flag)) {
      options.push({ selected: true, value: flag });
    }
  }

  return options;
};

const parsePetRecord = (value: unknown): PetRecord => {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) {
    throw createApiError("宠物信息格式不正确");
  }

  const rawFlags = Array.isArray(value.flags)
    ? value.flags.filter((item): item is string => typeof item === "string")
    : [];

  return {
    age: typeof value.age === "string" ? value.age : "",
    breed: typeof value.breed === "string" ? value.breed : "",
    flags: normalizeFlags(rawFlags),
    id: value.id,
    image: typeof value.image === "string" ? value.image : "",
    name: typeof value.name === "string" ? value.name : "",
    note: typeof value.note === "string" ? value.note : "",
    species: normalizePetSpecies(
      typeof value.species === "string" ? value.species : undefined,
    ),
  };
};

const validatePetName = (rawName: string): string => {
  const trimmed = rawName.trim();

  if (trimmed.length === 0) {
    return "先给毛孩子填个名字吧";
  }

  if (charCount(trimmed) > MAX_PET_NAME_CHARS) {
    return "宠物名字不能超过 30 个字";
  }

  return "";
};

const hasPetFormChanges = (
  initial: PetFormSnapshot,
  current: PetFormSnapshot,
): boolean => {
  if (current.imageChanged) {
    return true;
  }

  if (
    initial.species !== current.species ||
    initial.name.trim() !== current.name.trim() ||
    initial.breed.trim() !== current.breed.trim() ||
    initial.age.trim() !== current.age.trim() ||
    initial.note.trim() !== current.note.trim()
  ) {
    return true;
  }

  const initialFlags = normalizeFlags(initial.selectedFlags);
  const currentFlags = normalizeFlags(current.selectedFlags);

  if (initialFlags.length !== currentFlags.length) {
    return true;
  }

  return initialFlags.some((flag, index) => flag !== currentFlags[index]);
};

export {
  AGE_PRESETS,
  buildFlagOptions,
  getBreedPresets,
  getDefaultPetImage,
  hasPetFormChanges,
  isDefaultPetImage,
  normalizePetSpecies,
  parsePetRecord,
  validatePetName,
};
