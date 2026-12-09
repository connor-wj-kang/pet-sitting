import { api } from "@pet-sitting/backend/api-spec";
import { getFunctionName } from "convex/server";
import { describe, expect, test } from "vitest";

describe("workspace api spec", () => {
  test("exposes typed public function references for workspace frontends", () => {
    expect(getFunctionName(api.health.check)).toBe("health:check");
    expect(getFunctionName(api.leads.public.create)).toBe(
      "leads/public:create",
    );
    expect(getFunctionName(api.leads.admin.get)).toBe("leads/admin:get");
    expect(getFunctionName(api.leads.admin.list)).toBe("leads/admin:list");
    expect(getFunctionName(api.leads.admin.remove)).toBe("leads/admin:remove");
    expect(getFunctionName(api.leads.admin.stats)).toBe("leads/admin:stats");
    expect(getFunctionName(api.leads.admin.update)).toBe("leads/admin:update");
  });
});
