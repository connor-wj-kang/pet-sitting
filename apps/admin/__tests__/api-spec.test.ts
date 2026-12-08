import { api } from "@pet-sitting/backend/api-spec";
import { getFunctionName } from "convex/server";
import { describe, expect, test } from "vitest";

describe("workspace api spec", () => {
  test("exposes typed public function references for workspace frontends", () => {
    expect(getFunctionName(api.health.check)).toBe("health:check");
    expect(getFunctionName(api.leads.create)).toBe("leads:create");
    expect(getFunctionName(api.leads.get)).toBe("leads:get");
    expect(getFunctionName(api.leads.list)).toBe("leads:list");
    expect(getFunctionName(api.leads.remove)).toBe("leads:remove");
    expect(getFunctionName(api.leads.stats)).toBe("leads:stats");
    expect(getFunctionName(api.leads.update)).toBe("leads:update");
  });
});
