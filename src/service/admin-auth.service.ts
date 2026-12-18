import { Injectable } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { AdminCredentials, StoredAdmin } from '../model/admin-auth.model';
import { ApiError } from '../util/api-error';
import { AdminSessions } from './admin-sessions';

const adminConfig = 'auth.admin';
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, scryptOptions, (error, hash) => {
      if (error) reject(error);
      else resolve(hash);
    });
  });
}

@Injectable()
export class AdminAuthService {
  constructor(private readonly database: DataSource, private readonly sessions: AdminSessions) {}

  /** 只对外暴露是否需要首次初始化。 */
  async initialized(): Promise<boolean> {
    const rows: Array<{ name: string }> = await this.database.query(
      'SELECT name FROM system_configs WHERE name = ?', [adminConfig],
    );
    return rows.length > 0;
  }

  /** 原子创建唯一管理员，保证并发初始化时只接受一份凭据。 */
  async setup({ username, password }: AdminCredentials): Promise<void> {
    if (await this.initialized()) throw new ApiError(1409, '管理员已初始化');
    if (password.length < 8 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
      throw new ApiError(1400, '密码须为 8–128 位，且包含字母和数字');
    }

    const salt = randomBytes(16);
    const hash = await deriveKey(password, salt);
    const admin: StoredAdmin = { username, passwordSalt: salt.toString('hex'), passwordHash: hash.toString('hex') };
    const created: Array<{ name: string }> = await this.database.query(
      'INSERT INTO system_configs (name, value) VALUES (?, ?) ON CONFLICT(name) DO NOTHING RETURNING name',
      [adminConfig, JSON.stringify(admin)],
    );
    if (!created.length) throw new ApiError(1409, '管理员已初始化');
  }

  /** 校验凭据并计入来源的登录失败记录。 */
  async authenticate({ username, password }: AdminCredentials, source: string): Promise<string> {
    const finish = this.sessions.beginLogin(source);
    let success: boolean | undefined;
    try {
      const admin = await this.readAdmin();
      if (!admin) {
        success = false;
      } else {
        const hash = await deriveKey(password, Buffer.from(admin.passwordSalt, 'hex'));
        success = timingSafeEqual(hash, Buffer.from(admin.passwordHash, 'hex')) && username === admin.username;
      }
      if (!success) throw new ApiError(2401, '账号或密码错误');
      return username;
    } finally {
      finish(success);
    }
  }

  private async readAdmin(): Promise<StoredAdmin | undefined> {
    const [row]: Array<{ value: string }> = await this.database.query(
      'SELECT value FROM system_configs WHERE name = ?', [adminConfig],
    );
    if (!row) return;

    const admin: unknown = JSON.parse(row.value);
    if (!admin || typeof admin !== 'object'
      || !('username' in admin) || typeof admin.username !== 'string'
      || !('passwordSalt' in admin) || typeof admin.passwordSalt !== 'string' || !/^[a-f0-9]{32}$/.test(admin.passwordSalt)
      || !('passwordHash' in admin) || typeof admin.passwordHash !== 'string' || !/^[a-f0-9]{64}$/.test(admin.passwordHash)) {
      throw new Error('管理员凭据格式无效');
    }
    return admin as StoredAdmin;
  }
}
