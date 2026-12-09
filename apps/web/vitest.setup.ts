import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

if (
  typeof window !== "undefined" &&
  typeof Reflect.get(window, "matchMedia") !== "function"
) {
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

if (
  typeof window !== "undefined" &&
  typeof Reflect.get(window, "IntersectionObserver") !== "function"
) {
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

afterEach(cleanup);
