export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code = 'bad_request',
    public details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function badRequest(message: string, details?: unknown): HttpError {
  return new HttpError(400, message, 'bad_request', details);
}

export function notFound(message = '记录不存在'): HttpError {
  return new HttpError(404, message, 'not_found');
}

export function conflict(message = '数据已在其他设备更新', details?: unknown): HttpError {
  return new HttpError(409, message, 'conflict', details);
}

export function unauthorized(message = '请先登录'): HttpError {
  return new HttpError(401, message, 'unauthorized');
}

export function forbidden(message = '没有权限'): HttpError {
  return new HttpError(403, message, 'forbidden');
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1';
}

export function round(n: number, digits = 2): number {
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}
