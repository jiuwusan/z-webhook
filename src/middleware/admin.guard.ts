import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AdminSessions, sessionLifetime } from '../service/admin-sessions';
import { ApiError } from '../util/api-error';
import { readToken, requireWriteHeader, sessionCookie, sessionCookieOptions } from '../util/auth-request';

export type AdminRequest = Request & { admin: { username: string } };

/** 修改凭据等会撤销会话的接口只做校验。 */
export const SkipSessionRenewal = Reflector.createDecorator<boolean>();

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessions, private readonly reflector: Reflector) {}

  /** 管理接口要求管理员会话，写请求还须提供既有的请求标识。 */
  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<AdminRequest>();
    const token = readToken(request);
    const isWrite = request.method !== 'GET' && request.method !== 'HEAD';
    const validRequest = !isWrite || request.get('X-Webhook-Request') === '1';
    const skipRenewal = this.reflector.get(SkipSessionRenewal, context.getHandler());
    const session = this.sessions.authenticate(token, validRequest && !skipRenewal);
    if (!session) throw new ApiError(1401, '请先登录');
    if (isWrite) requireWriteHeader(request);
    if (session.replacement) {
      const response = http.getResponse<Response>();
      response.setHeader('Cache-Control', 'no-store');
      response.cookie(sessionCookie, session.replacement, { ...sessionCookieOptions(request), maxAge: sessionLifetime });
    }
    request.admin = session.user;
    return true;
  }
}
