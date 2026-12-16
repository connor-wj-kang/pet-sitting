import { internal } from "../_generated/api";
import { createDomainRouter, okData } from "../lib/http";

const PUBLIC_AGREEMENT_CACHE_CONTROL = "public, max-age=300";

const matchesIfNoneMatch = (
  headerValue: string | undefined,
  etag: string,
): boolean => {
  if (headerValue === undefined) {
    return false;
  }

  return headerValue
    .split(",")
    .map((part) => part.trim())
    .some((candidate) => {
      if (candidate === "*") {
        return true;
      }

      const normalized = candidate.startsWith("W/")
        ? candidate.slice(2).trim()
        : candidate;

      return normalized === etag;
    });
};

export const legalHttp = createDomainRouter();

legalHttp.get("/user-agreement", async (c) => {
  const document = await c.env.runQuery(
    internal.legal.ops.getUserAgreement,
    {},
  );
  const etag = `"${document.contentHash}"`;

  c.header("Cache-Control", PUBLIC_AGREEMENT_CACHE_CONTROL);
  c.header("ETag", etag);

  if (matchesIfNoneMatch(c.req.header("if-none-match"), etag)) {
    return c.body(null, 304);
  }

  return okData(c, document);
});
