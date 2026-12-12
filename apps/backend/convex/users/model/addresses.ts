import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { OwnerAddressView } from "./validators";

import { createAppError } from "../../lib/errors";
import { isValidCoord } from "../../lib/geo";
import {
  decryptPii,
  encryptPii,
  getConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { getUserOrThrow } from "./profile";

const PII_SCOPE_ADDRESS_DETAIL = "owner_addresses.detail";
const PII_SCOPE_ADDRESS_NAME = "owner_addresses.location_name";

export const getOwnerAddressForUser = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
): Promise<null | OwnerAddressView> => {
  await getUserOrThrow(ctx, ownerId);

  const address = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .unique();

  if (address === null) {
    return null;
  }

  const keySet = await getConfiguredPiiKeySet();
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
  await getUserOrThrow(ctx, params.ownerId);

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

  if (detail.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请填写详细门牌信息");
  }

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError("VALIDATION_ERROR", "请先在地图中选择有效位置坐标");
  }

  const keySet = await getConfiguredPiiKeySet();
  const encryptedDetail =
    keySet !== null
      ? await encryptPii(PII_SCOPE_ADDRESS_DETAIL, detail, keySet)
      : detail;
  const encryptedLocationName =
    keySet !== null
      ? await encryptPii(PII_SCOPE_ADDRESS_NAME, locationName, keySet)
      : locationName;

  const existing = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", params.ownerId))
    .unique();

  const record = {
    community,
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

  return {
    community,
    detail,
    latitude: params.latitude,
    locationName,
    longitude: params.longitude,
  };
};
