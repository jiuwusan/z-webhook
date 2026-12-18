import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../middleware/admin.guard';
import { ChannelService } from '../service/channel.service';
import { ApiError } from '../util/api-error';
import { readChannelInput } from '../util/channel-request';

/** 将路由中的渠道标识转换为可安全查询的整数。 */
function channelId(raw: string): number {
  const id = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id < 1) throw new ApiError(1400, '渠道 ID 无效');
  return id;
}

@Controller('api/channels')
@UseGuards(AdminGuard)
export class ChannelController {
  constructor(private readonly channels: ChannelService) {}

  /** 查看脱敏后的渠道。 */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list() {
    return { code: 200, message: '成功', data: await this.channels.list() };
  }

  /** 创建通知渠道。 */
  @Post()
  @HttpCode(200)
  async create(@Body() body: unknown) {
    return { code: 200, message: '成功', data: await this.channels.create(readChannelInput(body)) };
  }

  /** 编辑渠道配置或启用状态。 */
  @Put(':id')
  async update(@Param('id') id: string, @Body() body: unknown) {
    return { code: 200, message: '成功', data: await this.channels.update(channelId(id), readChannelInput(body)) };
  }

  /** 删除渠道，存在引用时要求确认。 */
  @Delete(':id')
  async remove(@Param('id') id: string, @Query('confirm') confirm: unknown) {
    if (confirm !== undefined && confirm !== 'true') throw new ApiError(1400, '删除确认参数无效');
    await this.channels.remove(channelId(id), confirm === 'true');
    return { code: 200, message: '成功' };
  }

  /** 发送测试内容，可填写机器人需要匹配的关键词。 */
  @Post(':id/test')
  @HttpCode(200)
  async test(@Param('id') id: string, @Body() body: unknown) {
    const content = body && typeof body === 'object' && 'content' in body ? body.content : undefined;
    if (content !== undefined && (typeof content !== 'string' || !content.trim() || content.length > 4000)) {
      throw new ApiError(1400, '测试消息须为 1–4000 字');
    }
    const result = await this.channels.test(channelId(id), content?.trim() ?? '这是一条渠道配置测试消息。');
    return { code: 200, message: '成功', data: result };
  }
}
