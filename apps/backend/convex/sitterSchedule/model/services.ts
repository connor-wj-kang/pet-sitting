import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  ScheduleBootstrapView,
  ServiceRateInput,
  SitterServiceRateView,
} from "./validators";

import { createAppError } from "../../lib/errors";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { resolveMediaUrl } from "../../uploads/model";
import { getActiveUserOrThrow, getUserOrThrow } from "../../users/model";
import {
  DEFAULT_SERVICE_RATES,
  MAX_CLIENTS_TAKE,
  MAX_OFFLINE_INVOICES_TAKE,
  MAX_SERVICE_NAME_CHARS,
  MAX_SERVICES_PER_SITTER,
  MAX_TRIPS_TAKE,
  MAX_VISITS_TAKE,
} from "./constants";
import {
  buildClientView,
  buildOfflineInvoiceView,
  buildServiceRateView,
  buildTripView,
  buildVisitView,
  compareVisitsChronologically,
  validateDurationMinutes,
  validateMaxLength,
  validateRateFen,
} from "./helpers";

export const getScheduleBootstrapQuery = async (
  ctx: QueryCtx,
  sitterId: Id<"users">,
): Promise<ScheduleBootstrapView> => {
  const [
    sitter,
    piiKeys,
    serviceDocs,
    clientDocs,
    visitDocs,
    tripDocs,
    offlineInvoiceDocs,
  ] = await Promise.all([
    getUserOrThrow(ctx, sitterId),
    getConfiguredPiiKeySet(),
    ctx.db
      .query("sitterServiceRates")
      .withIndex("by_sitter_id_and_sort_order", (q) =>
        q.eq("sitterId", sitterId),
      )
      .take(MAX_SERVICES_PER_SITTER),
    ctx.db
      .query("sitterClients")
      .withIndex("by_sitter_id_and_deleted_at", (q) =>
        q.eq("sitterId", sitterId).eq("deletedAt", null),
      )
      .take(MAX_CLIENTS_TAKE),
    ctx.db
      .query("sitterVisits")
      .withIndex("by_sitter_id_and_deleted_at", (q) =>
        q.eq("sitterId", sitterId).eq("deletedAt", null),
      )
      .take(MAX_VISITS_TAKE),
    ctx.db
      .query("sitterTrips")
      .withIndex("by_sitter_id_and_deleted_at", (q) =>
        q.eq("sitterId", sitterId).eq("deletedAt", null),
      )
      .take(MAX_TRIPS_TAKE),
    ctx.db
      .query("sitterOfflineInvoices")
      .withIndex("by_sitter_id_and_deleted_at", (q) =>
        q.eq("sitterId", sitterId).eq("deletedAt", null),
      )
      .take(MAX_OFFLINE_INVOICES_TAKE),
  ]);

  const sortedClients = [...clientDocs].sort(
    (left, right) => right.updatedAt - left.updatedAt,
  );
  const sortedVisits = [...visitDocs].sort(compareVisitsChronologically);
  const sortedTrips = [...tripDocs].sort(
    (left, right) => right.createdAt - left.createdAt,
  );
  const sortedOfflineInvoices = [...offlineInvoiceDocs].sort(
    (left, right) => right.createdAt - left.createdAt,
  );

  const visitIdsByTrip = new Map<Id<"sitterTrips">, Id<"sitterVisits">[]>();

  for (const visit of sortedVisits) {
    if (visit.tripId !== null) {
      const bucket = visitIdsByTrip.get(visit.tripId);

      if (bucket !== undefined) {
        bucket.push(visit._id);
      } else {
        visitIdsByTrip.set(visit.tripId, [visit._id]);
      }
    }
  }

  const [avatar, clients, visits] = await Promise.all([
    resolveMediaUrl(ctx, sitter.avatarStorageId, sitter.avatarUrl),
    Promise.all(
      sortedClients.map(
        async (client) => await buildClientView(ctx, client, piiKeys),
      ),
    ),
    Promise.all(
      sortedVisits.map(
        async (visit) => await buildVisitView(ctx, visit, piiKeys),
      ),
    ),
  ]);

  const services = serviceDocs.map(buildServiceRateView);
  const trips = sortedTrips.map((trip) =>
    buildTripView(trip, visitIdsByTrip.get(trip._id) ?? []),
  );
  const offlineInvoices = sortedOfflineInvoices.map(buildOfflineInvoiceView);

  return {
    clients,
    offlineInvoices,
    services,
    sitter: {
      avatar,
      id: sitter._id,
      name: sitter.name,
      verified: sitter.ownerVerified,
    },
    trips,
    visits,
  };
};

export const ensureDefaultServicesTx = async (
  ctx: MutationCtx,
  sitterId: Id<"users">,
  now: number,
): Promise<SitterServiceRateView[]> => {
  await getActiveUserOrThrow(ctx, sitterId);
  const existing = await ctx.db
    .query("sitterServiceRates")
    .withIndex("by_sitter_id_and_sort_order", (q) => q.eq("sitterId", sitterId))
    .take(MAX_SERVICES_PER_SITTER);

  if (existing.length > 0) {
    return existing.map(buildServiceRateView);
  }

  const created: SitterServiceRateView[] = [];

  for (const preset of DEFAULT_SERVICE_RATES) {
    const id = await ctx.db.insert("sitterServiceRates", {
      createdAt: now,
      durationMinutes: preset.durationMinutes,
      isCustom: preset.isCustom,
      name: preset.name,
      rateFen: preset.rateFen,
      sitterId,
      sortOrder: preset.sortOrder,
      updatedAt: now,
    });

    created.push({
      durationMinutes: preset.durationMinutes,
      id,
      isCustom: preset.isCustom,
      name: preset.name,
      rateFen: preset.rateFen,
      sortOrder: preset.sortOrder,
    });
  }

  return created;
};

export const saveServiceRatesTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    services: readonly ServiceRateInput[];
    sitterId: Id<"users">;
  },
): Promise<{ services: SitterServiceRateView[] }> => {
  await getActiveUserOrThrow(ctx, params.sitterId);

  if (params.services.length === 0) {
    throw createAppError("VALIDATION_ERROR", "至少保留一项服务价目");
  }

  if (params.services.length > MAX_SERVICES_PER_SITTER) {
    throw createAppError(
      "VALIDATION_ERROR",
      `最多配置 ${String(MAX_SERVICES_PER_SITTER)} 项服务`,
    );
  }

  const seenNames = new Set<string>();
  const normalizedInputs = params.services.map((item) => {
    const name = validateMaxLength(
      item.name,
      MAX_SERVICE_NAME_CHARS,
      "服务名称",
    );

    if (name.length === 0) {
      throw createAppError("VALIDATION_ERROR", "服务名称不能为空");
    }

    if (seenNames.has(name)) {
      throw createAppError("VALIDATION_ERROR", `服务名称重复：${name}`);
    }

    seenNames.add(name);

    return {
      durationMinutes: validateDurationMinutes(item.durationMinutes),
      id: item.id?.trim() ?? "",
      isCustom: item.isCustom,
      name,
      rateFen: validateRateFen(item.rateFen, `「${name}」价格`),
    };
  });

  const existingDocs = await ctx.db
    .query("sitterServiceRates")
    .withIndex("by_sitter_id_and_sort_order", (q) =>
      q.eq("sitterId", params.sitterId),
    )
    .take(MAX_SERVICES_PER_SITTER);
  const existingById = new Map<
    Id<"sitterServiceRates">,
    Doc<"sitterServiceRates">
  >(existingDocs.map((doc) => [doc._id, doc]));

  const keptIds = new Set<Id<"sitterServiceRates">>();
  const saved: SitterServiceRateView[] = [];

  for (const [sortOrder, item] of normalizedInputs.entries()) {
    if (item.id.length > 0) {
      const rateId = ctx.db.normalizeId("sitterServiceRates", item.id);

      if (rateId === null) {
        throw createAppError("NOT_FOUND", "服务价目不存在");
      }

      const existing = existingById.get(rateId);

      if (existing === undefined) {
        const other = await ctx.db.get("sitterServiceRates", rateId);

        if (other !== null && other.sitterId !== params.sitterId) {
          throw createAppError("FORBIDDEN", "无权修改他人的服务价目");
        }

        throw createAppError("NOT_FOUND", "服务价目不存在");
      }

      if (keptIds.has(rateId)) {
        throw createAppError("VALIDATION_ERROR", "提交的服务项 ID 重复");
      }

      keptIds.add(rateId);

      if (
        existing.name !== item.name ||
        existing.durationMinutes !== item.durationMinutes ||
        existing.rateFen !== item.rateFen ||
        existing.isCustom !== item.isCustom ||
        existing.sortOrder !== sortOrder
      ) {
        await ctx.db.patch("sitterServiceRates", rateId, {
          durationMinutes: item.durationMinutes,
          isCustom: item.isCustom,
          name: item.name,
          rateFen: item.rateFen,
          sortOrder,
          updatedAt: params.now,
        });
      }

      saved.push({
        durationMinutes: item.durationMinutes,
        id: rateId,
        isCustom: item.isCustom,
        name: item.name,
        rateFen: item.rateFen,
        sortOrder,
      });
    } else {
      const createdId = await ctx.db.insert("sitterServiceRates", {
        createdAt: params.now,
        durationMinutes: item.durationMinutes,
        isCustom: item.isCustom,
        name: item.name,
        rateFen: item.rateFen,
        sitterId: params.sitterId,
        sortOrder,
        updatedAt: params.now,
      });

      keptIds.add(createdId);
      saved.push({
        durationMinutes: item.durationMinutes,
        id: createdId,
        isCustom: item.isCustom,
        name: item.name,
        rateFen: item.rateFen,
        sortOrder,
      });
    }
  }

  for (const existing of existingDocs) {
    if (!keptIds.has(existing._id)) {
      await ctx.db.delete("sitterServiceRates", existing._id);
    }
  }

  return { services: saved };
};
