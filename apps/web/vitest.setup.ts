import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

const DEFAULT_TEST_TIME_ISO = "2030-06-15T10:00:00.000Z";
const RealDate = globalThis.Date;
const realDateNow = RealDate.now.bind(RealDate);

const resolveTestSystemTime = (): number => {
  const raw = process.env.VITEST_SYSTEM_TIME_ISO ?? DEFAULT_TEST_TIME_ISO;
  const parsed = RealDate.parse(raw);

  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid VITEST_SYSTEM_TIME_ISO: ${raw}`);
  }

  return parsed;
};

let dateNowSpy: null | ReturnType<typeof vi.spyOn> = null;

const installShiftedDate = (targetMs: number): void => {
  const offsetMs = targetMs - realDateNow();
  const shiftedNow = (): number => realDateNow() + offsetMs;

  const ShiftedDate: DateConstructor = new Proxy(RealDate, {
    apply: () => new RealDate(shiftedNow()).toString(),
    construct: (target, args, newTarget) => {
      return Reflect.construct(
        target,
        args.length === 0 ? [shiftedNow()] : args,
        newTarget === ShiftedDate ? target : newTarget,
      ) as Date;
    },
  });

  dateNowSpy = vi.spyOn(RealDate, "now").mockImplementation(shiftedNow);
  vi.stubGlobal("Date", ShiftedDate);
};

if (typeof window !== "undefined" && !window.matchMedia) {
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

if (typeof window !== "undefined" && !window.IntersectionObserver) {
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

beforeEach(() => {
  installShiftedDate(resolveTestSystemTime());
});

afterEach(() => {
  cleanup();
  dateNowSpy?.mockRestore();
  dateNowSpy = null;
  vi.stubGlobal("Date", RealDate);
});
