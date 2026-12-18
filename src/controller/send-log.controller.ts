import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../middleware/admin.guard';
import { SendLogService } from '../service/send-log.service';
import { ApiError } from '../util/api-error';
import { positiveInteger, readLogFilter } from '../util/log-request';

@Controller('api')
@UseGuards(AdminGuard)
export class SendLogController {
  constructor(private readonly logs: SendLogService) {}

  /** 管理员概览统计。 */
  @Get('overview')
  @Header('Cache-Control', 'no-store')
  overview() {
    return { code: 200, message: '成功', data: this.logs.overview() };
  }

  /** 获取分页后的发送记录。 */
  @Get('logs')
  @Header('Cache-Control', 'no-store')
  list(@Query() query: Record<string, unknown>) {
    return { code: 200, message: '成功', data: this.logs.list(readLogFilter(query)) };
  }

  /** 获取记录详情。 */
  @Get('logs/:id')
  @Header('Cache-Control', 'no-store')
  detail(@Param('id') id: string) {
    return { code: 200, message: '成功', data: this.logs.detail(positiveInteger(id, '记录 ID')) };
  }

  /** 手动重发失败投递。 */
  @Post('logs/:id/resend')
  @HttpCode(200)
  async resend(@Param('id') id: string, @Body() body?: { requestId?: unknown }) {
    if (body?.requestId !== undefined && typeof body.requestId !== 'string') throw new ApiError(1400, '请求 ID 格式无效');
    return { code: 200, message: '成功', data: await this.logs.resend(positiveInteger(id, '记录 ID'), body?.requestId) };
  }
}
