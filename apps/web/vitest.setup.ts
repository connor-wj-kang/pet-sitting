import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

configure({ asyncUtilTimeout: 3000 });

const DEFAULT_TEST_TIME_ISO = "2030-06-15T10:00:00.000Z";

const resolveTestSystemTime = (): number => {
  const raw = process.env.VITEST_SYSTEM_TIME_ISO ?? DEFAULT_TEST_TIME_ISO;
  const parsed = Date.parse(raw);

  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid VITEST_SYSTEM_TIME_ISO: ${raw}`);
  }

  return parsed;
};

if (typeof window !== "undefined") {
  const existingMatchMedia: unknown = Reflect.get(window, "matchMedia");

  if (typeof existingMatchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      value: (query: string): MediaQueryList => {
        return {
          addEventListener: () => {},
          addListener: () => {},
          dispatchEvent: () => false,
          matches: false,
          media: query,
          onchange: null,
          removeEventListener: () => {},
          removeListener: () => {},
        };
      },
      writable: true,
    });
  }

  const existingIntersectionObserver: unknown = Reflect.get(
    window,
    "IntersectionObserver",
  );

  if (typeof existingIntersectionObserver !== "function") {
    class MockIntersectionObserver implements IntersectionObserver {
      readonly root: Document | Element | null = null;
      readonly rootMargin = "";
      readonly thresholds: readonly number[] = [];

      disconnect = () => {};
      observe = () => {};
      takeRecords = (): IntersectionObserverEntry[] => [];
      unobserve = () => {};
    }

    Object.defineProperty(window, "IntersectionObserver", {
      value: MockIntersectionObserver,
      writable: true,
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({
    now: resolveTestSystemTime(),
    toFake: ["Date"],
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
