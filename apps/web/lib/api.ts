import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";

import { publicEnv } from "@/lib/env";

export type CreateLeadPayload = FunctionArgs<typeof api.leads.create>;

export type CreateLeadResult = FunctionReturnType<typeof api.leads.create>;

export type LeadRole = CreateLeadPayload["role"];

const DEFAULT_ERROR_MESSAGE = "提交失败，请稍后重试";

const resolveConvexUrl = (): string => {
  return publicEnv.convexUrl ?? "http://127.0.0.1:3210";
};

const extractLeadErrorMessage = (error: unknown): string => {
  if (error instanceof ConvexError) {
    const data = error.data;

    if (typeof data === "string" && data.trim().length > 0) {
      return data;
    }

    if (
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof data.message === "string" &&
      data.message.trim().length > 0
    ) {
      return data.message;
    }
  }

  return DEFAULT_ERROR_MESSAGE;
};

export const createPilotLead = async (
  payload: CreateLeadPayload,
): Promise<CreateLeadResult> => {
  const client = new ConvexHttpClient(resolveConvexUrl(), {
    skipConvexDeploymentUrlCheck: true,
  });

  try {
    const trimmedSource = payload.source?.trim();

    return await client.mutation(api.leads.create, {
      community: payload.community?.trim() ?? "",
      name: payload.name.trim(),
      note: payload.note?.trim() ?? "",
      phone: payload.phone.trim(),
      role: payload.role,
      source:
        trimmedSource && trimmedSource.length > 0 ? trimmedSource : "website",
    });
  } catch (error) {
    throw new Error(extractLeadErrorMessage(error));
  }
};
