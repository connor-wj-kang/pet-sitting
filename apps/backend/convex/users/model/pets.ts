import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PetView } from "./validators";

import { createAppError } from "../../lib/errors";
import { charLength } from "../../lib/text";
import { resolveMediaUrl, resolveOwnedStorageId } from "../../uploads/model";
import { getUserOrThrow } from "./profile";

const DEFAULT_CAT_IMAGE = "/assets/pets/cat.jpg";
const DEFAULT_DOG_IMAGE = "/assets/pets/dog.jpg";
const MAX_PET_AGE_CHARS = 20;
const MAX_PET_BREED_CHARS = 30;
const MAX_PET_FLAG_CHARS = 20;
const MAX_PET_FLAGS = 12;
const MAX_PET_NAME_CHARS = 30;
const MAX_PET_NOTE_CHARS = 300;

type ValidatedPetFields = {
  age: string;
  breed: string;
  flags: string[];
  name: string;
  note: string;
  species: "狗" | "猫";
};

const getDefaultPetImage = (species: "狗" | "猫"): string =>
  species === "猫" ? DEFAULT_CAT_IMAGE : DEFAULT_DOG_IMAGE;

const isDefaultPetImagePath = (value: string): boolean =>
  value.length === 0 ||
  value === DEFAULT_CAT_IMAGE ||
  value === DEFAULT_DOG_IMAGE;

const validatePetFields = (params: {
  age: string;
  breed: string;
  flags: string[];
  name: string;
  note: string;
  species: string;
}): ValidatedPetFields => {
  const name = params.name.trim();

  if (name.length === 0 || charLength(name) > MAX_PET_NAME_CHARS) {
    throw createAppError(
      "VALIDATION_ERROR",
      "宠物名称不能为空且不能超过 30 字",
    );
  }

  if (params.species !== "猫" && params.species !== "狗") {
    throw createAppError("VALIDATION_ERROR", "目前仅支持猫、狗");
  }

  const breed = params.breed.trim();

  if (charLength(breed) > MAX_PET_BREED_CHARS) {
    throw createAppError("VALIDATION_ERROR", "宠物品种不能超过 30 字");
  }

  const age = params.age.trim();

  if (charLength(age) > MAX_PET_AGE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "宠物年龄不能超过 20 字");
  }

  const note = params.note.trim();

  if (charLength(note) > MAX_PET_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "宠物说明不能超过 300 字");
  }

  const flags: string[] = [];
  const seenFlags = new Set<string>();

  for (const rawFlag of params.flags) {
    const flag = rawFlag.trim();

    if (flag.length === 0 || seenFlags.has(flag)) {
      continue;
    }

    if (charLength(flag) > MAX_PET_FLAG_CHARS) {
      throw createAppError("VALIDATION_ERROR", "单个宠物标签不能超过 20 字");
    }

    seenFlags.add(flag);
    flags.push(flag);
  }

  if (flags.length > MAX_PET_FLAGS) {
    throw createAppError("VALIDATION_ERROR", "宠物标签最多选择 12 个");
  }

  return {
    age,
    breed,
    flags,
    name,
    note,
    species: params.species,
  };
};

const areStringArraysEqual = (
  left: readonly string[],
  right: readonly string[],
): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((value, index) => value === right[index]);
};

const getOwnedPetOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawPetId: string,
  ownerId: Id<"users">,
): Promise<Doc<"pets">> => {
  const normalizedId = ctx.db.normalizeId("pets", rawPetId.trim());

  if (normalizedId === null) {
    throw createAppError("NOT_FOUND", "宠物名片不存在");
  }

  const pet = await ctx.db.get("pets", normalizedId);

  if (!pet) {
    throw createAppError("NOT_FOUND", "宠物名片不存在");
  }

  if (pet.ownerId !== ownerId) {
    throw createAppError("FORBIDDEN", "无权查看或编辑该宠物名片");
  }

  return pet;
};

export const buildPetView = async (
  ctx: MutationCtx | QueryCtx,
  pet: Doc<"pets">,
): Promise<PetView> => {
  const defaultImage =
    pet.species === "猫" ? DEFAULT_CAT_IMAGE : DEFAULT_DOG_IMAGE;
  const resolvedImage = await resolveMediaUrl(
    ctx,
    pet.imageStorageId,
    pet.imageUrl,
  );

  return {
    age: pet.age,
    breed: pet.breed,
    flags: pet.flags ?? [],
    id: pet._id,
    image: resolvedImage.length > 0 ? resolvedImage : defaultImage,
    name: pet.name,
    note: pet.note,
    ownerId: pet.ownerId,
    species: pet.species,
  };
};

export const listPetsForOwner = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
): Promise<PetView[]> => {
  await getUserOrThrow(ctx, ownerId);

  const pets: Doc<"pets">[] = [];

  for await (const pet of ctx.db
    .query("pets")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .order("asc")) {
    pets.push(pet);
  }

  return await Promise.all(pets.map((pet) => buildPetView(ctx, pet)));
};

export const getPetForOwner = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    ownerId: Id<"users">;
    petId: string;
  },
): Promise<PetView> => {
  await getUserOrThrow(ctx, params.ownerId);
  const pet = await getOwnedPetOrThrow(ctx, params.petId, params.ownerId);

  return await buildPetView(ctx, pet);
};

export const createPetTx = async (
  ctx: MutationCtx,
  params: {
    age: string;
    breed: string;
    flags: string[];
    image: string;
    name: string;
    note: string;
    now: number;
    ownerId: Id<"users">;
    species: string;
  },
): Promise<PetView> => {
  await getUserOrThrow(ctx, params.ownerId);

  const validated = validatePetFields(params);
  const trimmedImage = params.image.trim();
  const defaultImage = getDefaultPetImage(validated.species);
  let imageStorageId: Id<"_storage"> | null = null;
  let imageUrl = defaultImage;

  if (trimmedImage.length > 0) {
    const resolved = await resolveOwnedStorageId(
      ctx,
      trimmedImage,
      params.ownerId,
      { allowAssetPaths: true },
    );
    imageStorageId = resolved.storageId;
    imageUrl = resolved.fallbackUrl;
  }

  const petFields = {
    age: validated.age,
    breed: validated.breed,
    flags: validated.flags,
    imageStorageId,
    imageUrl,
    name: validated.name,
    note: validated.note,
    ownerId: params.ownerId,
    species: validated.species,
    updatedAt: params.now,
  };
  const petId = await ctx.db.insert("pets", petFields);

  return await buildPetView(ctx, {
    ...petFields,
    _creationTime: params.now,
    _id: petId,
  });
};

export const updatePetTx = async (
  ctx: MutationCtx,
  params: {
    age: string;
    breed: string;
    flags: string[];
    image?: string;
    name: string;
    note: string;
    now: number;
    ownerId: Id<"users">;
    petId: string;
    species: string;
  },
): Promise<PetView> => {
  await getUserOrThrow(ctx, params.ownerId);
  const existing = await getOwnedPetOrThrow(ctx, params.petId, params.ownerId);
  const validated = validatePetFields(params);

  const defaultImage = getDefaultPetImage(validated.species);
  const existingStorageId = existing.imageStorageId ?? null;
  const existingImageUrl = existing.imageUrl ?? "";
  let imageStorageId: Id<"_storage"> | null = existingStorageId;
  let imageUrl = existingImageUrl;

  if (params.image === undefined) {
    if (imageStorageId === null && isDefaultPetImagePath(imageUrl)) {
      imageUrl = defaultImage;
    }
  } else {
    const trimmedImage = params.image.trim();

    if (trimmedImage.length === 0) {
      imageStorageId = null;
      imageUrl = defaultImage;
    } else {
      const currentStorageUrl =
        imageStorageId !== null
          ? await ctx.storage.getUrl(imageStorageId)
          : null;

      if (currentStorageUrl === null || trimmedImage !== currentStorageUrl) {
        const resolved = await resolveOwnedStorageId(
          ctx,
          trimmedImage,
          params.ownerId,
          { allowAssetPaths: true },
        );
        imageStorageId = resolved.storageId;
        imageUrl = resolved.fallbackUrl;
      }
    }
  }

  const isNoOp =
    existing.age === validated.age &&
    existing.breed === validated.breed &&
    areStringArraysEqual(existing.flags ?? [], validated.flags) &&
    existingStorageId === imageStorageId &&
    existingImageUrl === imageUrl &&
    existing.name === validated.name &&
    existing.note === validated.note &&
    existing.species === validated.species;

  if (isNoOp) {
    return await buildPetView(ctx, existing);
  }

  const patch = {
    age: validated.age,
    breed: validated.breed,
    flags: validated.flags,
    imageStorageId,
    imageUrl,
    name: validated.name,
    note: validated.note,
    species: validated.species,
    updatedAt: params.now,
  };

  await ctx.db.patch("pets", existing._id, patch);

  return await buildPetView(ctx, {
    ...existing,
    ...patch,
  });
};
