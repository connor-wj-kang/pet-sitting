import { afterEach, beforeEach, vi } from "vitest";

const DEFAULT_TEST_TIME_ISO = "2030-06-15T10:00:00.000Z";

const resolveTestSystemTime = (): number => {
  const raw = process.env.VITEST_SYSTEM_TIME_ISO ?? DEFAULT_TEST_TIME_ISO;
  const parsed = Date.parse(raw);

  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid VITEST_SYSTEM_TIME_ISO: ${raw}`);
  }

  return parsed;
};

beforeEach(() => {
  vi.useFakeTimers({
    now: resolveTestSystemTime(),
    toFake: ["Date"],
  });
});

afterEach(() => {
  vi.useRealTimers();
});
