import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";
import type { OwnerAddressView } from "./validators";

import { createAppError } from "../../lib/errors";
import { isValidCoord } from "../../lib/geo";
import {
  decryptPii,
  encryptPiiValue,
  getConfiguredPiiKeySet,
  requireConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { charLength } from "../../lib/text";
import { getActiveUserOrThrow, getUserOrThrow } from "./profile";

export const PII_SCOPE_ADDRESS_DETAIL = "owner_addresses.detail";
export const PII_SCOPE_ADDRESS_NAME = "owner_addresses.location_name";

const MAX_COMMUNITY_CHARS = 80;
const MAX_DETAIL_CHARS = 160;
const MAX_LOCATION_NAME_CHARS = 120;

export const loadDecryptedOwnerAddressDetail = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
  piiKeys: null | PiiKeySet,
): Promise<null | string> => {
  const row = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .first();

  if (row === null) {
    return null;
  }

  return await decryptPii(PII_SCOPE_ADDRESS_DETAIL, row.detail, piiKeys);
};

export const upsertOwnerAddressRecordTx = async (
  ctx: MutationCtx,
  params: {
    community: string;
    detail: string;
    latitude: number;
    locationName: string;
    longitude: number;
    now: number;
    ownerId: Id<"users">;
    piiKeys?: null | PiiKeySet;
  },
): Promise<void> => {
  const keySet =
    params.piiKeys !== undefined
      ? params.piiKeys
      : await requireConfiguredPiiKeySet();
  const [encryptedDetail, encryptedLocationName] = await Promise.all([
    encryptPiiValue(PII_SCOPE_ADDRESS_DETAIL, params.detail, keySet),
    encryptPiiValue(PII_SCOPE_ADDRESS_NAME, params.locationName, keySet),
  ]);

  const existing = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", params.ownerId))
    .first();

  const record = {
    community: params.community,
    detail: encryptedDetail,
    latitude: params.latitude,
    locationName: encryptedLocationName,
    longitude: params.longitude,
    ownerId: params.ownerId,
    updatedAt: params.now,
  };

  if (existing !== null) {
    await ctx.db.patch("ownerAddresses", existing._id, record);
  } else {
    await ctx.db.insert("ownerAddresses", record);
  }
};

export const getOwnerAddressForUser = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
  options?: {
    piiKeys?: null | PiiKeySet;
    skipUserCheck?: boolean;
  },
): Promise<null | OwnerAddressView> => {
  if (options?.skipUserCheck !== true) {
    await getUserOrThrow(ctx, ownerId);
  }

  const address = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .first();

  if (address === null) {
    return null;
  }

  const keySet =
    options?.piiKeys !== undefined
      ? options.piiKeys
      : await getConfiguredPiiKeySet();
  const [detail, locationName] = await Promise.all([
    decryptPii(PII_SCOPE_ADDRESS_DETAIL, address.detail, keySet),
    decryptPii(PII_SCOPE_ADDRESS_NAME, address.locationName, keySet),
  ]);

  return {
    community: address.community,
    detail,
    latitude: address.latitude,
    locationName,
    longitude: address.longitude,
  };
};

export const saveOwnerAddressTx = async (
  ctx: MutationCtx,
  params: {
    community: string;
    detail: string;
    latitude: number;
    locationName: string;
    longitude: number;
    now: number;
    ownerId: Id<"users">;
  },
): Promise<OwnerAddressView> => {
  await getActiveUserOrThrow(ctx, params.ownerId);

  let community = params.community.trim();
  const detail = params.detail.trim();
  let locationName = params.locationName.trim();

  if (locationName.length === 0) {
    locationName = community;
  }

  if (community.length === 0) {
    community = locationName;
  }

  if (community.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请填写小区或位置名称");
  }

  if (charLength(community) > MAX_COMMUNITY_CHARS) {
    throw createAppError("VALIDATION_ERROR", "小区名称不能超过 80 字");
  }

  if (charLength(locationName) > MAX_LOCATION_NAME_CHARS) {
    throw createAppError("VALIDATION_ERROR", "位置名称不能超过 120 字");
  }

  if (detail.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请填写详细门牌信息");
  }

  if (charLength(detail) > MAX_DETAIL_CHARS) {
    throw createAppError("VALIDATION_ERROR", "详细门牌信息不能超过 160 字");
  }

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError("VALIDATION_ERROR", "请先在地图中选择有效位置坐标");
  }

  await upsertOwnerAddressRecordTx(ctx, {
    community,
    detail,
    latitude: params.latitude,
    locationName,
    longitude: params.longitude,
    now: params.now,
    ownerId: params.ownerId,
  });

  return {
    community,
    detail,
    latitude: params.latitude,
    locationName,
    longitude: params.longitude,
  };
};
