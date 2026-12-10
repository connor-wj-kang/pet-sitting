import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { DispatchDemand, DispatchSupply } from "./model";

import { query } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import {
  compareDispatchStrategies,
  DEFAULT_DISPATCH_RADIUS_KM,
  dispatchComparisonValidator,
  enrichDispatchStrategy,
  isValidCoord,
  normalizeDispatchLimit,
} from "./model";

export const compare = query({
  args: {
    asOfMs: v.number(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const limit = normalizeDispatchLimit(args.limit);
    const [rawTasks, rawStudents] = await Promise.all([
      ctx.db
        .query("tasks")
        .withIndex("by_status_and_start_at", (q) => q.eq("status", "BIDDING"))
        .order("asc")
        .take(limit),
      ctx.db
        .query("users")
        .withIndex("by_student_verified_and_account_and_student_status", (q) =>
          q
            .eq("studentVerified", true)
            .eq("accountStatus", "ACTIVE")
            .eq("studentStatus", "VERIFIED"),
        )
        .order("desc")
        .take(limit * 2),
    ]);

    const demands: DispatchDemand<Id<"tasks">>[] = [];
    const taskCommunities = new Map<Id<"tasks">, string>();

    for (const task of rawTasks) {
      if (
        task.bidDeadlineAt <= args.asOfMs ||
        task.latitude === null ||
        task.longitude === null ||
        !isValidCoord(task.latitude, task.longitude)
      ) {
        continue;
      }

      demands.push({
        id: task._id,
        latitude: task.latitude,
        longitude: task.longitude,
      });
      taskCommunities.set(task._id, task.community);
    }

    const supplies: DispatchSupply<Id<"users">>[] = [];
    const studentNames = new Map<Id<"users">, string>();

    for (const student of rawStudents) {
      if (
        (student.verificationExpiresAt !== null &&
          student.verificationExpiresAt <= args.asOfMs) ||
        student.serviceLatitude === null ||
        student.serviceLongitude === null ||
        !isValidCoord(student.serviceLatitude, student.serviceLongitude)
      ) {
        continue;
      }

      supplies.push({
        doneCount: student.doneCount,
        id: student._id,
        latitude: student.serviceLatitude,
        longitude: student.serviceLongitude,
        rating: student.rating,
      });
      studentNames.set(student._id, student.name);
    }

    const comparison = compareDispatchStrategies({
      demands,
      radiusKm: DEFAULT_DISPATCH_RADIUS_KM,
      supplies,
    });

    return {
      candidateEdges: comparison.candidateEdges,
      greedy: enrichDispatchStrategy(
        comparison.greedy,
        taskCommunities,
        studentNames,
      ),
      km: enrichDispatchStrategy(comparison.km, taskCommunities, studentNames),
      radiusKm: comparison.radiusKm,
      readOnly: comparison.readOnly,
      scoreGap: comparison.scoreGap,
      studentCount: comparison.studentCount,
      taskCount: comparison.taskCount,
    };
  },
  returns: dispatchComparisonValidator,
});
