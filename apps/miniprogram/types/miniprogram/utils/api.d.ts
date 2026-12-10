export type ApiRequestOptions = {
  auth?: boolean;
  data?: unknown;
  header?: Record<string, string>;
  method?: "DELETE" | "GET" | "POST" | "PUT";
  retried?: boolean;
  timeout?: number;
};

export type UploadResult = {
  filename?: string;
  mimeType?: string;
  path: string;
  size?: number;
  storageId?: string;
  url: string;
};

export const mediaUrl: (path?: null | string) => string;
export const q: (
  params: Record<string, boolean | null | number | string | undefined>,
) => string;
export const request: <T = unknown>(
  path: string,
  options?: ApiRequestOptions,
) => Promise<T>;
export const upload: (filePath: string) => Promise<UploadResult>;
