import { Controller, Get, Header, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Controller('api/health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly database: DataSource) {}

  /** 返回服务及 SQLite 的可用状态，供部署探针使用。 */
  @Get()
  @Header('Cache-Control', 'no-store')
  async check() {
    try {
      await this.database.query('SELECT 1');
      return { code: 200, message: '成功', data: { status: 'ok' } };
    } catch {
      this.logger.error('SQLite 健康检查失败');
      return { code: 1500, message: '数据库不可用', data: { status: 'unavailable' } };
    }
  }
}
