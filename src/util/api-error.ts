/** 服务层可直接抛出的业务错误，由 HTTP 过滤器统一转换为响应。 */
export class ApiError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}
