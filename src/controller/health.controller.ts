import { Controller, Get, Header } from '@nestjs/common';
import { HealthService } from '../service/health.service';

@Controller('api/health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** 返回服务及 SQLite 的可用状态，供部署探针使用。 */
  @Get()
  @Header('Cache-Control', 'no-store')
  check() {
    return this.health.check();
  }
}
