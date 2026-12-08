/// <reference types="vite/client" />

import aggregateTest from "@convex-dev/aggregate/test";
import { convexTest } from "convex-test";

import schema from "./schema";

const modules = import.meta.glob([
  "./**/*.{js,ts}",
  "!./**/*.test.{js,ts}",
  "!./**/*.d.ts",
  "!./test.setup.ts",
]);

export const createTestConvex = () => {
  const t = convexTest(schema, modules);

  aggregateTest.register(t);

  return t;
};
