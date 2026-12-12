import { internal } from "../_generated/api";
import { createDomainRouter, okData } from "../lib/http";

export const legalHttp = createDomainRouter();

legalHttp.get("/user-agreement", async (c) => {
  const document = await c.env.runQuery(
    internal.legal.ops.getUserAgreement,
    {},
  );

  c.header("Cache-Control", "no-store");

  return okData(c, document);
});
