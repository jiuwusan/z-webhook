import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../middleware/admin.guard';
import { SettingsService } from '../service/settings.service';

@Controller('api/settings')
@UseGuards(AdminGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** 读取保留天数和每项目限流阈值。 */
  @Get()
  @Header('Cache-Control', 'no-store')
  read() {
    return { code: 200, message: '成功', data: this.settings.read() };
  }

  /** 更新消息通知的系统设置。 */
  @Put()
  update(@Body() body: unknown) {
    return { code: 200, message: '成功', data: this.settings.update(body) };
  }
}
