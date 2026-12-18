import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly database: DataSource) {}

  /** 检查进程能否执行 SQLite 查询。 */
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
