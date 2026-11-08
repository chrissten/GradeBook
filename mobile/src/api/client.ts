import * as SecureStore from 'expo-secure-store';
import type { ClassSummary, DayView, Remark, Session, StudentRow, User } from './types';

/// Where the school's GradeBook lives. Prefilled on the sign-in screen, and still
/// editable there for a test server.
export const DEFAULT_SERVER_URL = 'https://gradebook.diaclassical.org';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

// --- What the phone remembers -------------------------------------------------

export async function getServerUrl(): Promise<string> {
  return (await SecureStore.getItemAsync('server_url')) ?? DEFAULT_SERVER_URL;
}

async function saveSession(session: Session): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync('access_token', session.accessToken),
    SecureStore.setItemAsync('refresh_token', session.refreshToken),
    SecureStore.setItemAsync('user', JSON.stringify(session.user)),
  ]);
}

export async function getUser(): Promise<User | null> {
  const raw = await SecureStore.getItemAsync('user');
  return raw ? (JSON.parse(raw) as User) : null;
}

export async function hasSession(): Promise<boolean> {
  return (await SecureStore.getItemAsync('refresh_token')) !== null;
}

export async function clearSession(): Promise<void> {
  await Promise.all(
    ['access_token', 'refresh_token', 'user'].map((key) => SecureStore.deleteItemAsync(key)),
  );
}

// --- Session expiry -----------------------------------------------------------

let sessionEndedHandler: (() => void) | null = null;

/// The root layout registers this so that a session that can't be renewed sends the
/// teacher back to sign-in, instead of leaving every screen showing an error.
export function setSessionEndedHandler(handler: (() => void) | null): void {
  sessionEndedHandler = handler;
}

// Several requests often fail together when the access token (15 minutes) lapses;
// they share one refresh. A refresh token works once, so two refreshes would race.
let renewing: Promise<boolean> | null = null;

function renewSession(): Promise<boolean> {
  if (!renewing) {
    renewing = (async () => {
      const [serverUrl, refreshToken] = await Promise.all([
        getServerUrl(),
        SecureStore.getItemAsync('refresh_token'),
      ]);
      if (!refreshToken) return false;
      try {
        const response = await fetch(`${serverUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken, deviceLabel: 'GradeBook phone app' }),
        });
        if (response.ok) {
          await saveSession((await response.json()) as Session);
          return true;
        }
        if (response.status === 401) {
          await clearSession();
          sessionEndedHandler?.();
        }
        return false;
      } catch {
        // Offline is not the same as signed out: keep the session and let the caller report it.
        return false;
      }
    })().finally(() => {
      renewing = null;
    });
  }
  return renewing;
}

// --- Requests -------------------------------------------------------------------

async function messageFrom(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { message?: string };
    if (parsed.message) return parsed.message;
  } catch {
    // not JSON
  }
  return text || response.statusText || `Request failed (${response.status})`;
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}, retried = false): Promise<T> {
  const [serverUrl, token] = await Promise.all([getServerUrl(), SecureStore.getItemAsync('access_token')]);

  let response: Response;
  try {
    response = await fetch(`${serverUrl}/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your signal and try again.');
  }

  if (response.status === 401 && !retried && (await renewSession())) {
    return request<T>(path, init, true);
  }
  if (!response.ok) throw new ApiError(response.status, await messageFrom(response));
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// --- Signing in -----------------------------------------------------------------

export async function signIn(serverUrl: string, username: string, password: string): Promise<User> {
  const base = serverUrl.trim().replace(/\/+$/, '');
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: username.trim(), password, deviceLabel: 'GradeBook phone app' }),
    });
  } catch {
    throw new ApiError(0, `Can't reach ${base}. Check the address and your signal.`);
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      response.status === 401 ? 'That login ID or password is not right.' : await messageFrom(response),
    );
  }
  const session = (await response.json()) as Session;
  await SecureStore.setItemAsync('server_url', base);
  await saveSession(session);
  return session.user;
}

export async function signOut(): Promise<void> {
  const [serverUrl, refreshToken, accessToken] = await Promise.all([
    getServerUrl(),
    SecureStore.getItemAsync('refresh_token'),
    SecureStore.getItemAsync('access_token'),
  ]);
  if (refreshToken && accessToken) {
    // Best effort: the phone forgets the session either way. (If the access token has
    // already lapsed this is refused and the refresh token simply expires on its own.)
    await fetch(`${serverUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
  await clearSession();
}

// --- Participation ----------------------------------------------------------------

export const listClasses = () => request<{ classes: ClassSummary[] }>('/participation/classes');

export const loadDay = (classId: string, date: string) =>
  request<DayView>(`/participation/classes/${classId}?date=${date}`);

export interface MarkChange {
  points?: number | null;
  absent?: boolean;
  comment?: string | null;
}

export const saveMark = (classId: string, date: string, studentId: string, change: MarkChange) =>
  request<StudentRow>(`/participation/classes/${classId}/marks`, {
    method: 'PUT',
    body: { date, studentId, ...change },
  });

export const fillUnmarked = (classId: string, date: string, points: number) =>
  request<{ filled: number }>(`/participation/classes/${classId}/marks/fill`, {
    method: 'POST',
    body: { date, points },
  });

// --- The teacher's remarks -----------------------------------------------------------

export const listRemarks = () => request<{ comments: Remark[] }>('/participation/comments');

export const addRemark = (text: string) =>
  request<Remark>('/participation/comments', { method: 'POST', body: { text } });

export const renameRemark = (id: string, text: string) =>
  request<Remark>(`/participation/comments/${id}`, { method: 'PATCH', body: { text } });

export const deleteRemark = (id: string) =>
  request<void>(`/participation/comments/${id}`, { method: 'DELETE' });
