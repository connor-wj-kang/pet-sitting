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

afterEach(cleanup);
