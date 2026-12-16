import { describe, expect, test } from "vitest";

import {
  AGREEMENT_ROLE_OWNER,
  AGREEMENT_ROLE_SITTER,
  AGREEMENT_VERSION,
  getCurrentAgreement,
  getIdentityConsentHash,
  normalizeAgreementItems,
  OWNER_REQUIRED_ITEMS,
  SITTER_REQUIRED_ITEMS,
  validateAgreementAcceptance,
} from "./model";

describe("legal/agreement", () => {
  test("returns agreement definitions and deterministic content hashes for OWNER and SITTER", async () => {
    const owner = await getCurrentAgreement("owner");
    const sitter = await getCurrentAgreement(" SITTER ");
    const unknown = await getCurrentAgreement("ADMIN");

    expect(owner).not.toBeNull();
    expect(owner?.version).toBe(AGREEMENT_VERSION);
    expect(owner?.requiredItems).toEqual(OWNER_REQUIRED_ITEMS);
    expect(owner?.contentHash).toMatch(/^[0-9a-f]{64}$/);

    expect(sitter).not.toBeNull();
    expect(sitter?.requiredItems).toEqual(SITTER_REQUIRED_ITEMS);
    expect(sitter?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sitter?.contentHash).not.toBe(owner?.contentHash);

    expect(unknown).toBeNull();
    const consentHash = await getIdentityConsentHash();
    expect(consentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await getIdentityConsentHash()).toBe(consentHash);

    const ownerCached = await getCurrentAgreement("OWNER");
    expect(ownerCached?.contentHash).toBe(owner?.contentHash);
  });

  test("validates and normalizes accepted required items", () => {
    const ownerCodes = OWNER_REQUIRED_ITEMS.map((item) => item.code);
    const sitterCodes = SITTER_REQUIRED_ITEMS.map((item) => item.code);

    expect(() =>
      validateAgreementAcceptance(
        AGREEMENT_ROLE_OWNER,
        AGREEMENT_VERSION,
        ownerCodes,
      ),
    ).not.toThrow();
    expect(() =>
      validateAgreementAcceptance(
        AGREEMENT_ROLE_SITTER,
        AGREEMENT_VERSION,
        sitterCodes,
      ),
    ).not.toThrow();

    expect(() =>
      validateAgreementAcceptance("UNKNOWN", AGREEMENT_VERSION, ownerCodes),
    ).toThrow();
    expect(() =>
      validateAgreementAcceptance(
        AGREEMENT_ROLE_OWNER,
        "2020-01-01",
        ownerCodes,
      ),
    ).toThrow();
    expect(() =>
      validateAgreementAcceptance(
        AGREEMENT_ROLE_OWNER,
        AGREEMENT_VERSION,
        ownerCodes.slice(0, 2),
      ),
    ).toThrow();

    expect(
      normalizeAgreementItems(AGREEMENT_ROLE_SITTER, [
        " extra_item ",
        "service_agreement",
        "sitter_identity_truth",
      ]),
    ).toEqual(["service_agreement", "sitter_identity_truth"]);
    expect(normalizeAgreementItems("INVALID", ownerCodes)).toEqual([]);
  });
});
