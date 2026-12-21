import { Injectable } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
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

async function makeAdmin(username: string, password: string): Promise<StoredAdmin> {
  if (password.length < 8 || password.length > 128 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
    throw new ApiError(1400, '密码须为 8–128 位，且包含字母和数字');
  }
  const salt = randomBytes(16);
  const hash = await deriveKey(password, salt);
  return { username, passwordSalt: salt.toString('hex'), passwordHash: hash.toString('hex') };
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
    const admin = await makeAdmin(username, password);
    const created: Array<{ name: string }> = await this.database.query(
      'INSERT INTO system_configs (name, value) VALUES (?, ?) ON CONFLICT(name) DO NOTHING RETURNING name',
      [adminConfig, JSON.stringify(admin)],
    );
    if (!created.length) throw new ApiError(1409, '管理员已初始化');
  }

  /** 校验同一版本的管理员凭据后签发会话。 */
  async login({ username, password }: AdminCredentials, source: string, previousToken: string | undefined) {
    const admin = await this.verify(password, source, username);
    const db = sqliteConnection(this.database);
    return db.transaction(() => {
      const current = db.prepare("SELECT name FROM system_configs WHERE name = ? AND json_extract(value, '$.passwordHash') = ?")
        .get(adminConfig, admin.passwordHash);
      if (!current) throw new ApiError(2401, '账号或密码错误');
      return { username: admin.username, token: this.sessions.create(admin.username, previousToken) };
    }).immediate();
  }

  /** 确认当前密码，再原子更新凭据并撤销会话。 */
  async changePassword(current: string, next: string, source: string): Promise<void> {
    if (current === next) throw new ApiError(1400, '新密码须与当前密码不同');
    const admin = await this.verify(current, source);
    const replacement = await makeAdmin(admin.username, next);
    const db = sqliteConnection(this.database);
    db.transaction(() => {
      const changed = db.prepare(`
        UPDATE system_configs SET value = ?, updated_at = CURRENT_TIMESTAMP
        WHERE name = ? AND json_extract(value, '$.passwordHash') = ?
      `).run(JSON.stringify(replacement), adminConfig, admin.passwordHash);
      if (!changed.changes) throw new ApiError(1409, '管理员密码已变更，请重新登录');
      this.sessions.revokeAll();
    }).immediate();
  }

  private async verify(password: string, source: string, username?: string): Promise<StoredAdmin> {
    const finish = this.sessions.beginLogin(source);
    let success: boolean | undefined;
    try {
      const admin = await this.readAdmin();
      if (!admin) {
        success = false;
      } else {
        const hash = await deriveKey(password, Buffer.from(admin.passwordSalt, 'hex'));
        success = timingSafeEqual(hash, Buffer.from(admin.passwordHash, 'hex')) && (username === undefined || username === admin.username);
      }
      if (!admin || !success) throw new ApiError(2401, username === undefined ? '当前密码错误' : '账号或密码错误');
      return admin;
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
