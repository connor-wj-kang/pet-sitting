import { type FunctionReference, anyApi } from "convex/server";
import { type GenericId as Id } from "convex/values";

export const api: PublicApiType = anyApi as unknown as PublicApiType;
export const internal: InternalApiType = anyApi as unknown as InternalApiType;

export type PublicApiType = {
  adminAuth: {
    admin: {
      createOperator: FunctionReference<
        "mutation",
        "public",
        {
          displayName: string;
          password: string;
          role: "OPERATOR" | "SUPER_ADMIN";
          username: string;
        },
        {
          createdAt: number;
          displayName: string;
          id: Id<"adminAccounts">;
          lastSignInAt: number | null;
          role: "OPERATOR" | "SUPER_ADMIN";
          status: "ACTIVE" | "DISABLED";
          username: string;
        }
      >;
      listAccounts: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        Array<{
          createdAt: number;
          displayName: string;
          id: Id<"adminAccounts">;
          lastSignInAt: number | null;
          role: "OPERATOR" | "SUPER_ADMIN";
          status: "ACTIVE" | "DISABLED";
          username: string;
        }>
      >;
      me: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        {
          createdAt: number;
          displayName: string;
          id: Id<"adminAccounts">;
          lastSignInAt: number | null;
          role: "OPERATOR" | "SUPER_ADMIN";
          status: "ACTIVE" | "DISABLED";
          username: string;
        } | null
      >;
      updateAccountStatus: FunctionReference<
        "mutation",
        "public",
        { id: Id<"adminAccounts">; status: "ACTIVE" | "DISABLED" },
        {
          createdAt: number;
          displayName: string;
          id: Id<"adminAccounts">;
          lastSignInAt: number | null;
          role: "OPERATOR" | "SUPER_ADMIN";
          status: "ACTIVE" | "DISABLED";
          username: string;
        }
      >;
    };
    public: {
      bootstrapStatus: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        { needsSetup: boolean }
      >;
    };
  };
  audits: {
    admin: {
      list: FunctionReference<
        "query",
        "public",
        {
          action?:
            | "ADMIN_ACCOUNT_CREATED"
            | "ADMIN_ACCOUNT_STATUS_UPDATED"
            | "COMMUNITY_POST_APPROVED"
            | "COMMUNITY_POST_REJECTED"
            | "DISPUTE_RESOLVED"
            | "FEE_RULE_UPDATED"
            | "IDENTITY_PII_VIEWED"
            | "IDENTITY_VERIFICATION_APPROVED"
            | "IDENTITY_VERIFICATION_REJECTED"
            | "LEAD_CREATED"
            | "LEAD_REMOVED"
            | "LEAD_UPDATED"
            | "LEGAL_DOCUMENT_UPDATED"
            | "ORDER_CANCELLED_BY_ADMIN"
            | "PET_PLACE_CREATED"
            | "PET_PLACE_DELETED"
            | "PET_PLACE_UPDATED"
            | "PET_PLACES_AMAP_SYNCED"
            | "PET_PLACES_OPEN_DATA_IMPORTED"
            | "REFUND_APPROVED"
            | "REFUND_COMPLETED"
            | "REFUND_FAILED"
            | "REFUND_REJECTED"
            | "SETTLEMENT_COMPLETED"
            | "SITE_SELECTION_CSV_IMPORTED"
            | "SITE_SELECTION_OVERRIDE_UPDATED"
            | "SITE_SELECTION_SYNCED"
            | "SITTER_EARLY_BIRD_UPDATED"
            | "STUDENT_PII_VIEWED"
            | "STUDENT_VERIFICATION_APPROVED"
            | "STUDENT_VERIFICATION_REJECTED"
            | "USER_DISABLED"
            | "USER_ENABLED"
            | "USER_ROLE_UPDATED"
            | "WITHDRAWAL_APPROVE"
            | "WITHDRAWAL_CANCEL"
            | "WITHDRAWAL_REJECT";
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          resourceType?: string;
          search?: string;
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"adminAuditLogs">;
            action:
              | "ADMIN_ACCOUNT_CREATED"
              | "ADMIN_ACCOUNT_STATUS_UPDATED"
              | "COMMUNITY_POST_APPROVED"
              | "COMMUNITY_POST_REJECTED"
              | "DISPUTE_RESOLVED"
              | "FEE_RULE_UPDATED"
              | "IDENTITY_PII_VIEWED"
              | "IDENTITY_VERIFICATION_APPROVED"
              | "IDENTITY_VERIFICATION_REJECTED"
              | "LEAD_CREATED"
              | "LEAD_REMOVED"
              | "LEAD_UPDATED"
              | "LEGAL_DOCUMENT_UPDATED"
              | "ORDER_CANCELLED_BY_ADMIN"
              | "PET_PLACE_CREATED"
              | "PET_PLACE_DELETED"
              | "PET_PLACE_UPDATED"
              | "PET_PLACES_AMAP_SYNCED"
              | "PET_PLACES_OPEN_DATA_IMPORTED"
              | "REFUND_APPROVED"
              | "REFUND_COMPLETED"
              | "REFUND_FAILED"
              | "REFUND_REJECTED"
              | "SETTLEMENT_COMPLETED"
              | "SITE_SELECTION_CSV_IMPORTED"
              | "SITE_SELECTION_OVERRIDE_UPDATED"
              | "SITE_SELECTION_SYNCED"
              | "SITTER_EARLY_BIRD_UPDATED"
              | "STUDENT_PII_VIEWED"
              | "STUDENT_VERIFICATION_APPROVED"
              | "STUDENT_VERIFICATION_REJECTED"
              | "USER_DISABLED"
              | "USER_ENABLED"
              | "USER_ROLE_UPDATED"
              | "WITHDRAWAL_APPROVE"
              | "WITHDRAWAL_CANCEL"
              | "WITHDRAWAL_REJECT";
            actor: string;
            detail: string;
            resourceId: string;
            resourceType: string;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
    };
  };
  auth: {
    changePassword: FunctionReference<
      "mutation",
      "public",
      {
        currentPassword: string;
        newPassword: string;
        signOutOtherSessions?: boolean;
      },
      | { success: true }
      | {
          success: false;
          userError:
            | { error: "NOT_LOGGED_IN" }
            | { error: "INVALID_CREDENTIALS" }
            | { error: "RATE_LIMITED"; retryAfterMs: number }
            | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
            | { error: "PASSWORD_TOO_LONG"; maximumLength: number }
            | { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" }
            | { error: "PASSWORD_TOO_COMMON" };
        }
    >;
    isAuthenticated: FunctionReference<
      "query",
      "public",
      Record<string, never>,
      boolean
    >;
    refreshSession: FunctionReference<
      "mutation",
      "public",
      { refreshToken: string },
      | {
          kind: "rotated";
          tokens: {
            accessToken: string;
            refreshToken: string;
            refreshTokenExpiresAt: number;
            userId: string;
          };
        }
      | { kind: "noSession" }
    >;
    signInWithUsernamePassword: FunctionReference<
      "mutation",
      "public",
      { password: string; username: string },
      | {
          status: "complete";
          tokens: {
            accessToken: string;
            refreshToken: string;
            refreshTokenExpiresAt: number;
            userId: string;
          };
        }
      | {
          status: "error";
          userError:
            | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
            | { error: "PASSWORD_TOO_LONG"; maximumLength: number }
            | { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" }
            | { error: "INVALID_CREDENTIALS" }
            | { error: "RATE_LIMITED"; retryAfterMs: number }
            | { error: "USER_NOT_FOUND" };
        }
    >;
    signOut: FunctionReference<
      "mutation",
      "public",
      { refreshToken: string },
      null
    >;
    signUpWithUsernamePassword: FunctionReference<
      "mutation",
      "public",
      { password: string; username: string },
      | {
          status: "complete";
          tokens: {
            accessToken: string;
            refreshToken: string;
            refreshTokenExpiresAt: number;
            userId: string;
          };
        }
      | {
          status: "error";
          userError:
            | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
            | { error: "PASSWORD_TOO_LONG"; maximumLength: number }
            | { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" }
            | { error: "PASSWORD_TOO_COMMON" }
            | { error: "USERNAME_TOO_SHORT"; minimumLength: number }
            | { error: "USERNAME_TOO_LONG"; maximumLength: number }
            | { error: "USERNAME_HAS_SURROUNDING_WHITESPACE" }
            | { error: "USERNAME_HAS_INVALID_CHARACTERS" }
            | { error: "USERNAME_TAKEN" };
        }
    >;
  };
  community: {
    admin: {
      approvePost: FunctionReference<
        "mutation",
        "public",
        { id: Id<"communityPosts"> },
        {
          _creationTime: number;
          _id: Id<"communityPosts">;
          authorAvatarUrl: string | null;
          authorId: Id<"users">;
          authorName: string;
          content: string;
          hugCount: number;
          milestoneText: string;
          moderationReason: string;
          moderationRisk: "HIGH" | "LOW" | "MEDIUM";
          moderationStatus:
            "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";
          mood: string;
          petBreed: string;
          petName: string;
          resolvedImageUrls: Array<string>;
          reviewNote: string;
          reviewedAt: number | null;
          reviewedBy: string;
          riskPriority: number;
          visibility: "PRIVATE" | "PUBLIC";
        }
      >;
      listPosts: FunctionReference<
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
          status?: "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"communityPosts">;
            authorAvatarUrl: string | null;
            authorId: Id<"users">;
            authorName: string;
            content: string;
            hugCount: number;
            milestoneText: string;
            moderationReason: string;
            moderationRisk: "HIGH" | "LOW" | "MEDIUM";
            moderationStatus:
              "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";
            mood: string;
            petBreed: string;
            petName: string;
            resolvedImageUrls: Array<string>;
            reviewNote: string;
            reviewedAt: number | null;
            reviewedBy: string;
            riskPriority: number;
            visibility: "PRIVATE" | "PUBLIC";
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      rejectPost: FunctionReference<
        "mutation",
        "public",
        { id: Id<"communityPosts">; reason: string },
        {
          _creationTime: number;
          _id: Id<"communityPosts">;
          authorAvatarUrl: string | null;
          authorId: Id<"users">;
          authorName: string;
          content: string;
          hugCount: number;
          milestoneText: string;
          moderationReason: string;
          moderationRisk: "HIGH" | "LOW" | "MEDIUM";
          moderationStatus:
            "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";
          mood: string;
          petBreed: string;
          petName: string;
          resolvedImageUrls: Array<string>;
          reviewNote: string;
          reviewedAt: number | null;
          reviewedBy: string;
          riskPriority: number;
          visibility: "PRIVATE" | "PUBLIC";
        }
      >;
    };
  };
  dispatch: {
    admin: {
      compare: FunctionReference<
        "query",
        "public",
        { asOfMs: number; limit?: number },
        {
          candidateEdges: number;
          greedy: {
            assigned: number;
            assignments: Array<{
              distanceKm: number;
              score: number;
              studentId: Id<"users">;
              studentName: string;
              taskCommunity: string;
              taskId: Id<"tasks">;
            }>;
            strategy: "GREEDY" | "KM";
            totalDistanceKm: number;
            totalScore: number;
          };
          km: {
            assigned: number;
            assignments: Array<{
              distanceKm: number;
              score: number;
              studentId: Id<"users">;
              studentName: string;
              taskCommunity: string;
              taskId: Id<"tasks">;
            }>;
            strategy: "GREEDY" | "KM";
            totalDistanceKm: number;
            totalScore: number;
          };
          radiusKm: number;
          readOnly: true;
          scoreGap: number;
          studentCount: number;
          taskCount: number;
        }
      >;
    };
  };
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
        { id: Id<"leads">; status: "NEW" }
      >;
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
  legal: {
    admin: {
      getUserAgreement: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        {
          content: string;
          contentHash: string;
          docKey: "USER_AGREEMENT";
          effectiveDate: string;
          isCustomized: boolean;
          operatorName: string;
          serviceContact: string;
          summary: string;
          title: string;
          updatedAt: number | null;
          updatedBy: string;
          version: string;
        }
      >;
      resetUserAgreement: FunctionReference<
        "mutation",
        "public",
        Record<string, never>,
        {
          content: string;
          contentHash: string;
          docKey: "USER_AGREEMENT";
          effectiveDate: string;
          isCustomized: boolean;
          operatorName: string;
          serviceContact: string;
          summary: string;
          title: string;
          updatedAt: number | null;
          updatedBy: string;
          version: string;
        }
      >;
      saveUserAgreement: FunctionReference<
        "mutation",
        "public",
        {
          content: string;
          effectiveDate: string;
          operatorName: string;
          serviceContact: string;
          summary: string;
          title: string;
          version: string;
        },
        {
          content: string;
          contentHash: string;
          docKey: "USER_AGREEMENT";
          effectiveDate: string;
          isCustomized: boolean;
          operatorName: string;
          serviceContact: string;
          summary: string;
          title: string;
          updatedAt: number | null;
          updatedBy: string;
          version: string;
        }
      >;
    };
  };
  marketplace: {
    admin: {
      approveWithdrawal: FunctionReference<
        "action",
        "public",
        { id: Id<"withdrawalRequests">; note?: string },
        {
          _creationTime: number;
          _id: Id<"withdrawalRequests">;
          amountFen: number;
          channel: "WECHAT_CHANGE";
          channelOrderId: string;
          feeFen: number;
          netAmountFen: number;
          nextReconcileAt?: number;
          note: string;
          outBillNo?: string;
          packageInfo?: string;
          processedAt: number | null;
          reconciliationAnomaly?: string;
          reviewedBy?: string;
          settlementCount: number;
          settlementIds: Array<Id<"settlementRecords">>;
          sitterId: Id<"users">;
          sitterName: string;
          status:
            | "CANCELLED"
            | "FAILED"
            | "PAID"
            | "PENDING"
            | "PROCESSING"
            | "REJECTED"
            | "WAIT_USER_CONFIRM";
          transferFailReason?: string;
          transferState?: string;
          updatedAt: number;
          wechatTransferBillNo?: string;
        }
      >;
      cancelWithdrawal: FunctionReference<
        "action",
        "public",
        { id: Id<"withdrawalRequests">; reason?: string },
        {
          _creationTime: number;
          _id: Id<"withdrawalRequests">;
          amountFen: number;
          channel: "WECHAT_CHANGE";
          channelOrderId: string;
          feeFen: number;
          netAmountFen: number;
          nextReconcileAt?: number;
          note: string;
          outBillNo?: string;
          packageInfo?: string;
          processedAt: number | null;
          reconciliationAnomaly?: string;
          reviewedBy?: string;
          settlementCount: number;
          settlementIds: Array<Id<"settlementRecords">>;
          sitterId: Id<"users">;
          sitterName: string;
          status:
            | "CANCELLED"
            | "FAILED"
            | "PAID"
            | "PENDING"
            | "PROCESSING"
            | "REJECTED"
            | "WAIT_USER_CONFIRM";
          transferFailReason?: string;
          transferState?: string;
          updatedAt: number;
          wechatTransferBillNo?: string;
        }
      >;
      ensureDefaultFeeRules: FunctionReference<
        "mutation",
        "public",
        Record<string, never>,
        Array<{
          _creationTime: number;
          _id: Id<"feeRules">;
          active: boolean;
          earlyBirdQuota: number;
          ownerFeeBps: number;
          ownerFeeCapFen: number;
          ownerFeeMinFen: number;
          repeatTier2MinOrders: number;
          repeatTier2OwnerFeeBps: number;
          repeatTier2SitterFeeBps: number;
          repeatTier3MinOrders: number;
          repeatTier3OwnerFeeBps: number;
          repeatTier3OwnerFeeCapFen: number;
          repeatTier3SitterFeeBps: number;
          serviceCategory: "FEEDING" | "WALKING";
          sitterFeeBps: number;
          updatedAt: number;
        }>
      >;
      listDisputes: FunctionReference<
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
          status?:
            | "CLOSED"
            | "OPEN"
            | "RESOLVED_REFUND"
            | "RESOLVED_RELEASE"
            | "UNDER_REVIEW";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"disputes">;
            category: string;
            description: string;
            openedBy: Id<"users">;
            openedRole: "OWNER" | "SITTER";
            openerName: string;
            orderAmountFen: number;
            orderId: Id<"orders">;
            orderStatus:
              | "CANCELLED"
              | "COMPLETED"
              | "DISPUTED"
              | "IN_SERVICE"
              | "PAID"
              | "PENDING_CONFIRM"
              | "REFUNDED"
              | "REFUNDING"
              | "SETTLED"
              | "UNPAID"
              | null;
            resolution: string;
            resolvedAt: number | null;
            resolvedBy: string;
            resolvedEvidenceUrls: Array<string>;
            status:
              | "CLOSED"
              | "OPEN"
              | "RESOLVED_REFUND"
              | "RESOLVED_RELEASE"
              | "UNDER_REVIEW";
            taskId: Id<"tasks">;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      listFeeRules: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        Array<{
          _creationTime: number;
          _id: Id<"feeRules">;
          active: boolean;
          earlyBirdQuota: number;
          ownerFeeBps: number;
          ownerFeeCapFen: number;
          ownerFeeMinFen: number;
          repeatTier2MinOrders: number;
          repeatTier2OwnerFeeBps: number;
          repeatTier2SitterFeeBps: number;
          repeatTier3MinOrders: number;
          repeatTier3OwnerFeeBps: number;
          repeatTier3OwnerFeeCapFen: number;
          repeatTier3SitterFeeBps: number;
          serviceCategory: "FEEDING" | "WALKING";
          sitterFeeBps: number;
          updatedAt: number;
        }>
      >;
      listSettlements: FunctionReference<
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
          status?:
            | "CANCELLED"
            | "ELIGIBLE"
            | "FAILED"
            | "NOT_READY"
            | "ON_HOLD"
            | "PROCESSING"
            | "SETTLED";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"settlementRecords">;
            baseAmountFen: number;
            channel: string;
            channelOrderId: string;
            earlyBirdApplied: boolean;
            eligibleAt: number | null;
            hasOpenDispute: boolean;
            holdReason: string;
            lastError: string;
            orderId: Id<"orders">;
            orderStatus:
              | "CANCELLED"
              | "COMPLETED"
              | "DISPUTED"
              | "IN_SERVICE"
              | "PAID"
              | "PENDING_CONFIRM"
              | "REFUNDED"
              | "REFUNDING"
              | "SETTLED"
              | "UNPAID"
              | null;
            outOrderNo: string;
            ownerFeeFen: number;
            ownerPayFen: number;
            platformRevenueFen: number;
            settledAt: number | null;
            sitterFeeFen: number;
            sitterId: Id<"users">;
            sitterName: string;
            sitterPayoutFen: number;
            status:
              | "CANCELLED"
              | "ELIGIBLE"
              | "FAILED"
              | "NOT_READY"
              | "ON_HOLD"
              | "PROCESSING"
              | "SETTLED";
            taskId: Id<"tasks">;
            updatedAt: number;
            withdrawalId: Id<"withdrawalRequests"> | null;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      listWithdrawals: FunctionReference<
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
          status?:
            | "CANCELLED"
            | "FAILED"
            | "PAID"
            | "PENDING"
            | "PROCESSING"
            | "REJECTED"
            | "WAIT_USER_CONFIRM";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"withdrawalRequests">;
            amountFen: number;
            channel: "WECHAT_CHANGE";
            channelOrderId: string;
            feeFen: number;
            netAmountFen: number;
            nextReconcileAt?: number;
            note: string;
            outBillNo?: string;
            packageInfo?: string;
            processedAt: number | null;
            reconciliationAnomaly?: string;
            reviewedBy?: string;
            settlementCount: number;
            settlementIds: Array<Id<"settlementRecords">>;
            sitterId: Id<"users">;
            sitterName: string;
            status:
              | "CANCELLED"
              | "FAILED"
              | "PAID"
              | "PENDING"
              | "PROCESSING"
              | "REJECTED"
              | "WAIT_USER_CONFIRM";
            transferFailReason?: string;
            transferState?: string;
            updatedAt: number;
            wechatTransferBillNo?: string;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      rejectWithdrawal: FunctionReference<
        "mutation",
        "public",
        { id: Id<"withdrawalRequests">; note?: string },
        {
          _creationTime: number;
          _id: Id<"withdrawalRequests">;
          amountFen: number;
          channel: "WECHAT_CHANGE";
          channelOrderId: string;
          feeFen: number;
          netAmountFen: number;
          nextReconcileAt?: number;
          note: string;
          outBillNo?: string;
          packageInfo?: string;
          processedAt: number | null;
          reconciliationAnomaly?: string;
          reviewedBy?: string;
          settlementCount: number;
          settlementIds: Array<Id<"settlementRecords">>;
          sitterId: Id<"users">;
          sitterName: string;
          status:
            | "CANCELLED"
            | "FAILED"
            | "PAID"
            | "PENDING"
            | "PROCESSING"
            | "REJECTED"
            | "WAIT_USER_CONFIRM";
          transferFailReason?: string;
          transferState?: string;
          updatedAt: number;
          wechatTransferBillNo?: string;
        }
      >;
      resolveDispute: FunctionReference<
        "mutation",
        "public",
        {
          action: "REFUND" | "RELEASE";
          id: Id<"disputes">;
          resolution: string;
        },
        {
          _creationTime: number;
          _id: Id<"disputes">;
          category: string;
          description: string;
          openedBy: Id<"users">;
          openedRole: "OWNER" | "SITTER";
          openerName: string;
          orderAmountFen: number;
          orderId: Id<"orders">;
          orderStatus:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID"
            | null;
          resolution: string;
          resolvedAt: number | null;
          resolvedBy: string;
          resolvedEvidenceUrls: Array<string>;
          status:
            | "CLOSED"
            | "OPEN"
            | "RESOLVED_REFUND"
            | "RESOLVED_RELEASE"
            | "UNDER_REVIEW";
          taskId: Id<"tasks">;
        }
      >;
      settleRecord: FunctionReference<
        "mutation",
        "public",
        { channelOrderId?: string; id: Id<"settlementRecords">; note?: string },
        {
          _creationTime: number;
          _id: Id<"settlementRecords">;
          baseAmountFen: number;
          channel: string;
          channelOrderId: string;
          earlyBirdApplied: boolean;
          eligibleAt: number | null;
          hasOpenDispute: boolean;
          holdReason: string;
          lastError: string;
          orderId: Id<"orders">;
          orderStatus:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID"
            | null;
          outOrderNo: string;
          ownerFeeFen: number;
          ownerPayFen: number;
          platformRevenueFen: number;
          settledAt: number | null;
          sitterFeeFen: number;
          sitterId: Id<"users">;
          sitterName: string;
          sitterPayoutFen: number;
          status:
            | "CANCELLED"
            | "ELIGIBLE"
            | "FAILED"
            | "NOT_READY"
            | "ON_HOLD"
            | "PROCESSING"
            | "SETTLED";
          taskId: Id<"tasks">;
          updatedAt: number;
          withdrawalId: Id<"withdrawalRequests"> | null;
        }
      >;
      syncWithdrawal: FunctionReference<
        "action",
        "public",
        { id: Id<"withdrawalRequests"> },
        {
          _creationTime: number;
          _id: Id<"withdrawalRequests">;
          amountFen: number;
          channel: "WECHAT_CHANGE";
          channelOrderId: string;
          feeFen: number;
          netAmountFen: number;
          nextReconcileAt?: number;
          note: string;
          outBillNo?: string;
          packageInfo?: string;
          processedAt: number | null;
          reconciliationAnomaly?: string;
          reviewedBy?: string;
          settlementCount: number;
          settlementIds: Array<Id<"settlementRecords">>;
          sitterId: Id<"users">;
          sitterName: string;
          status:
            | "CANCELLED"
            | "FAILED"
            | "PAID"
            | "PENDING"
            | "PROCESSING"
            | "REJECTED"
            | "WAIT_USER_CONFIRM";
          transferFailReason?: string;
          transferState?: string;
          updatedAt: number;
          wechatTransferBillNo?: string;
        }
      >;
      upsertFeeRule: FunctionReference<
        "mutation",
        "public",
        {
          active?: boolean;
          earlyBirdQuota: number;
          ownerFeeBps: number;
          ownerFeeCapFen: number;
          ownerFeeMinFen: number;
          repeatTier2MinOrders: number;
          repeatTier2OwnerFeeBps: number;
          repeatTier2SitterFeeBps: number;
          repeatTier3MinOrders: number;
          repeatTier3OwnerFeeBps: number;
          repeatTier3OwnerFeeCapFen: number;
          repeatTier3SitterFeeBps: number;
          serviceCategory: "FEEDING" | "WALKING";
          sitterFeeBps: number;
        },
        {
          _creationTime: number;
          _id: Id<"feeRules">;
          active: boolean;
          earlyBirdQuota: number;
          ownerFeeBps: number;
          ownerFeeCapFen: number;
          ownerFeeMinFen: number;
          repeatTier2MinOrders: number;
          repeatTier2OwnerFeeBps: number;
          repeatTier2SitterFeeBps: number;
          repeatTier3MinOrders: number;
          repeatTier3OwnerFeeBps: number;
          repeatTier3OwnerFeeCapFen: number;
          repeatTier3SitterFeeBps: number;
          serviceCategory: "FEEDING" | "WALKING";
          sitterFeeBps: number;
          updatedAt: number;
        }
      >;
    };
  };
  orders: {
    admin: {
      approveRefund: FunctionReference<
        "action",
        "public",
        { completeImmediately?: boolean; id: Id<"refunds"> },
        {
          _creationTime: number;
          _id: Id<"refunds">;
          amountFen: number;
          lastError: string;
          orderId: Id<"orders">;
          orderStatus:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID"
            | null;
          outRefundNo: string;
          paymentId: Id<"payments">;
          paymentStatus:
            | "CLOSED"
            | "FAILED"
            | "PAID"
            | "PAID_LATE"
            | "PREPARED"
            | "PREPARING"
            | null;
          reason: string;
          requestedBy: Id<"users">;
          requesterName: string;
          reviewedBy: string;
          source?:
            "ADMIN_CANCEL" | "DISPUTE_REFUND" | "LATE_PAYMENT" | "USER_REQUEST";
          status:
            "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
          succeededAt: number | null;
          totalFen: number;
          updatedAt: number;
        }
      >;
      cancelOrder: FunctionReference<
        "mutation",
        "public",
        { id: Id<"orders">; reason: string },
        {
          _creationTime: number;
          _id: Id<"orders">;
          addressMasked: string;
          amountFen: number;
          baseAmountFen: number;
          community: string;
          completedAt: number | null;
          confirmedAt: number | null;
          dispute: {
            category: string;
            createdAt: string;
            description: string;
            evidencePhotos: Array<string>;
            id: Id<"disputes">;
            openedBy: Id<"users">;
            openedRole: "OWNER" | "SITTER";
            orderId: Id<"orders">;
            resolution?: string;
            resolvedAt?: string;
            resolvedBy?: string;
            status:
              | "CLOSED"
              | "OPEN"
              | "RESOLVED_REFUND"
              | "RESOLVED_RELEASE"
              | "UNDER_REVIEW";
            taskId: Id<"tasks">;
          } | null;
          feeFen: number;
          messages: Array<{
            content: string;
            createdAt: number;
            id: Id<"orderMessages">;
            imageUrl: string;
            senderId: Id<"users">;
            senderName: string;
            senderRole: "OWNER" | "SITTER";
          }>;
          note: string;
          ownerFeeFen: number;
          ownerId: Id<"users">;
          ownerName: string;
          paidAt: number | null;
          paymentStatus:
            | "CLOSED"
            | "FAILED"
            | "PAID"
            | "PAID_LATE"
            | "PREPARED"
            | "PREPARING"
            | null;
          petName: string;
          refund: {
            amountFen: number;
            createdAt: string;
            id: Id<"refunds">;
            orderId: Id<"orders">;
            outRefundNo: string;
            paymentId: Id<"payments">;
            reason: string;
            status:
              "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
            succeededAt?: string;
            totalFen: number;
            wechatRefundId?: string;
          } | null;
          serviceCategory: "FEEDING" | "WALKING";
          serviceDate: string;
          settlement: {
            channel: string;
            channelOrderId: string;
            holdReason: string;
            id: Id<"settlementRecords">;
            status:
              | "CANCELLED"
              | "ELIGIBLE"
              | "FAILED"
              | "NOT_READY"
              | "ON_HOLD"
              | "PROCESSING"
              | "SETTLED";
          } | null;
          sitterFeeFen: number;
          status:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID";
          studentFen: number;
          studentId: Id<"users">;
          studentName: string;
          taskId: Id<"tasks">;
          taskStatus:
            | "BIDDING"
            | "BOOKED"
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "EXPIRED"
            | "IN_SERVICE"
            | "PENDING_CONFIRM"
            | "PENDING_PAYMENT"
            | "REFUNDING"
            | "SETTLED"
            | null;
          timeWindow: string;
          visitDays: number;
          visits: Array<{
            arriveDistanceM: number;
            arrivePhotoUrl: string;
            checkInAt: number | null;
            checklistDone: Array<string>;
            completedAt: number | null;
            dayIndex: number;
            durationSeconds: number;
            id: Id<"taskVisits">;
            leaveDistanceM: number;
            leavePhotoUrl: string;
            photoUrls: Array<string>;
            status: "COMPLETED" | "IN_SERVICE" | "PENDING";
            timeWindow: string;
            visitDate: string;
          }>;
        }
      >;
      completeRefund: FunctionReference<
        "mutation",
        "public",
        { id: Id<"refunds"> },
        {
          _creationTime: number;
          _id: Id<"refunds">;
          amountFen: number;
          lastError: string;
          orderId: Id<"orders">;
          orderStatus:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID"
            | null;
          outRefundNo: string;
          paymentId: Id<"payments">;
          paymentStatus:
            | "CLOSED"
            | "FAILED"
            | "PAID"
            | "PAID_LATE"
            | "PREPARED"
            | "PREPARING"
            | null;
          reason: string;
          requestedBy: Id<"users">;
          requesterName: string;
          reviewedBy: string;
          source?:
            "ADMIN_CANCEL" | "DISPUTE_REFUND" | "LATE_PAYMENT" | "USER_REQUEST";
          status:
            "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
          succeededAt: number | null;
          totalFen: number;
          updatedAt: number;
        }
      >;
      failRefund: FunctionReference<
        "mutation",
        "public",
        { errorMessage: string; id: Id<"refunds"> },
        {
          _creationTime: number;
          _id: Id<"refunds">;
          amountFen: number;
          lastError: string;
          orderId: Id<"orders">;
          orderStatus:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID"
            | null;
          outRefundNo: string;
          paymentId: Id<"payments">;
          paymentStatus:
            | "CLOSED"
            | "FAILED"
            | "PAID"
            | "PAID_LATE"
            | "PREPARED"
            | "PREPARING"
            | null;
          reason: string;
          requestedBy: Id<"users">;
          requesterName: string;
          reviewedBy: string;
          source?:
            "ADMIN_CANCEL" | "DISPUTE_REFUND" | "LATE_PAYMENT" | "USER_REQUEST";
          status:
            "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
          succeededAt: number | null;
          totalFen: number;
          updatedAt: number;
        }
      >;
      getOrder: FunctionReference<
        "query",
        "public",
        { id: Id<"orders"> },
        {
          _creationTime: number;
          _id: Id<"orders">;
          addressMasked: string;
          amountFen: number;
          baseAmountFen: number;
          community: string;
          completedAt: number | null;
          confirmedAt: number | null;
          dispute: {
            category: string;
            createdAt: string;
            description: string;
            evidencePhotos: Array<string>;
            id: Id<"disputes">;
            openedBy: Id<"users">;
            openedRole: "OWNER" | "SITTER";
            orderId: Id<"orders">;
            resolution?: string;
            resolvedAt?: string;
            resolvedBy?: string;
            status:
              | "CLOSED"
              | "OPEN"
              | "RESOLVED_REFUND"
              | "RESOLVED_RELEASE"
              | "UNDER_REVIEW";
            taskId: Id<"tasks">;
          } | null;
          feeFen: number;
          messages: Array<{
            content: string;
            createdAt: number;
            id: Id<"orderMessages">;
            imageUrl: string;
            senderId: Id<"users">;
            senderName: string;
            senderRole: "OWNER" | "SITTER";
          }>;
          note: string;
          ownerFeeFen: number;
          ownerId: Id<"users">;
          ownerName: string;
          paidAt: number | null;
          paymentStatus:
            | "CLOSED"
            | "FAILED"
            | "PAID"
            | "PAID_LATE"
            | "PREPARED"
            | "PREPARING"
            | null;
          petName: string;
          refund: {
            amountFen: number;
            createdAt: string;
            id: Id<"refunds">;
            orderId: Id<"orders">;
            outRefundNo: string;
            paymentId: Id<"payments">;
            reason: string;
            status:
              "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
            succeededAt?: string;
            totalFen: number;
            wechatRefundId?: string;
          } | null;
          serviceCategory: "FEEDING" | "WALKING";
          serviceDate: string;
          settlement: {
            channel: string;
            channelOrderId: string;
            holdReason: string;
            id: Id<"settlementRecords">;
            status:
              | "CANCELLED"
              | "ELIGIBLE"
              | "FAILED"
              | "NOT_READY"
              | "ON_HOLD"
              | "PROCESSING"
              | "SETTLED";
          } | null;
          sitterFeeFen: number;
          status:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID";
          studentFen: number;
          studentId: Id<"users">;
          studentName: string;
          taskId: Id<"tasks">;
          taskStatus:
            | "BIDDING"
            | "BOOKED"
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "EXPIRED"
            | "IN_SERVICE"
            | "PENDING_CONFIRM"
            | "PENDING_PAYMENT"
            | "REFUNDING"
            | "SETTLED"
            | null;
          timeWindow: string;
          visitDays: number;
          visits: Array<{
            arriveDistanceM: number;
            arrivePhotoUrl: string;
            checkInAt: number | null;
            checklistDone: Array<string>;
            completedAt: number | null;
            dayIndex: number;
            durationSeconds: number;
            id: Id<"taskVisits">;
            leaveDistanceM: number;
            leavePhotoUrl: string;
            photoUrls: Array<string>;
            status: "COMPLETED" | "IN_SERVICE" | "PENDING";
            timeWindow: string;
            visitDate: string;
          }>;
        } | null
      >;
      listOrders: FunctionReference<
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
          search?: string;
          status?:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"orders">;
            amountFen: number;
            baseAmountFen: number;
            community: string;
            completedAt: number | null;
            confirmedAt: number | null;
            feeFen: number;
            ownerFeeFen: number;
            ownerId: Id<"users">;
            ownerName: string;
            paidAt: number | null;
            paymentStatus:
              | "CLOSED"
              | "FAILED"
              | "PAID"
              | "PAID_LATE"
              | "PREPARED"
              | "PREPARING"
              | null;
            petName: string;
            serviceCategory: "FEEDING" | "WALKING";
            serviceDate: string;
            sitterFeeFen: number;
            status:
              | "CANCELLED"
              | "COMPLETED"
              | "DISPUTED"
              | "IN_SERVICE"
              | "PAID"
              | "PENDING_CONFIRM"
              | "REFUNDED"
              | "REFUNDING"
              | "SETTLED"
              | "UNPAID";
            studentFen: number;
            studentId: Id<"users">;
            studentName: string;
            taskId: Id<"tasks">;
            taskStatus:
              | "BIDDING"
              | "BOOKED"
              | "CANCELLED"
              | "COMPLETED"
              | "DISPUTED"
              | "EXPIRED"
              | "IN_SERVICE"
              | "PENDING_CONFIRM"
              | "PENDING_PAYMENT"
              | "REFUNDING"
              | "SETTLED"
              | null;
            timeWindow: string;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      listRefunds: FunctionReference<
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
          status?:
            "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"refunds">;
            amountFen: number;
            lastError: string;
            orderId: Id<"orders">;
            orderStatus:
              | "CANCELLED"
              | "COMPLETED"
              | "DISPUTED"
              | "IN_SERVICE"
              | "PAID"
              | "PENDING_CONFIRM"
              | "REFUNDED"
              | "REFUNDING"
              | "SETTLED"
              | "UNPAID"
              | null;
            outRefundNo: string;
            paymentId: Id<"payments">;
            paymentStatus:
              | "CLOSED"
              | "FAILED"
              | "PAID"
              | "PAID_LATE"
              | "PREPARED"
              | "PREPARING"
              | null;
            reason: string;
            requestedBy: Id<"users">;
            requesterName: string;
            reviewedBy: string;
            source?:
              | "ADMIN_CANCEL"
              | "DISPUTE_REFUND"
              | "LATE_PAYMENT"
              | "USER_REQUEST";
            status:
              "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
            succeededAt: number | null;
            totalFen: number;
            updatedAt: number;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      rejectRefund: FunctionReference<
        "mutation",
        "public",
        { id: Id<"refunds">; reason?: string },
        {
          _creationTime: number;
          _id: Id<"refunds">;
          amountFen: number;
          lastError: string;
          orderId: Id<"orders">;
          orderStatus:
            | "CANCELLED"
            | "COMPLETED"
            | "DISPUTED"
            | "IN_SERVICE"
            | "PAID"
            | "PENDING_CONFIRM"
            | "REFUNDED"
            | "REFUNDING"
            | "SETTLED"
            | "UNPAID"
            | null;
          outRefundNo: string;
          paymentId: Id<"payments">;
          paymentStatus:
            | "CLOSED"
            | "FAILED"
            | "PAID"
            | "PAID_LATE"
            | "PREPARED"
            | "PREPARING"
            | null;
          reason: string;
          requestedBy: Id<"users">;
          requesterName: string;
          reviewedBy: string;
          source?:
            "ADMIN_CANCEL" | "DISPUTE_REFUND" | "LATE_PAYMENT" | "USER_REQUEST";
          status:
            "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
          succeededAt: number | null;
          totalFen: number;
          updatedAt: number;
        }
      >;
    };
  };
  overview: {
    admin: {
      get: FunctionReference<
        "query",
        "public",
        { dayStartMs: number },
        {
          activeOrders: number;
          completedOrders: number;
          disabledUsers: number;
          eligibleSettlements: number;
          frozenSettlementFen: number;
          grossPaidFen: number;
          leads: {
            closed: number;
            contacted: number;
            new: number;
            owner: number;
            student: number;
            total: number;
          };
          openDisputes: number;
          pendingCommunity: number;
          pendingIdentities: number;
          pendingRefunds: number;
          pendingVerifications: number;
          pendingWithdrawalFen: number;
          pendingWithdrawals: number;
          platformRevenueFen: number;
          todayOrders: number;
          users: number;
          verifiedStudents: number;
        }
      >;
    };
  };
  petPlaces: {
    admin: {
      createPlace: FunctionReference<
        "mutation",
        "public",
        {
          acceptsLargeDog?: boolean;
          address: string;
          businessArea?: string;
          catFriendly?: boolean;
          category: "GROOMING" | "PARK" | "VET";
          costText?: string;
          district: string;
          dogPolicy:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          hasOffLeashArea?: boolean;
          hasSelfWash?: boolean;
          hasWasteBag?: boolean;
          latitude: number | null;
          longitude: number | null;
          name: string;
          openTime?: string;
          operatorNote?: string;
          parkingNote?: string;
          partnerStatus?: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          phone?: string;
        },
        {
          _creationTime: number;
          _id: Id<"petPlaces">;
          acceptsLargeDog: boolean;
          adcode: string;
          address: string;
          amapPoiId?: string;
          amapTypeCode: string;
          businessArea: string;
          catFriendly: boolean;
          category: "GROOMING" | "PARK" | "VET";
          city: string;
          costText: string;
          district: string;
          dogPolicy:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          geohash4?: string;
          geohash5?: string;
          hasOffLeashArea: boolean;
          hasSelfWash: boolean;
          hasWasteBag: boolean;
          latitude: number | null;
          longitude: number | null;
          name: string;
          nameKey: string;
          openDataAuthority: string;
          openDataParkLevel: string;
          openTime: string;
          operatorNote: string;
          parkingNote: string;
          partnerStatus: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          phone: string;
          rating: number | null;
          source: "AMAP" | "BEIJING_OPEN_DATA" | "MANUAL";
          sources: Array<"AMAP" | "BEIJING_OPEN_DATA" | "MANUAL">;
          syncedAt: number;
          updatedAt: number;
          verifiedAt: number | null;
        }
      >;
      deletePlace: FunctionReference<
        "mutation",
        "public",
        { id: Id<"petPlaces"> },
        { deleted: true; name: string }
      >;
      getStats: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        {
          amapConfigured: boolean;
          byDistrict: Array<{
            count: number;
            district: string;
            groomingCount: number;
            parkCount: number;
          }>;
          contactedOrPartneredCount: number;
          dogFriendlyCount: number;
          forbiddenCount: number;
          geocodedCount: number;
          groomingCount: number;
          openDataCount: number;
          parkCount: number;
          totalCount: number;
          unverifiedCount: number;
          vetCount: number;
        }
      >;
      importOpenData: FunctionReference<
        "action",
        "public",
        {
          defaultCategory?: "GROOMING" | "PARK" | "VET";
          geocodeMissing?: boolean;
          rawText: string;
        },
        {
          created: number;
          geocoded: number;
          parsed: number;
          skipped: number;
          updated: number;
        }
      >;
      list: FunctionReference<
        "query",
        "public",
        {
          category?: "GROOMING" | "PARK" | "VET";
          district?: string;
          dogPolicy?:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          partnerStatus?: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          search?: string;
          source?: "AMAP" | "BEIJING_OPEN_DATA" | "MANUAL";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"petPlaces">;
            acceptsLargeDog: boolean;
            adcode: string;
            address: string;
            amapPoiId?: string;
            amapTypeCode: string;
            businessArea: string;
            catFriendly: boolean;
            category: "GROOMING" | "PARK" | "VET";
            city: string;
            costText: string;
            district: string;
            dogPolicy:
              | "FORBIDDEN"
              | "FRIENDLY"
              | "LEASH_ONLY"
              | "OUTER_ONLY"
              | "UNKNOWN";
            geohash4?: string;
            geohash5?: string;
            hasOffLeashArea: boolean;
            hasSelfWash: boolean;
            hasWasteBag: boolean;
            latitude: number | null;
            longitude: number | null;
            name: string;
            nameKey: string;
            openDataAuthority: string;
            openDataParkLevel: string;
            openTime: string;
            operatorNote: string;
            parkingNote: string;
            partnerStatus: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
            phone: string;
            rating: number | null;
            source: "AMAP" | "BEIJING_OPEN_DATA" | "MANUAL";
            sources: Array<"AMAP" | "BEIJING_OPEN_DATA" | "MANUAL">;
            syncedAt: number;
            updatedAt: number;
            verifiedAt: number | null;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      listMapPoints: FunctionReference<
        "query",
        "public",
        {
          category?: "GROOMING" | "PARK" | "VET";
          district?: string;
          dogPolicy?:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          partnerStatus?: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          search?: string;
          source?: "AMAP" | "BEIJING_OPEN_DATA" | "MANUAL";
        },
        Array<{
          _id: Id<"petPlaces">;
          address: string;
          businessArea: string;
          catFriendly: boolean;
          category: "GROOMING" | "PARK" | "VET";
          district: string;
          dogPolicy:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          hasOffLeashArea: boolean;
          hasSelfWash: boolean;
          latitude: number;
          longitude: number;
          name: string;
          openTime: string;
          partnerStatus: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          phone: string;
          rating: number | null;
          sources: Array<"AMAP" | "BEIJING_OPEN_DATA" | "MANUAL">;
        }>
      >;
      syncFromAmap: FunctionReference<
        "action",
        "public",
        {
          category: "ALL" | "GROOMING" | "PARK" | "VET";
          districtAdcode: string;
          maxPages?: number;
        },
        {
          created: number;
          district: string;
          fetched: number;
          requestsMade: number;
          skipped: number;
          updated: number;
        }
      >;
      updatePlace: FunctionReference<
        "mutation",
        "public",
        {
          acceptsLargeDog?: boolean;
          address?: string;
          businessArea?: string;
          catFriendly?: boolean;
          costText?: string;
          dogPolicy?:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          hasOffLeashArea?: boolean;
          hasSelfWash?: boolean;
          hasWasteBag?: boolean;
          id: Id<"petPlaces">;
          latitude?: number | null;
          longitude?: number | null;
          openTime?: string;
          operatorNote?: string;
          parkingNote?: string;
          partnerStatus?: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          phone?: string;
        },
        {
          _creationTime: number;
          _id: Id<"petPlaces">;
          acceptsLargeDog: boolean;
          adcode: string;
          address: string;
          amapPoiId?: string;
          amapTypeCode: string;
          businessArea: string;
          catFriendly: boolean;
          category: "GROOMING" | "PARK" | "VET";
          city: string;
          costText: string;
          district: string;
          dogPolicy:
            "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
          geohash4?: string;
          geohash5?: string;
          hasOffLeashArea: boolean;
          hasSelfWash: boolean;
          hasWasteBag: boolean;
          latitude: number | null;
          longitude: number | null;
          name: string;
          nameKey: string;
          openDataAuthority: string;
          openDataParkLevel: string;
          openTime: string;
          operatorNote: string;
          parkingNote: string;
          partnerStatus: "CONTACTED" | "NONE" | "PARTNERED" | "TARGET";
          phone: string;
          rating: number | null;
          source: "AMAP" | "BEIJING_OPEN_DATA" | "MANUAL";
          sources: Array<"AMAP" | "BEIJING_OPEN_DATA" | "MANUAL">;
          syncedAt: number;
          updatedAt: number;
          verifiedAt: number | null;
        }
      >;
    };
  };
  siteSelection: {
    admin: {
      getAmapSyncStatus: FunctionReference<
        "query",
        "public",
        { workflowId: string },
        | { completedZones: number; status: "inProgress" }
        | {
            failedZones: Array<{ reason: string; zoneCode: string }>;
            status: "completed";
            syncedAt: number;
            syncedCount: number;
          }
        | { error: string; status: "failed" }
        | { status: "canceled" }
      >;
      getDashboard: FunctionReference<
        "query",
        "public",
        Record<string, never>,
        {
          amapConfigured: boolean;
          districtStats: Array<{
            avgScore: number;
            district: string;
            priorityLaunchCount: number;
            syncedCount: number;
            topZoneName: string;
            zoneCount: number;
          }>;
          medians: { demandAxis: number; supplyAxis: number };
          summary: {
            amapSyncedZones: number;
            campusRecruitmentCount: number;
            lastAmapSyncedAt: number | null;
            opsEnrichedZones: number;
            priorityLaunchCount: number;
            topZoneCode: string;
            topZoneName: string;
            topZoneScore: number;
            totalCampuses: number;
            totalZones: number;
          };
          zones: Array<{
            amapSyncedAt: number | null;
            campusesWithin3kmCount: number;
            campusesWithin5kmCount: number;
            competitorAvgPriceYuan: number | null;
            consumerPowerScore: number;
            demandAxisScore: number;
            district: string;
            estimatedStudentsWithin5km: number;
            fulfillmentScore: number;
            geohash: string;
            groundPromoEaseScore: number | null;
            landmarkSummary: string;
            lat: number;
            lng: number;
            name: string;
            nearbyCampuses: Array<{
              campus: string;
              distanceKm: number;
              distanceTier: "SUBWAY_5KM" | "WALK_BIKE";
              estimatedStudents: number;
              id: string;
              name: string;
            }>;
            officeCount: number;
            opsNote: string;
            opsUpdatedAt: number | null;
            opsUpdatedBy: string;
            parkCount: number;
            petDemandScore: number;
            petHospitalCount: number;
            petShopCount: number;
            poiSource: "AMAP" | "BASELINE";
            promoEfficiencyScore: number;
            quadrant:
              | "CAMPUS_RECRUITMENT"
              | "HOLD"
              | "PRIORITY_LAUNCH"
              | "SUBWAY_EXPANSION";
            rank: number;
            rawStudentSupply3km: number;
            rawStudentSupply5km: number;
            recommendedAction: string;
            rentAffordabilityIndex: number;
            residentialCount: number;
            sampleCommunities: Array<{
              address: string;
              distanceM: number;
              name: string;
            }>;
            sampleParks: Array<{
              address: string;
              distanceM: number;
              name: string;
            }>;
            samplePetHospitals: Array<{
              address: string;
              distanceM: number;
              name: string;
            }>;
            samplePetShops: Array<{
              address: string;
              distanceM: number;
              name: string;
            }>;
            socialHeatScore: number | null;
            studentSupplyScore: number;
            subwayStationCount: number;
            supplyAxisScore: number;
            totalScore: number;
            youngPopulationIndex: number;
            zoneCode: string;
          }>;
        }
      >;
      importZoneOpsCsv: FunctionReference<
        "mutation",
        "public",
        {
          rows: Array<{
            competitorAvgPriceYuan: number | null;
            groundPromoEaseScore: number | null;
            opsNote: string;
            socialHeatScore: number | null;
            zoneKey: string;
          }>;
        },
        { skippedKeys: Array<string>; updatedCount: number }
      >;
      syncZonesFromAmap: FunctionReference<
        "action",
        "public",
        { zoneCodes: Array<string> },
        {
          failedZones: Array<{ reason: string; zoneCode: string }>;
          queuedCount: number;
          syncedAt: number;
          syncedCount: number;
          workflowId: string | null;
        }
      >;
      updateZoneOpsOverride: FunctionReference<
        "mutation",
        "public",
        {
          competitorAvgPriceYuan: number | null;
          groundPromoEaseScore: number | null;
          opsNote: string;
          socialHeatScore: number | null;
          zoneCode: string;
        },
        { updatedAt: number; zoneCode: string }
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
    seedAdminScenario: FunctionReference<
      "mutation",
      "public",
      Record<string, never>,
      {
        biddingTaskId: Id<"tasks">;
        communityPostId: Id<"communityPosts">;
        disputeId: Id<"disputes">;
        eligibleSettlementId: Id<"settlementRecords">;
        heldSettlementId: Id<"settlementRecords">;
        identityVerificationId: Id<"identityVerifications">;
        ownerId: Id<"users">;
        refundId: Id<"refunds">;
        refundOrderId: Id<"orders">;
        studentId: Id<"users">;
        studentVerificationId: Id<"studentVerifications">;
        withdrawalId: Id<"withdrawalRequests">;
      }
    >;
  };
  users: {
    admin: {
      get: FunctionReference<
        "query",
        "public",
        { id: Id<"users"> },
        {
          _creationTime: number;
          _id: Id<"users">;
          acceptedCategories: Array<"FEEDING" | "WALKING">;
          accountStatus: "ACTIVE" | "DISABLED";
          activeOrders: number;
          avatarUrl: string;
          disabledAt: number | null;
          disabledReason: string;
          doneCount: number;
          earlyBird: boolean;
          earlyBirdQuota: number;
          earlyBirdUsed: number;
          extraPetPriceFen?: number;
          feedBasePriceFen?: number;
          holidayPriceFen?: number;
          intro: string;
          introVideoDurationSec?: number;
          isSitter?: boolean;
          locationUpdatedAt: number | null;
          maxDogWeightKg: number;
          name: string;
          onboardingCompletedAt?: number;
          ownerVerified: boolean;
          phoneMask: string;
          primaryRole?: "OWNER" | "SITTER";
          rating: number;
          resolvedAvatarUrl: string | null;
          roleSwitchedAt?: number;
          school: string;
          serviceCommunity?: string;
          serviceRadiusKm: number;
          sitterLocationActive?: boolean;
          sitterPersona?: "HOMEMAKER" | "NEIGHBOR" | "PRO_SITTER" | "STUDENT";
          sitterRegisteredAt?: number;
          sitterTags?: Array<string>;
          studentStatus:
            "EXPIRED" | "PENDING" | "REJECTED" | "UNVERIFIED" | "VERIFIED";
          studentVerified: boolean;
          updatedAt: number;
          userAgreementVersion?: string;
          verificationExpiresAt: number | null;
          walkBasePriceFen?: number;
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
          search?: string;
          status?: "ACTIVE" | "DISABLED";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"users">;
            acceptedCategories: Array<"FEEDING" | "WALKING">;
            accountStatus: "ACTIVE" | "DISABLED";
            activeOrders: number;
            avatarUrl: string;
            disabledAt: number | null;
            disabledReason: string;
            doneCount: number;
            earlyBird: boolean;
            earlyBirdQuota: number;
            earlyBirdUsed: number;
            extraPetPriceFen?: number;
            feedBasePriceFen?: number;
            holidayPriceFen?: number;
            intro: string;
            introVideoDurationSec?: number;
            isSitter?: boolean;
            locationUpdatedAt: number | null;
            maxDogWeightKg: number;
            name: string;
            onboardingCompletedAt?: number;
            ownerVerified: boolean;
            phoneMask: string;
            primaryRole?: "OWNER" | "SITTER";
            rating: number;
            resolvedAvatarUrl: string | null;
            roleSwitchedAt?: number;
            school: string;
            serviceCommunity?: string;
            serviceRadiusKm: number;
            sitterLocationActive?: boolean;
            sitterPersona?: "HOMEMAKER" | "NEIGHBOR" | "PRO_SITTER" | "STUDENT";
            sitterRegisteredAt?: number;
            sitterTags?: Array<string>;
            studentStatus:
              "EXPIRED" | "PENDING" | "REJECTED" | "UNVERIFIED" | "VERIFIED";
            studentVerified: boolean;
            updatedAt: number;
            userAgreementVersion?: string;
            verificationExpiresAt: number | null;
            walkBasePriceFen?: number;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      updateEarlyBird: FunctionReference<
        "mutation",
        "public",
        { enabled: boolean; id: Id<"users">; quota?: number },
        {
          _creationTime: number;
          _id: Id<"users">;
          acceptedCategories: Array<"FEEDING" | "WALKING">;
          accountStatus: "ACTIVE" | "DISABLED";
          activeOrders: number;
          avatarUrl: string;
          disabledAt: number | null;
          disabledReason: string;
          doneCount: number;
          earlyBird: boolean;
          earlyBirdQuota: number;
          earlyBirdUsed: number;
          extraPetPriceFen?: number;
          feedBasePriceFen?: number;
          holidayPriceFen?: number;
          intro: string;
          introVideoDurationSec?: number;
          isSitter?: boolean;
          locationUpdatedAt: number | null;
          maxDogWeightKg: number;
          name: string;
          onboardingCompletedAt?: number;
          ownerVerified: boolean;
          phoneMask: string;
          primaryRole?: "OWNER" | "SITTER";
          rating: number;
          resolvedAvatarUrl: string | null;
          roleSwitchedAt?: number;
          school: string;
          serviceCommunity?: string;
          serviceRadiusKm: number;
          sitterLocationActive?: boolean;
          sitterPersona?: "HOMEMAKER" | "NEIGHBOR" | "PRO_SITTER" | "STUDENT";
          sitterRegisteredAt?: number;
          sitterTags?: Array<string>;
          studentStatus:
            "EXPIRED" | "PENDING" | "REJECTED" | "UNVERIFIED" | "VERIFIED";
          studentVerified: boolean;
          updatedAt: number;
          userAgreementVersion?: string;
          verificationExpiresAt: number | null;
          walkBasePriceFen?: number;
        }
      >;
      updateRole: FunctionReference<
        "mutation",
        "public",
        { id: Id<"users">; isSitter: boolean; primaryRole: "OWNER" | "SITTER" },
        {
          _creationTime: number;
          _id: Id<"users">;
          acceptedCategories: Array<"FEEDING" | "WALKING">;
          accountStatus: "ACTIVE" | "DISABLED";
          activeOrders: number;
          avatarUrl: string;
          disabledAt: number | null;
          disabledReason: string;
          doneCount: number;
          earlyBird: boolean;
          earlyBirdQuota: number;
          earlyBirdUsed: number;
          extraPetPriceFen?: number;
          feedBasePriceFen?: number;
          holidayPriceFen?: number;
          intro: string;
          introVideoDurationSec?: number;
          isSitter?: boolean;
          locationUpdatedAt: number | null;
          maxDogWeightKg: number;
          name: string;
          onboardingCompletedAt?: number;
          ownerVerified: boolean;
          phoneMask: string;
          primaryRole?: "OWNER" | "SITTER";
          rating: number;
          resolvedAvatarUrl: string | null;
          roleSwitchedAt?: number;
          school: string;
          serviceCommunity?: string;
          serviceRadiusKm: number;
          sitterLocationActive?: boolean;
          sitterPersona?: "HOMEMAKER" | "NEIGHBOR" | "PRO_SITTER" | "STUDENT";
          sitterRegisteredAt?: number;
          sitterTags?: Array<string>;
          studentStatus:
            "EXPIRED" | "PENDING" | "REJECTED" | "UNVERIFIED" | "VERIFIED";
          studentVerified: boolean;
          updatedAt: number;
          userAgreementVersion?: string;
          verificationExpiresAt: number | null;
          walkBasePriceFen?: number;
        }
      >;
      updateStatus: FunctionReference<
        "mutation",
        "public",
        { id: Id<"users">; reason?: string; status: "ACTIVE" | "DISABLED" },
        {
          _creationTime: number;
          _id: Id<"users">;
          acceptedCategories: Array<"FEEDING" | "WALKING">;
          accountStatus: "ACTIVE" | "DISABLED";
          activeOrders: number;
          avatarUrl: string;
          disabledAt: number | null;
          disabledReason: string;
          doneCount: number;
          earlyBird: boolean;
          earlyBirdQuota: number;
          earlyBirdUsed: number;
          extraPetPriceFen?: number;
          feedBasePriceFen?: number;
          holidayPriceFen?: number;
          intro: string;
          introVideoDurationSec?: number;
          isSitter?: boolean;
          locationUpdatedAt: number | null;
          maxDogWeightKg: number;
          name: string;
          onboardingCompletedAt?: number;
          ownerVerified: boolean;
          phoneMask: string;
          primaryRole?: "OWNER" | "SITTER";
          rating: number;
          resolvedAvatarUrl: string | null;
          roleSwitchedAt?: number;
          school: string;
          serviceCommunity?: string;
          serviceRadiusKm: number;
          sitterLocationActive?: boolean;
          sitterPersona?: "HOMEMAKER" | "NEIGHBOR" | "PRO_SITTER" | "STUDENT";
          sitterRegisteredAt?: number;
          sitterTags?: Array<string>;
          studentStatus:
            "EXPIRED" | "PENDING" | "REJECTED" | "UNVERIFIED" | "VERIFIED";
          studentVerified: boolean;
          updatedAt: number;
          userAgreementVersion?: string;
          verificationExpiresAt: number | null;
          walkBasePriceFen?: number;
        }
      >;
    };
  };
  verifications: {
    admin: {
      approveIdentityVerification: FunctionReference<
        "mutation",
        "public",
        { id: Id<"identityVerifications"> },
        {
          _creationTime: number;
          _id: Id<"identityVerifications">;
          consentVersion: string;
          idNumberMask: string;
          provider: "MANUAL_REVIEW" | "TENCENT_FACEID";
          realNameMasked: string;
          reviewNote: string;
          reviewedAt: number | null;
          reviewedBy: string;
          status: "PENDING" | "REJECTED" | "VERIFIED";
          submittedAt: number;
          updatedAt: number;
          userId: Id<"users">;
          userName: string;
          verifiedAt: number | null;
        }
      >;
      approveStudentVerification: FunctionReference<
        "mutation",
        "public",
        { id: Id<"studentVerifications">; validUntilDate?: string },
        {
          _creationTime: number;
          _id: Id<"studentVerifications">;
          chsiCodeMasked: string;
          enrollmentYear: number;
          major: string;
          realNameMasked: string;
          reviewNote: string;
          reviewedAt: number | null;
          reviewedBy: string;
          school: string;
          status: "EXPIRED" | "PENDING" | "REJECTED" | "VERIFIED";
          studentNoMasked: string;
          submittedAt: number;
          updatedAt: number;
          userId: Id<"users">;
          userName: string;
          validUntil: number | null;
        }
      >;
      listIdentityVerifications: FunctionReference<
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
          status?: "PENDING" | "REJECTED" | "VERIFIED";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"identityVerifications">;
            consentVersion: string;
            idNumberMask: string;
            provider: "MANUAL_REVIEW" | "TENCENT_FACEID";
            realNameMasked: string;
            reviewNote: string;
            reviewedAt: number | null;
            reviewedBy: string;
            status: "PENDING" | "REJECTED" | "VERIFIED";
            submittedAt: number;
            updatedAt: number;
            userId: Id<"users">;
            userName: string;
            verifiedAt: number | null;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      listStudentVerifications: FunctionReference<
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
          status?: "EXPIRED" | "PENDING" | "REJECTED" | "VERIFIED";
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            _creationTime: number;
            _id: Id<"studentVerifications">;
            chsiCodeMasked: string;
            enrollmentYear: number;
            major: string;
            realNameMasked: string;
            reviewNote: string;
            reviewedAt: number | null;
            reviewedBy: string;
            school: string;
            status: "EXPIRED" | "PENDING" | "REJECTED" | "VERIFIED";
            studentNoMasked: string;
            submittedAt: number;
            updatedAt: number;
            userId: Id<"users">;
            userName: string;
            validUntil: number | null;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      rejectIdentityVerification: FunctionReference<
        "mutation",
        "public",
        { id: Id<"identityVerifications">; reason: string },
        {
          _creationTime: number;
          _id: Id<"identityVerifications">;
          consentVersion: string;
          idNumberMask: string;
          provider: "MANUAL_REVIEW" | "TENCENT_FACEID";
          realNameMasked: string;
          reviewNote: string;
          reviewedAt: number | null;
          reviewedBy: string;
          status: "PENDING" | "REJECTED" | "VERIFIED";
          submittedAt: number;
          updatedAt: number;
          userId: Id<"users">;
          userName: string;
          verifiedAt: number | null;
        }
      >;
      rejectStudentVerification: FunctionReference<
        "mutation",
        "public",
        { id: Id<"studentVerifications">; reason: string },
        {
          _creationTime: number;
          _id: Id<"studentVerifications">;
          chsiCodeMasked: string;
          enrollmentYear: number;
          major: string;
          realNameMasked: string;
          reviewNote: string;
          reviewedAt: number | null;
          reviewedBy: string;
          school: string;
          status: "EXPIRED" | "PENDING" | "REJECTED" | "VERIFIED";
          studentNoMasked: string;
          submittedAt: number;
          updatedAt: number;
          userId: Id<"users">;
          userName: string;
          validUntil: number | null;
        }
      >;
      revealIdentityPii: FunctionReference<
        "mutation",
        "public",
        { id: Id<"identityVerifications"> },
        { id: Id<"identityVerifications">; idNumber: string; realName: string }
      >;
      revealStudentPii: FunctionReference<
        "mutation",
        "public",
        { id: Id<"studentVerifications"> },
        {
          chsiCode: string;
          id: Id<"studentVerifications">;
          realName: string;
          studentNo: string;
        }
      >;
    };
  };
};
export type InternalApiType = {};
