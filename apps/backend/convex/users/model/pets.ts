import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PetView } from "./validators";

import { createAppError } from "../../lib/errors";
import { charLength } from "../../lib/text";
import { resolveMediaUrl, resolveOwnedStorageId } from "../../uploads/model";
import { getUserOrThrow } from "./profile";

const DEFAULT_CAT_IMAGE = "/assets/pets/cat.jpg";
const DEFAULT_DOG_IMAGE = "/assets/pets/dog.jpg";
const MAX_PET_NAME_CHARS = 30;
const MAX_PET_NOTE_CHARS = 300;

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

  const note = params.note.trim();

  if (charLength(note) > MAX_PET_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "宠物说明不能超过 300 字");
  }

  const trimmedImage = params.image.trim();
  const defaultImage =
    params.species === "猫" ? DEFAULT_CAT_IMAGE : DEFAULT_DOG_IMAGE;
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

  const flags = params.flags
    .map((flag) => flag.trim())
    .filter((flag) => flag.length > 0);

  const petFields = {
    age: params.age.trim(),
    breed: params.breed.trim(),
    flags,
    imageStorageId,
    imageUrl,
    name,
    note,
    ownerId: params.ownerId,
    species: params.species,
    updatedAt: params.now,
  };
  const petId = await ctx.db.insert("pets", petFields);

  return await buildPetView(ctx, {
    ...petFields,
    _creationTime: params.now,
    _id: petId,
  });
};
