export type Paged<T> = { items: T[]; page: number; pageSize: number; total: number; totalPages: number };
type Params = Record<string, unknown>;
type Opts = { method?: string; body?: unknown; headers?: Record<string, string>; params?: Params };

export const token = {
  get: () => localStorage.getItem('token'),
  set: (v: string | null) => (v ? localStorage.setItem('token', v) : localStorage.removeItem('token')),
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const auth = (): Record<string, string> => (token.get() ? { Authorization: `Bearer ${token.get()}` } : {});

export const qs = (params?: Params) =>
  new URLSearchParams(
    Object.entries(params ?? {})
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

const withQuery = (url: string, params?: Params) => {
  const q = qs(params);
  return q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url;
};

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) token.set(null);
  if (!res.ok) throw new ApiError(res.status, data.error?.code ?? 'ERROR', data.error?.message ?? res.statusText, data.error?.details);
  return data;
}

export function api<T>(url: string, o: Opts = {}): Promise<T> {
  return send<T>(withQuery(url, o.params), {
    method: o.method ?? 'GET',
    headers: { ...(o.body !== undefined && { 'Content-Type': 'application/json' }), ...auth(), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
}

export const get = <T>(url: string, params?: Params) => api<T>(url, { params });

export const upload = <T = unknown>(url: string, field: string, file: File) => {
  const body = new FormData();
  body.append(field, file);
  return send<T>(url, { method: 'POST', headers: auth(), body });
};

export async function download(url: string, filename: string) {
  const res = await fetch(url, { credentials: 'include', headers: auth() });
  if (res.status === 401) token.set(null);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error?.code ?? 'ERROR', data.error?.message ?? res.statusText);
  }
  const href = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement('a'), { href, download: filename }).click();
  URL.revokeObjectURL(href);
}
