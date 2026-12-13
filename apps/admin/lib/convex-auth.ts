import { publicEnv } from "@/lib/env";

type LiveAuthEnv = {
  convexMockMode: boolean;
  convexUrl: string | undefined;
};

export const resolveLiveAuthEnabled = (env: LiveAuthEnv): boolean => {
  return !env.convexMockMode && Boolean(env.convexUrl);
};

export const isLiveAuthEnabled = (): boolean => {
  return resolveLiveAuthEnabled(publicEnv);
};
