import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../middleware/admin.guard';
import { ProjectService } from '../service/project.service';
import { ApiError } from '../util/api-error';
import { readProjectInput } from '../util/project-request';

/** 校验管理路由中的项目 ID。 */
function projectId(raw: string): number {
  const id = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id < 1) throw new ApiError(1400, '项目 ID 无效');
  return id;
}

@Controller('api/apps')
@UseGuards(AdminGuard)
export class ProjectController {
  constructor(private readonly projects: ProjectService) {}

  /** 管理员查看项目与渠道绑定。 */
  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return { code: 200, message: '成功', data: this.projects.list() };
  }

  /** 创建项目并展示完整 Key。 */
  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  create(@Body() body: unknown) {
    return { code: 200, message: '成功', data: this.projects.create(readProjectInput(body)) };
  }

  /** 更新启用状态或投递配置。 */
  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return { code: 200, message: '成功', data: this.projects.update(projectId(id), readProjectInput(body)) };
  }

  /** 仅在管理员显式请求时返回单个项目的完整 Key。 */
  @Post(':id/reveal-key')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reveal(@Param('id') id: string) {
    return { code: 200, message: '成功', data: this.projects.revealKey(projectId(id)) };
  }

  /** 重置项目 Key，保留渠道与投递配置。 */
  @Post(':id/reset-key')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reset(@Param('id') id: string) {
    return { code: 200, message: '成功', data: this.projects.resetKey(projectId(id)) };
  }

  /** 删除项目并立即撤销对应 Key。 */
  @Delete(':id')
  remove(@Param('id') id: string) {
    this.projects.remove(projectId(id));
    return { code: 200, message: '成功' };
  }
}
