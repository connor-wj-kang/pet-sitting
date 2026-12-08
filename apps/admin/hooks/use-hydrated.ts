import { useSyncExternalStore } from "react";

const emptySubscribe = (): (() => void) => {
  return () => {};
};

const getClientSnapshot = (): boolean => true;

const getServerSnapshot = (): boolean => false;

export const useHydrated = (): boolean => {
  return useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
};
