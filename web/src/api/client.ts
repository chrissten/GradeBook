import type { Session } from "./types";

const BASE = import.meta.env.VITE_API_URL ?? "";
const PREFIX = `${BASE}/api/v1`;

const ACCESS_KEY = "gradebook.access";
const REFRESH_KEY = "gradebook.refresh";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    message: string,
  ) {
    super(message);
  }
}

export const tokens = {
  access: () => localStorage.getItem(ACCESS_KEY),
  refresh: () => localStorage.getItem(REFRESH_KEY),
  set(session: Pick<Session, "accessToken" | "refreshToken">) {
    localStorage.setItem(ACCESS_KEY, session.accessToken);
    localStorage.setItem(REFRESH_KEY, session.refreshToken);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
};

/// Refreshing is shared: several requests expiring at once queue behind one
/// refresh rather than racing each other and invalidating the new token.
let refreshing: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  const refreshToken = tokens.refresh();
  if (!refreshToken) return false;

  refreshing ??= (async () => {
    try {
      const response = await fetch(`${PREFIX}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) {
        tokens.clear();
        return false;
      }
      tokens.set((await response.json()) as Session);
      return true;
    } finally {
      // Let the next expiry start a fresh attempt.
      setTimeout(() => (refreshing = null), 0);
    }
  })();

  return refreshing;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /// Multipart uploads pass a FormData body straight through.
  formData?: FormData;
  signal?: AbortSignal;
}

async function call(path: string, options: RequestOptions, retry = true): Promise<Response> {
  const headers: Record<string, string> = {};
  const access = tokens.access();
  if (access) headers.authorization = `Bearer ${access}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${PREFIX}${path}`, {
    method: options.method ?? (options.body || options.formData ? "POST" : "GET"),
    headers,
    body: options.formData ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    signal: options.signal,
  });

  if (response.status === 401 && retry && (await refreshSession())) {
    return call(path, options, false);
  }

  return response;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await call(path, options);

  if (response.status === 204) return undefined as T;

  if (!response.ok) {
    const detail = await response
      .json()
      .catch(() => ({ error: "Error", message: response.statusText }));
    throw new ApiError(response.status, detail.error ?? "Error", detail.message ?? "Request failed");
  }

  return (await response.json()) as T;
}

/// Downloads a file the API generates — the prefilled import spreadsheet.
export async function download(path: string, fallbackName: string) {
  const response = await call(path, {});
  if (!response.ok) {
    // The server says why when it can ("Nothing is planned between ... yet").
    const detail = await response.json().catch(() => null);
    throw new ApiError(response.status, detail?.error ?? "Error", detail?.message ?? "Could not download that file");
  }

  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const named = /filename="([^"]+)"/.exec(disposition)?.[1];

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = named ?? fallbackName;
  link.click();
  URL.revokeObjectURL(url);
}
