import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AdminSessions } from '../service/admin-sessions';
import { ApiError } from '../util/api-error';
import { readToken, requireWriteHeader } from '../util/auth-request';

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessions) {}

  /** 管理接口要求管理员会话，写请求还须提供既有的请求标识。 */
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (!this.sessions.user(readToken(request))) throw new ApiError(1401, '请先登录');
    if (request.method !== 'GET' && request.method !== 'HEAD') requireWriteHeader(request);
    return true;
  }
}
