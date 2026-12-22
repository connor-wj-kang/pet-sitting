import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

type AvatarComponentConfig = {
  data: { loadFailed: boolean };
  methods: {
    onImageError: (this: AvatarInstance) => void;
  };
  observers: {
    photoUrl: (this: AvatarInstance) => void;
  };
  properties: {
    muted: { type: BooleanConstructor; value: boolean };
    photoUrl: { type: StringConstructor; value: string };
    size: { type: StringConstructor; value: string };
    species: { type: StringConstructor; value: string };
  };
};

type AvatarData = {
  loadFailed: boolean;
  muted: boolean;
  photoUrl: string;
  size: string;
  species: string;
};

type AvatarInstance = {
  data: AvatarData;
  setData: (patch: Partial<AvatarData>) => void;
} & AvatarComponentConfig["methods"] &
  AvatarComponentConfig["observers"];

type EmptyComponentConfig = {
  methods: {
    onActionTap: (this: EmptyInstance) => void;
    onSecondaryTap: (this: EmptyInstance) => void;
  };
  properties: {
    actionLabel: { type: StringConstructor; value: string };
    description: { type: StringConstructor; value: string };
    icon: { type: StringConstructor; value: string };
    secondaryLabel: { type: StringConstructor; value: string };
    spacing: { type: StringConstructor; value: string };
    title: { type: StringConstructor; value: string };
  };
};

type EmptyInstance = {
  triggerEvent: (name: string) => void;
} & EmptyComponentConfig["methods"];

type ModalBarComponentConfig = {
  methods: {
    onLeftTap: (this: ModalBarInstance) => void;
    onRightTap: (this: ModalBarInstance) => void;
  };
  properties: {
    leftClose: { type: BooleanConstructor; value: boolean };
    leftLabel: { type: StringConstructor; value: string };
    leftText: { type: StringConstructor; value: string };
    modalLayout: {
      type: ObjectConstructor;
      value: {
        grabberStyle: string;
        headerRowStyle: string;
        isWide: boolean;
        shellTopStyle: string;
        showGrabber: boolean;
      };
    };
    rightDisabled: { type: BooleanConstructor; value: boolean };
    rightLabel: { type: StringConstructor; value: string };
    rightLoading: { type: BooleanConstructor; value: boolean };
    rightText: { type: StringConstructor; value: string };
    rightTone: { type: StringConstructor; value: string };
    rightType: { type: StringConstructor; value: string };
    title: { type: StringConstructor; value: string };
    titleAlign: { type: StringConstructor; value: string };
  };
};

type ModalBarData = {
  leftClose: boolean;
  leftLabel: string;
  leftText: string;
  modalLayout: ModalBarComponentConfig["properties"]["modalLayout"]["value"];
  rightDisabled: boolean;
  rightLabel: string;
  rightLoading: boolean;
  rightText: string;
  rightTone: string;
  rightType: string;
  title: string;
  titleAlign: string;
};

type ModalBarInstance = {
  data: ModalBarData;
  triggerEvent: (name: string) => void;
} & ModalBarComponentConfig["methods"];

type NavBarComponentConfig = {
  data: {
    capsuleHeight: number;
    capsuleTop: number;
    isWide: boolean;
    navBottomPadding: number;
    navLeftInset: number;
    navRightInset: number;
    titleMaxWidth: number;
  };
  lifetimes: {
    attached: (this: NavBarInstance) => void;
    detached: (this: NavBarInstance) => void;
  };
  methods: {
    onBack: (this: NavBarInstance) => void;
    onRight: (this: NavBarInstance) => void;
    scheduleSettledSync: (this: NavBarInstance) => void;
    syncNavMetrics: (this: NavBarInstance, viewport?: unknown) => void;
  };
  pageLifetimes: {
    resize: (
      this: NavBarInstance,
      size: { size: { windowHeight: number; windowWidth: number } },
    ) => void;
    show: (this: NavBarInstance) => void;
  };
  properties: {
    back: { type: BooleanConstructor; value: boolean };
    customBack: { type: BooleanConstructor; value: boolean };
    fallbackUrl: { type: StringConstructor; value: string };
    rightIcon: { type: StringConstructor; value: string };
    rightText: { type: StringConstructor; value: string };
    title: { type: StringConstructor; value: string };
    transparent: { type: BooleanConstructor; value: boolean };
  };
};

type NavBarData = {
  back: boolean;
  capsuleHeight: number;
  capsuleTop: number;
  customBack: boolean;
  fallbackUrl: string;
  isWide: boolean;
  navBottomPadding: number;
  navLeftInset: number;
  navRightInset: number;
  rightIcon: string;
  rightText: string;
  title: string;
  titleMaxWidth: number;
  transparent: boolean;
};

type NavBarInstance = {
  data: NavBarData;
  pageLifetimes: NavBarComponentConfig["pageLifetimes"];
  setData: (patch: Record<string, unknown>) => void;
  triggerEvent: (name: string) => void;
} & NavBarComponentConfig["lifetimes"] &
  NavBarComponentConfig["methods"];

type PetBackdropComponentConfig = {
  data: { isWide: boolean };
  lifetimes: {
    attached: (this: PetBackdropInstance) => void;
    detached: (this: PetBackdropInstance) => void;
  };
  methods: {
    applyWideState: (this: PetBackdropInstance, isWide: boolean) => void;
    syncViewport: (
      this: PetBackdropInstance,
      overrideWindowWidth?: number,
      overrideWindowHeight?: number,
    ) => void;
  };
  pageLifetimes: {
    resize: (
      this: PetBackdropInstance,
      size: { size: { windowHeight: number; windowWidth: number } },
    ) => void;
    show: (this: PetBackdropInstance) => void;
  };
  properties: {
    variant: { type: StringConstructor; value: string };
  };
};

type PetBackdropInstance = {
  data: { isWide: boolean; variant: string };
  pageLifetimes: PetBackdropComponentConfig["pageLifetimes"];
  setData: (patch: Partial<{ isWide: boolean }>) => void;
} & PetBackdropComponentConfig["lifetimes"] &
  PetBackdropComponentConfig["methods"];

type ToastComponentConfig = {
  data: { topStyle: string };
  lifetimes: {
    attached: (this: ToastInstance) => void;
    detached: (this: ToastInstance) => void;
  };
  methods: {
    onActionTap: (this: ToastInstance) => void;
    onDismissTap: (this: ToastInstance) => void;
    syncTopOffset: (this: ToastInstance, overrideWindowWidth?: number) => void;
  };
  pageLifetimes: {
    resize: (
      this: ToastInstance,
      size: { size: { windowHeight: number; windowWidth: number } },
    ) => void;
    show: (this: ToastInstance) => void;
  };
  properties: {
    actionText: { type: StringConstructor; value: string };
    message: { type: StringConstructor; value: string };
    visible: { type: BooleanConstructor; value: boolean };
  };
};

type ToastInstance = {
  data: {
    actionText: string;
    message: string;
    topStyle: string;
    visible: boolean;
  };
  pageLifetimes: ToastComponentConfig["pageLifetimes"];
  setData: (patch: Partial<{ topStyle: string }>) => void;
  triggerEvent: (name: string) => void;
} & ToastComponentConfig["lifetimes"] &
  ToastComponentConfig["methods"];

const WORKSPACE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const COMPONENTS_DIR = path.join(WORKSPACE_DIR, "miniprogram", "components");

describe("miniprogram shared components", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Component");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("nav-bar defaults fallbackUrl to /pages/v2/schedule/index, trims unused setData fields, and cleans up subscriptions", async () => {
    vi.resetModules();
    vi.useFakeTimers();

    const navigateBack = vi.fn();
    const reLaunch = vi.fn();
    const triggerEvent = vi.fn();
    const setNavigationBarColor = vi.fn();
    const offWindowResize = vi.fn();
    const offMenuButton = vi.fn();
    const offThemeChange = vi.fn();
    const setDataCalls: Array<Record<string, unknown>> = [];
    const resizeListeners: Array<
      (res: { size: { windowHeight: number; windowWidth: number } }) => void
    > = [];
    let pageStackLength = 1;
    const registered: { component: NavBarInstance | null } = {
      component: null,
    };

    Object.assign(globalThis, {
      Component: (config: NavBarComponentConfig) => {
        const data: NavBarData = {
          ...config.data,
          back: true,
          customBack: config.properties.customBack.value,
          fallbackUrl: config.properties.fallbackUrl.value,
          rightIcon: config.properties.rightIcon.value,
          rightText: config.properties.rightText.value,
          title: "测试页",
          transparent: config.properties.transparent.value,
        };
        registered.component = {
          ...config.lifetimes,
          ...config.methods,
          data,
          pageLifetimes: config.pageLifetimes,
          setData(patch: Record<string, unknown>) {
            setDataCalls.push(patch);
            Object.assign(data, patch);
          },
          triggerEvent,
        };
      },
      getCurrentPages: () =>
        Array.from({ length: pageStackLength }, (_, index) => ({
          route: `page_${String(index)}`,
        })),
      wx: {
        getAppBaseInfo: () => ({ theme: "light" }),
        getMenuButtonBoundingClientRect: () => ({
          bottom: 90,
          height: 32,
          left: 294,
          right: 381,
          top: 58,
          width: 87,
        }),
        getWindowInfo: () => ({
          safeArea: { bottom: 818, left: 0, right: 393, top: 59 },
          statusBarHeight: 59,
          windowHeight: 852,
          windowWidth: 393,
        }),
        navigateBack,
        offMenuButtonBoundingClientRectWeightChange: offMenuButton,
        offThemeChange,
        offWindowResize,
        onMenuButtonBoundingClientRectWeightChange: vi.fn(),
        onThemeChange: vi.fn(),
        onWindowResize: (
          fn: (res: {
            size: { windowHeight: number; windowWidth: number };
          }) => void,
        ) => {
          resizeListeners.push(fn);
        },
        reLaunch,
        setNavigationBarColor,
      },
    });

    await import("@miniprogram/components/nav-bar/index.js");

    if (!registered.component) {
      throw new Error("nav-bar Component() was not registered");
    }

    const navBar = registered.component;
    expect(navBar.data.fallbackUrl).toBe("/pages/v2/schedule/index");

    navBar.attached();
    expect(setDataCalls).toHaveLength(1);
    expect(Object.keys(setDataCalls[0] ?? {}).sort()).toEqual([
      "capsuleHeight",
      "capsuleTop",
      "isWide",
      "navBottomPadding",
      "navLeftInset",
      "navRightInset",
      "titleMaxWidth",
    ]);

    navBar.onBack();
    expect(reLaunch).toHaveBeenCalledWith({ url: "/pages/v2/schedule/index" });

    navBar.data.fallbackUrl = "";
    navBar.onBack();
    expect(reLaunch).toHaveBeenLastCalledWith({
      url: "/pages/v2/schedule/index",
    });

    pageStackLength = 2;
    navBar.onBack();
    expect(navigateBack).toHaveBeenCalledTimes(1);

    navBar.data.customBack = true;
    navBar.onBack();
    expect(triggerEvent).toHaveBeenCalledWith("back");

    navBar.onRight();
    expect(triggerEvent).toHaveBeenCalledWith("right");

    resizeListeners.forEach((fn) =>
      fn({ size: { windowHeight: 900, windowWidth: 720 } }),
    );
    expect(navBar.data.isWide).toBe(true);
    vi.advanceTimersByTime(120);
    expect(navBar.data.isWide).toBe(false);

    navBar.pageLifetimes.resize.call(navBar, {
      size: { windowHeight: 900, windowWidth: 720 },
    });
    expect(navBar.data.isWide).toBe(true);

    navBar.pageLifetimes.show.call(navBar);
    expect(setNavigationBarColor).toHaveBeenCalled();

    navBar.detached();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
    expect(offMenuButton).toHaveBeenCalledTimes(1);
    expect(offThemeChange).toHaveBeenCalledTimes(1);
  });

  it("v2-modal-bar exposes modalLayout, guards disabled/loading right taps, and uses semantic classes", async () => {
    vi.resetModules();

    const triggerEvent = vi.fn();
    const registered: { component: ModalBarInstance | null } = {
      component: null,
    };

    Object.assign(globalThis, {
      Component: (config: ModalBarComponentConfig) => {
        const data: ModalBarData = {
          leftClose: config.properties.leftClose.value,
          leftLabel: config.properties.leftLabel.value,
          leftText: config.properties.leftText.value,
          modalLayout: config.properties.modalLayout.value,
          rightDisabled: config.properties.rightDisabled.value,
          rightLabel: config.properties.rightLabel.value,
          rightLoading: config.properties.rightLoading.value,
          rightText: config.properties.rightText.value,
          rightTone: config.properties.rightTone.value,
          rightType: config.properties.rightType.value,
          title: config.properties.title.value,
          titleAlign: config.properties.titleAlign.value,
        };
        registered.component = {
          ...config.methods,
          data,
          triggerEvent,
        };
      },
    });

    await import("@miniprogram/components/v2-modal-bar/index.js");

    if (!registered.component) {
      throw new Error("v2-modal-bar Component() was not registered");
    }

    const modalBar = registered.component;
    expect(modalBar.data.modalLayout).toEqual({
      grabberStyle: "height:36px;",
      headerRowStyle: "padding-left:16px;padding-right:16px;",
      isWide: false,
      shellTopStyle: "",
      showGrabber: true,
    });

    modalBar.onLeftTap();
    modalBar.onRightTap();
    expect(triggerEvent).toHaveBeenNthCalledWith(1, "lefttap");
    expect(triggerEvent).toHaveBeenNthCalledWith(2, "righttap");

    modalBar.data.rightDisabled = true;
    modalBar.onRightTap();
    modalBar.data.rightDisabled = false;
    modalBar.data.rightLoading = true;
    modalBar.onRightTap();
    expect(triggerEvent).toHaveBeenCalledTimes(2);

    const wxml = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-modal-bar", "index.wxml"),
      "utf8",
    );
    const wxss = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-modal-bar", "index.wxss"),
      "utf8",
    );

    expect(wxml).toContain("modalLayout.showGrabber");
    expect(wxml).toContain('bindtap="onLeftTap"');
    expect(wxml).toContain('bindtap="onRightTap"');
    expect(wxml).not.toMatch(/\bml\./);
    expect(wxml).not.toMatch(/\bmb-/);
    expect(wxss).toContain(".v2-modal-bar-row");
    expect(wxss).toContain("@keyframes v2ModalBarPulse");
    expect(wxss).not.toMatch(/\.mb-/);
  });

  it("v2-toast syncs top offset via bindViewportMetrics, emits events, and uses semantic classes", async () => {
    vi.resetModules();

    const triggerEvent = vi.fn();
    const offWindowResize = vi.fn();
    const offMenuButton = vi.fn();
    const resizeListeners: Array<
      (res: { size: { windowHeight: number; windowWidth: number } }) => void
    > = [];
    const registered: { component: null | ToastInstance } = { component: null };

    Object.assign(globalThis, {
      Component: (config: ToastComponentConfig) => {
        const data = {
          actionText: config.properties.actionText.value,
          message: config.properties.message.value,
          topStyle: config.data.topStyle,
          visible: config.properties.visible.value,
        };
        registered.component = {
          ...config.lifetimes,
          ...config.methods,
          data,
          pageLifetimes: config.pageLifetimes,
          setData(patch: Partial<{ topStyle: string }>) {
            Object.assign(data, patch);
          },
          triggerEvent,
        };
      },
      wx: {
        getMenuButtonBoundingClientRect: () => ({
          bottom: 90,
          height: 32,
          left: 294,
          right: 381,
          top: 58,
          width: 87,
        }),
        getWindowInfo: () => ({
          safeArea: { bottom: 818, left: 0, right: 393, top: 59 },
          statusBarHeight: 59,
          windowHeight: 852,
          windowWidth: 393,
        }),
        offMenuButtonBoundingClientRectWeightChange: offMenuButton,
        offWindowResize,
        onMenuButtonBoundingClientRectWeightChange: vi.fn(),
        onWindowResize: (
          fn: (res: {
            size: { windowHeight: number; windowWidth: number };
          }) => void,
        ) => {
          resizeListeners.push(fn);
        },
      },
    });

    await import("@miniprogram/components/v2-toast/index.js");

    if (!registered.component) {
      throw new Error("v2-toast Component() was not registered");
    }

    const toast = registered.component;
    toast.attached();
    expect(toast.data.topStyle).toBe("top: 106px;");

    resizeListeners.forEach((fn) =>
      fn({ size: { windowHeight: 800, windowWidth: 720 } }),
    );
    toast.pageLifetimes.resize.call(toast, {
      size: { windowHeight: 800, windowWidth: 720 },
    });
    toast.pageLifetimes.show.call(toast);
    toast.onActionTap();
    toast.onDismissTap();
    expect(triggerEvent).toHaveBeenNthCalledWith(1, "action");
    expect(triggerEvent).toHaveBeenNthCalledWith(2, "dismiss");

    toast.detached();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
    expect(offMenuButton).toHaveBeenCalledTimes(1);

    const wxml = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-toast", "index.wxml"),
      "utf8",
    );
    const wxss = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-toast", "index.wxss"),
      "utf8",
    );
    expect(wxml).toContain('class="v2-toast-anchor"');
    expect(wxss).toContain("@keyframes v2ToastIn");
    expect(wxss).toContain(".v2-toast-pill");
  });

  it("pet-backdrop, v2-avatar, and v2-empty maintain clean runtime behavior and semantic templates", async () => {
    vi.resetModules();

    const offWindowResize = vi.fn();
    const vibrateShort = vi.fn();
    const resizeListeners: Array<
      (res: { size: { windowHeight: number; windowWidth: number } }) => void
    > = [];
    const backdropBox: { component: null | PetBackdropInstance } = {
      component: null,
    };

    Object.assign(globalThis, {
      Component: (config: PetBackdropComponentConfig) => {
        const data = {
          isWide: config.data.isWide,
          variant: config.properties.variant.value,
        };
        backdropBox.component = {
          ...config.lifetimes,
          ...config.methods,
          data,
          pageLifetimes: config.pageLifetimes,
          setData(patch: Partial<{ isWide: boolean }>) {
            Object.assign(data, patch);
          },
        };
      },
      wx: {
        getWindowInfo: () => ({
          safeArea: { bottom: 818, left: 0, right: 393, top: 59 },
          windowHeight: 852,
          windowWidth: 393,
        }),
        offWindowResize,
        onWindowResize: (
          fn: (res: {
            size: { windowHeight: number; windowWidth: number };
          }) => void,
        ) => {
          resizeListeners.push(fn);
        },
        vibrateShort,
      },
    });

    await import("@miniprogram/components/pet-backdrop/index.js");

    if (!backdropBox.component) {
      throw new Error("pet-backdrop Component() was not registered");
    }

    backdropBox.component.attached();
    expect(backdropBox.component.data.isWide).toBe(false);
    resizeListeners.forEach((fn) =>
      fn({ size: { windowHeight: 800, windowWidth: 720 } }),
    );
    expect(backdropBox.component.data.isWide).toBe(true);
    backdropBox.component.detached();
    expect(offWindowResize).toHaveBeenCalledTimes(1);

    const avatarBox: { component: AvatarInstance | null } = { component: null };
    Object.assign(globalThis, {
      Component: (config: AvatarComponentConfig) => {
        const data: AvatarData = {
          loadFailed: config.data.loadFailed,
          muted: config.properties.muted.value,
          photoUrl: config.properties.photoUrl.value,
          size: config.properties.size.value,
          species: config.properties.species.value,
        };
        avatarBox.component = {
          ...config.methods,
          ...config.observers,
          data,
          setData(patch: Partial<AvatarData>) {
            Object.assign(data, patch);
          },
        };
      },
    });
    await import("@miniprogram/components/v2-avatar/index.js");

    if (!avatarBox.component) {
      throw new Error("v2-avatar Component() was not registered");
    }

    avatarBox.component.onImageError();
    expect(avatarBox.component.data.loadFailed).toBe(true);
    avatarBox.component.photoUrl();
    expect(avatarBox.component.data.loadFailed).toBe(false);

    const emptyTrigger = vi.fn();
    const emptyBox: { component: EmptyInstance | null } = { component: null };
    Object.assign(globalThis, {
      Component: (config: EmptyComponentConfig) => {
        emptyBox.component = {
          ...config.methods,
          triggerEvent: emptyTrigger,
        };
      },
    });
    await import("@miniprogram/components/v2-empty/index.js");

    if (!emptyBox.component) {
      throw new Error("v2-empty Component() was not registered");
    }

    emptyBox.component.onActionTap();
    emptyBox.component.onSecondaryTap();
    expect(vibrateShort).toHaveBeenCalledTimes(2);
    expect(emptyTrigger).toHaveBeenNthCalledWith(1, "action");
    expect(emptyTrigger).toHaveBeenNthCalledWith(2, "secondary");

    const avatarWxss = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-avatar", "index.wxss"),
      "utf8",
    );
    const emptyWxss = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-empty", "index.wxss"),
      "utf8",
    );
    const dockWxml = fs.readFileSync(
      path.join(COMPONENTS_DIR, "v2-dock", "index.wxml"),
      "utf8",
    );

    expect(avatarWxss).toContain(".v2-avatar-photo-bg");
    expect(emptyWxss).toContain(".v2-empty-action-btn");
    expect(emptyWxss).toContain("background: #fdf0e8;");
    expect(emptyWxss).toContain("border: 1px solid rgba(168, 79, 39, 0.22);");
    expect(emptyWxss).toContain("background: #36251c;");
    expect(emptyWxss).toContain("border-color: rgba(240, 149, 103, 0.28);");
    expect(emptyWxss).not.toContain("sheet");
    expect(dockWxml).not.toContain("v2-dock-minimized");
  });
});
