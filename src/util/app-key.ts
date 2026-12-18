import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from './api-error';

/** 生成随机 Key，调用方只在签发时收到原值。 */
export function issueAppKey() {
  const apiKey = 'zwh_' + randomBytes(32).toString('base64url');
  return { apiKey, keyHash: hashAppKey(apiKey), keyPrefix: apiKey.slice(0, 8) };
}

function hashAppKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex');
}

/** 校验 Bearer 凭据格式，向下游仅传递哈希。 */
export function bearerKeyHash(authorization: string | undefined): string {
  const apiKey = authorization?.match(/^Bearer (zwh_[A-Za-z0-9_-]{43})$/i)?.[1];
  if (!apiKey) throw new ApiError(1401, 'API Key 无效或项目已停用');
  return hashAppKey(apiKey);
}
