import { Body, Controller, Get, Header, HttpCode, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminAuthService } from '../service/admin-auth.service';
import { AdminGuard, SkipSessionRenewal } from '../middleware/admin.guard';
import type { AdminRequest } from '../middleware/admin.guard';
import { AdminSessions, sessionLifetime } from '../service/admin-sessions';
import { ApiError } from '../util/api-error';
import { readCredentials, readToken, requireWriteHeader, sessionCookie, sessionCookieOptions } from '../util/auth-request';

@Controller('api')
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService, private readonly sessions: AdminSessions) {}

  /** 读取首次初始化状态。 */
  @Get('setup/status')
  @Header('Cache-Control', 'no-store')
  async status() {
    return { code: 200, message: '成功', data: { initialized: await this.auth.initialized() } };
  }

  /** 保存唯一管理员，不在初始化响应中返回凭据。 */
  @Post('setup/admin')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async setup(@Req() request: Request, @Body() body: unknown) {
    await this.auth.setup(readCredentials(request, body));
    return { code: 200, message: '成功' };
  }

  /** 校验账号密码并颁发 HttpOnly Cookie。 */
  @Post('auth/login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const source = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const { username, token } = await this.auth.login(readCredentials(request, body), source, readToken(request));
    response.cookie(sessionCookie, token, { ...sessionCookieOptions(request), maxAge: sessionLifetime });
    return { code: 200, message: '成功', data: { username } };
  }

  /** 修改密码后撤销旧会话并清除当前浏览器 Cookie。 */
  @Put('auth/password')
  @UseGuards(AdminGuard)
  @SkipSessionRenewal(true)
  @Header('Cache-Control', 'no-store')
  async changePassword(
    @Req() request: Request,
    @Body() body: { currentPassword?: unknown; newPassword?: unknown } | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const current = body?.currentPassword;
    const next = body?.newPassword;
    if (!request.is('application/json') || typeof current !== 'string' || !current || current.length > 128
      || typeof next !== 'string' || next.length < 8 || next.length > 128) {
      throw new ApiError(1400, '请输入当前密码和 8–128 位的新密码');
    }
    const source = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    await this.auth.changePassword(current, next, source);
    response.clearCookie(sessionCookie, sessionCookieOptions(request));
    return { code: 200, message: '成功' };
  }

  /** 返回当前会话的管理员身份。 */
  @Get('auth/me')
  @UseGuards(AdminGuard)
  @Header('Cache-Control', 'no-store')
  me(@Req() request: AdminRequest) {
    return { code: 200, message: '成功', data: request.admin };
  }

  /** 作废会话并在浏览器中清除 Cookie。 */
  @Post('auth/logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    requireWriteHeader(request);
    this.sessions.revoke(readToken(request));
    response.clearCookie(sessionCookie, sessionCookieOptions(request));
    return { code: 200, message: '成功' };
  }
}
