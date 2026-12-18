import type { CookieOptions, Request } from 'express';
import type { AdminCredentials } from '../model/admin-auth.model';
import { ApiError } from './api-error';

export const sessionCookie = 'z_webhook_session';

/** 登录和退出共用 Cookie 属性，保证清除时使用同一路径。 */
export function sessionCookieOptions(request: Request): CookieOptions {
  const secure = process.env.AUTH_COOKIE_SECURE;
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: secure === 'true' || (secure !== 'false' && (request.secure || process.env.NODE_ENV === 'production')),
    path: '/api',
  };
}

/** 从请求 Cookie 提取符合格式的会话令牌。 */
export function readToken(request: Request): string | undefined {
  const prefix = sessionCookie + '=';
  for (const entry of request.headers.cookie?.split(';') ?? []) {
    const cookie = entry.trim();
    if (cookie.startsWith(prefix)) {
      const token = cookie.slice(prefix.length);
      return /^[\w-]{43}$/.test(token) ? token : undefined;
    }
  }
}

/** 校验管理接口写请求的同源请求标识。 */
export function requireWriteHeader(request: Request): void {
  if (request.get('X-Webhook-Request') !== '1') throw new ApiError(1403, '缺少有效的请求标识');
}

/** 校验账号密码请求格式，保留密码的原始内容。 */
export function readCredentials(request: Request, body: unknown): AdminCredentials {
  requireWriteHeader(request);
  if (!request.is('application/json') || !body || typeof body !== 'object') {
    throw new ApiError(1400, '请使用 JSON 提交账号和密码');
  }
  const username = 'username' in body && typeof body.username === 'string' ? body.username.trim() : '';
  const password = 'password' in body ? body.password : undefined;
  if (!username || username.length > 64 || typeof password !== 'string' || !password || password.length > 128) {
    throw new ApiError(1400, '请输入有效的账号和密码');
  }
  return { username, password };
}
