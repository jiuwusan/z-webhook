import type { Database } from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { ApiError } from './api-error';

const nonceLength = 12;
const tagLength = 16;

function loadStorageKey(db: Database, createIfMissing: boolean): Buffer {
  const path = db.name + '.key';
  try {
    const key = readFileSync(path);
    if (key.length === 32) return key;
  } catch (error) {
    // 创建加密密钥和保存密文共用调用方持有的 SQLite 写锁。
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && createIfMissing
      && !db.prepare('SELECT 1 FROM apps LIMIT 1').get()) {
      const key = randomBytes(32);
      writeFileSync(path, key, { flag: 'wx', mode: 0o600, flush: true });
      return key;
    }
  }
  throw new ApiError(1500, '无法读取 API Key 加密密钥，请检查数据目录或恢复密钥文件');
}

export function encryptAppKey(db: Database, apiKey: string, keyHash: string): Buffer {
  const nonce = randomBytes(nonceLength);
  const cipher = createCipheriv('aes-256-gcm', loadStorageKey(db, true), nonce);
  cipher.setAAD(Buffer.from(keyHash, 'hex'));
  const encrypted = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}

export function decryptAppKey(db: Database, value: Buffer, keyHash: string): string {
  const key = loadStorageKey(db, false);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, nonceLength), { authTagLength: tagLength });
    decipher.setAAD(Buffer.from(keyHash, 'hex'));
    decipher.setAuthTag(value.subarray(nonceLength, nonceLength + tagLength));
    return Buffer.concat([decipher.update(value.subarray(nonceLength + tagLength)), decipher.final()]).toString('utf8');
  } catch {
    throw new ApiError(1500, '无法解密 API Key，请核对数据目录中的密钥文件');
  }
}
