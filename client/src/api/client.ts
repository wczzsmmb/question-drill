import { invalidateCache } from './cache';

/** 会话失效（401）时广播：AuthContext 收到后退回登录页 */
const UNAUTHORIZED = 'kaoyan:unauthorized';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
    public details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(0, '网络连接失败，请检查网络或服务是否在运行', 'network');
  }
  const contentType = response.headers.get('content-type') ?? '';
  const payload: unknown = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const error = payload as { error?: { code?: string; message?: string; details?: unknown } };
    // 登录接口自己的 401 由登录页显示，不能广播（否则会自己踢自己）
    if (response.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/me')) {
      invalidateCache();
      window.dispatchEvent(new Event(UNAUTHORIZED));
    }
    throw new ApiError(
      response.status,
      error.error?.message ?? `请求失败（${response.status}）`,
      error.error?.code ?? 'error',
      error.error?.details,
    );
  }
  // 写操作后所有缓存失效，避免展示旧数据
  if (init.method && init.method !== 'GET') invalidateCache();
  return payload as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  async upload(file: File): Promise<{ url: string; fileName: string }> {
    const form = new FormData();
    form.append('file', file);
    const response = await fetch('/api/uploads/image', { method: 'POST', body: form });
    const payload = (await response.json()) as { url?: string; fileName?: string; error?: { message?: string } };
    if (!response.ok) throw new ApiError(response.status, payload.error?.message ?? '上传失败');
    return { url: payload.url ?? '', fileName: payload.fileName ?? '' };
  },
};

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}
