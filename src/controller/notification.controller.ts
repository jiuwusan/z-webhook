import { Body, Controller, Get, Header, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { NotificationService } from '../service/notification.service';
import { bearerKeyHash } from '../util/app-key';
import { ApiError } from '../util/api-error';
import { readNotification } from '../util/project-request';

@Controller('api/v1')
export class NotificationController {
  constructor(private readonly notifications: NotificationService) {}

  /** 通过 Bearer Key 查看绑定的渠道和投递模式。 */
  @Get('channels')
  @Header('Cache-Control', 'no-store')
  channels(@Req() request: Request) {
    return { code: 200, message: '成功', data: this.notifications.channels(bearerKeyHash(request.get('authorization'))) };
  }

  /** 接收消息内容，所有投递目标由 Key 的绑定决定。 */
  @Post('notify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async notify(@Req() request: Request, @Body() body: unknown) {
    const keyHash = bearerKeyHash(request.get('authorization'));
    if (!request.is('application/json')) throw new ApiError(1400, '通知请求须使用 JSON');
    const message = readNotification(body, Object.keys(request.query).length > 0);
    return { code: 200, message: '成功', data: await this.notifications.notify(keyHash, message) };
  }
}
