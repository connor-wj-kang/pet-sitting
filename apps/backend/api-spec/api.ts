import { type FunctionReference, anyApi } from "convex/server";
import { type GenericId as Id } from "convex/values";

export const api: PublicApiType = anyApi as unknown as PublicApiType;
export const internal: InternalApiType = anyApi as unknown as InternalApiType;

export type PublicApiType = {
  health: {
    check: FunctionReference<
      "query",
      "public",
      Record<string, never>,
      { status: "ok" }
    >;
  };
  leads: {
    admin: {
      get: FunctionReference<
        "query",
        "public",
        { id: Id<"leads"> },
        {
          _creationTime: number;
          _id: Id<"leads">;
          adminNote: string;
          community: string;
          contactedAt: number | null;
          name: string;
          note: string;
          phone: string;
          role: "owner" | "student";
          source: string;
          status: "CLOSED" | "CONTACTED" | "NEW";
          updatedAt: number;
        } | null
      >;
      list: FunctionReference<
        "query",
        "public",
        {
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          role?: "owner" | "student";
          search?: string;
          status?: "CLOSED" | "CONTACTED" | "NEW";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"leads">;
            adminNote: string;
            community: string;
            contactedAt: number | null;
            name: string;
            note: string;
            phone: string;
            role: "owner" | "student";
            source: string;
            status: "CLOSED" | "CONTACTED" | "NEW";
            updatedAt: number;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      remove: FunctionReference<
        "mutation",
        "public",
        { id: Id<"leads"> },
        { deleted: true; id: Id<"leads"> }
      >;
      stats: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        {
          closed: number;
          contacted: number;
          new: number;
          owner: number;
          student: number;
          total: number;
        }
      >;
      update: FunctionReference<
        "mutation",
        "public",
        {
          adminNote?: string;
          id: Id<"leads">;
          status?: "CLOSED" | "CONTACTED" | "NEW";
        },
        {
          _creationTime: number;
          _id: Id<"leads">;
          adminNote: string;
          community: string;
          contactedAt: number | null;
          name: string;
          note: string;
          phone: string;
          role: "owner" | "student";
          source: string;
          status: "CLOSED" | "CONTACTED" | "NEW";
          updatedAt: number;
        }
      >;
    };
    public: {
      create: FunctionReference<
        "mutation",
        "public",
        {
          community?: string;
          name: string;
          note?: string;
          phone: string;
          role: "owner" | "student";
          source?: string;
        },
        { id: Id<"leads">; message: string; status: "NEW" }
      >;
    };
  };
  testingFunctions: {
    clearAll: FunctionReference<
      "mutation",
      "public",
      Record<string, never>,
      null
    >;
  };
};
export type InternalApiType = {};
