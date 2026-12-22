import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

type ActionSheetComponentConfig = {
  data: ActionSheetData;
  lifetimes: {
    attached: (this: ActionSheetInstance) => void;
    detached: (this: ActionSheetInstance) => void;
  };
  methods: {
    applyLayout: (
      this: ActionSheetInstance,
      nextLayout: Pick<ActionSheetData, "isWide" | "scrimPaddingStyle">,
    ) => void;
    noop: (this: ActionSheetInstance) => void;
    onCancelTap: (this: ActionSheetInstance) => void;
    onConfirmTap: (this: ActionSheetInstance) => void;
    syncLayout: (
      this: ActionSheetInstance,
      overrideWindowWidth?: number,
      overrideWindowHeight?: number,
    ) => void;
  };
  pageLifetimes: {
    resize: (
      this: ActionSheetInstance,
      s: { size: { windowHeight: number; windowWidth: number } },
    ) => void;
    show: (this: ActionSheetInstance) => void;
  };
  properties: {
    cancelText: { type: StringConstructor; value: string };
    confirmText: { type: StringConstructor; value: string };
    danger: { type: BooleanConstructor; value: boolean };
    message: { type: StringConstructor; value: string };
    open: { type: BooleanConstructor; value: boolean };
  };
};

type ActionSheetData = {
  cancelText: string;
  confirmText: string;
  danger: boolean;
  isWide: boolean;
  message: string;
  open: boolean;
  scrimPaddingStyle: string;
};

type ActionSheetInstance = {
  data: ActionSheetData;
  pageLifetimes: ActionSheetComponentConfig["pageLifetimes"];
  setData: (patch: Partial<ActionSheetData>) => void;
  triggerEvent: (name: string) => void;
} & ActionSheetComponentConfig["lifetimes"] &
  ActionSheetComponentConfig["methods"];

const WORKSPACE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const ACTION_SHEET_DIR = path.join(
  WORKSPACE_DIR,
  "miniprogram",
  "components",
  "v2-action-sheet",
);

const readRuleBlock = (source: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(source);

  return match?.[1] ?? "";
};

const setupActionSheet = async (windowInfo?: {
  safeArea: { bottom: number; left: number; right: number; top: number };
  windowHeight: number;
  windowWidth: number;
}) => {
  vi.resetModules();

  const triggerEvent = vi.fn();
  const offWindowResize = vi.fn();
  const resizeListeners: Array<
    (res: { size: { windowHeight: number; windowWidth: number } }) => void
  > = [];
  const registered: { component: ActionSheetInstance | null } = {
    component: null,
  };

  Object.assign(globalThis, {
    Component: (config: ActionSheetComponentConfig) => {
      const data: ActionSheetData = {
        cancelText: config.properties.cancelText.value,
        confirmText: config.properties.confirmText.value,
        danger: config.properties.danger.value,
        isWide: config.data.isWide,
        message: config.properties.message.value,
        open: config.properties.open.value,
        scrimPaddingStyle: config.data.scrimPaddingStyle,
      };
      registered.component = {
        ...config.lifetimes,
        ...config.methods,
        data,
        pageLifetimes: config.pageLifetimes,
        setData(patch: Partial<ActionSheetData>) {
          Object.assign(data, patch);
        },
        triggerEvent,
      };
    },
    wx: {
      getWindowInfo: () =>
        windowInfo ?? {
          safeArea: { bottom: 898, left: 0, right: 430, top: 59 },
          windowHeight: 932,
          windowWidth: 430,
        },
      offWindowResize,
      onWindowResize: (
        fn: (res: {
          size: { windowHeight: number; windowWidth: number };
        }) => void,
      ) => {
        resizeListeners.push(fn);
      },
    },
  });

  await import("@miniprogram/components/v2-action-sheet/index.js");

  if (!registered.component) {
    throw new Error("v2-action-sheet Component() was not registered");
  }

  return {
    offWindowResize,
    resizeListeners,
    sheet: registered.component,
    triggerEvent,
  };
};

describe("miniprogram v2-action-sheet Cupertino modal positioning and spacing", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Component");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("mounts directly inside .skyline-page via absolute positioning instead of root-portal + fixed", () => {
    const wxml = fs.readFileSync(
      path.join(ACTION_SHEET_DIR, "index.wxml"),
      "utf8",
    );
    const wxss = fs.readFileSync(
      path.join(ACTION_SHEET_DIR, "index.wxss"),
      "utf8",
    );

    expect(wxml).not.toContain("<root-portal");
    expect(wxml).toContain('wx:if="{{open}}"');
    expect(wxml).toContain('catchtouchmove="noop"');

    const hostBlock = readRuleBlock(wxss, ":host");
    const scrimBlock = readRuleBlock(wxss, ".v2-as-scrim");

    expect(hostBlock).toMatch(/\bposition:\s*absolute\b/);
    expect(hostBlock).toMatch(/\bpointer-events:\s*none\b/);
    expect(scrimBlock).toMatch(/\bposition:\s*absolute\b/);
    expect(scrimBlock).toMatch(/\bpointer-events:\s*auto\b/);
    expect(wxss).not.toMatch(/\bposition:\s*fixed\b/);
  });

  it("computes safe-area bottom breathing room, responds to resizes, and emits confirm/cancel events", async () => {
    const { offWindowResize, resizeListeners, sheet, triggerEvent } =
      await setupActionSheet();

    sheet.attached();

    expect(sheet.data.isWide).toBe(false);
    expect(sheet.data.scrimPaddingStyle).toBe(
      "padding-left:16px;padding-right:16px;padding-bottom:50px;",
    );

    resizeListeners.forEach((fn) =>
      fn({ size: { windowHeight: 800, windowWidth: 720 } }),
    );
    expect(sheet.data.isWide).toBe(true);
    expect(sheet.data.scrimPaddingStyle).toBe(
      "padding-left:16px;padding-right:16px;padding-bottom:24px;",
    );

    sheet.pageLifetimes.resize.call(sheet, {
      size: { windowHeight: 932, windowWidth: 430 },
    });
    expect(sheet.data.isWide).toBe(false);
    expect(sheet.data.scrimPaddingStyle).toBe(
      "padding-left:16px;padding-right:16px;padding-bottom:50px;",
    );

    sheet.pageLifetimes.show.call(sheet);
    sheet.noop();
    sheet.onConfirmTap();
    sheet.onCancelTap();
    expect(triggerEvent).toHaveBeenNthCalledWith(1, "confirm");
    expect(triggerEvent).toHaveBeenNthCalledWith(2, "cancel");

    sheet.detached();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
  });
});
