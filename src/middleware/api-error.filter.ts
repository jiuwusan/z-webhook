import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from '../util/api-error';

/** 为管理接口统一输出业务错误，避免返回框架诊断和原始请求体。 */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const result = this.errorBody(error);
    response.status(200).setHeader('Cache-Control', 'no-store').json(result);
  }

  private errorBody(error: unknown): { code: number; message: string } {
    if (error instanceof ApiError) return { code: error.code, message: error.message };
    const status = error instanceof HttpException ? error.getStatus() : undefined;
    if (status === 400) return { code: 1400, message: '请求格式无效' };
    if (status === 404) return { code: 1404, message: '接口不存在' };
    if (status === 413) return { code: 1400, message: '请求内容过大' };
    this.logger.error('处理请求失败', error instanceof Error ? error.name : undefined);
    return { code: 1500, message: '服务暂时不可用' };
  }
}
