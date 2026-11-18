const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
// The access token lives in memory only (never localStorage). The refresh token is an httpOnly cookie.
let accessToken: string | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;

let refreshing: Promise<boolean> | null = null;
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (r) => { if (!r.ok) return false; accessToken = (await r.json()).data.accessToken; return true; })
    .catch(() => false).finally(() => { refreshing = null; });
  return refreshing;
}
type Opts = { method?: string; body?: unknown; query?: Record<string, unknown>; form?: FormData };
export interface Res<T> { data: T; meta?: { nextCursor?: string | null; unreadCount?: number; [k: string]: unknown } }

export async function request<T = any>(path: string, opts: Opts = {}, retry = true): Promise<Res<T>> {
  const qs = opts.query ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => [k, String(v)])).toString() : '';
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}/api${path}${qs}`, { method: opts.method ?? 'GET', headers, credentials: 'include', body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    if (await refreshSession()) return request<T>(path, opts, false);
    window.dispatchEvent(new Event('session-expired'));
  }
  if (res.status === 204) return { data: undefined as T };
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? res.statusText, json?.error?.details);
  return json;
}
export const get = <T = any>(p: string, query?: Record<string, unknown>) => request<T>(p, { query });
export const post = <T = any>(p: string, body?: unknown) => request<T>(p, { method: 'POST', body: body ?? {} });
export const patch = <T = any>(p: string, body?: unknown) => request<T>(p, { method: 'PATCH', body });
export const put = <T = any>(p: string, body?: unknown) => request<T>(p, { method: 'PUT', body });
export const del = <T = any>(p: string) => request<T>(p, { method: 'DELETE' });
export const upload = <T = any>(p: string, form: FormData) => request<T>(p, { method: 'POST', form });
/** Multipart upload with a progress callback (0–100). Mirrors `request()` error handling and one silent token refresh. */
export function uploadWithProgress<T = any>(path: string, form: FormData, onProgress: (pct: number) => void, retry = true): Promise<Res<T>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}/api${path}`); xhr.withCredentials = true;
    if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK', 'Network error'));
    xhr.onload = async () => {
      if (xhr.status === 401 && retry && (await refreshSession())) return resolve(uploadWithProgress<T>(path, form, onProgress, false));
      let json: any = {}; try { json = JSON.parse(xhr.responseText || '{}'); } catch { /* empty */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(json); else reject(new ApiError(xhr.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? xhr.statusText, json?.error?.details));
    };
    xhr.send(form);
  });
}
export const mediaUrl = (u: string) => `${BASE}${u}`;
