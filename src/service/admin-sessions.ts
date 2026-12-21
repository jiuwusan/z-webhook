import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import { ApiError } from '../util/api-error';

export const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
export const sessionRenewalWindow = 7 * 24 * 60 * 60 * 1000;
const replacedLifetime = 30_000;
const lockoutTime = 10 * 60 * 1000;
const maxFailures = 5;

type Session = { username: string; expires_at: number; replaced: number };
type LoginAttempts = { failures: number; pending: number; expiresAt: number };

@Injectable()
export class AdminSessions {
  private readonly loginAttempts = new Map<string, LoginAttempts>();
  private nextCleanup = 0;

  /** 复用应用的 SQLite 连接，重启后继续读取原有会话。 */
  constructor(private readonly database: DataSource) {}

  /** 在登录事务内更换当前浏览器的会话标识并清理过期记录。 */
  create(username: string, previousToken?: string): string {
    const db = sqliteConnection(this.database);
    const now = Date.now();
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(now);
    if (previousToken) db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(this.digest(previousToken));
    this.insert(token, username, now);
    return token;
  }

  /** 校验有效会话，在续期窗口内以单个写事务替换令牌。 */
  authenticate(token: string | undefined, allowRenewal: boolean): { user: { username: string }; replacement?: string } | undefined {
    if (!token) return;
    const db = sqliteConnection(this.database);
    const hash = this.digest(token);
    const requestTime = Date.now();
    const session = this.readActive(hash, requestTime);
    if (!session) return;
    if (!allowRenewal || session.expires_at - requestTime > sessionRenewalWindow) {
      return { user: { username: session.username } };
    }

    return db.transaction(() => {
      const now = Date.now();
      // 获得写锁后重新读取，确保并发请求只能签发一个新令牌。
      const current = this.readActive(hash, now);
      if (!current) return;
      const replacement = randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(now);
      db.prepare('UPDATE admin_sessions SET replaced = 1, expires_at = ? WHERE token_hash = ?')
        .run(now + replacedLifetime, hash);
      this.insert(replacement, current.username, now);
      return { user: { username: current.username }, replacement };
    }).immediate();
  }

  /** 退出后立即作废服务端会话。 */
  revoke(token: string | undefined): void {
    if (!token) return;
    const db = sqliteConnection(this.database);
    const hash = this.digest(token);
    db.transaction(() => {
      this.readActive(hash, Date.now());
      db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(hash);
    }).immediate();
  }

  /** 管理员密码变更后让所有旧会话失效。 */
  revokeAll(): void {
    sqliteConnection(this.database).prepare('DELETE FROM admin_sessions').run();
  }

  /** 只持久化令牌摘要，数据库中的值不能作为会话 Cookie 使用。 */
  private digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** 读取尚未到期的记录；已换发的旧令牌只能触发客户端重试。 */
  private readActive(hash: string, now: number): Session | undefined {
    const session = sqliteConnection(this.database).prepare(
      'SELECT username, expires_at, replaced FROM admin_sessions WHERE token_hash = ? AND expires_at > ?',
    ).get(hash, now) as Session | undefined;
    if (session?.replaced) throw new ApiError(1410, '会话已换发，请重试');
    return session;
  }

  /** 写入带有完整有效期的新会话。 */
  private insert(token: string, username: string, now: number): void {
    sqliteConnection(this.database).prepare('INSERT INTO admin_sessions (token_hash, username, expires_at) VALUES (?, ?, ?)')
      .run(this.digest(token), username, now + sessionLifetime);
  }

  /** 为本次校验预留次数，限制同一来源的并发密码尝试。 */
  beginLogin(source: string): (success?: boolean) => void {
    const now = Date.now();
    this.cleanup(now);
    const current = this.loginAttempts.get(source);
    const state = current && (current.pending > 0 || current.expiresAt > now)
      ? current
      : { failures: 0, pending: 0, expiresAt: now + lockoutTime };
    if (state.failures + state.pending >= maxFailures) {
      throw new ApiError(1429, '登录尝试过多，请稍后重试');
    }

    this.loginAttempts.set(source, state);
    state.pending++;
    return (success?: boolean) => {
      state.pending--;
      if (success === true) {
        state.failures = 0;
      } else if (success === false) {
        state.failures++;
        state.expiresAt = Date.now() + lockoutTime;
      }
      if (!state.pending && !state.failures) this.loginAttempts.delete(source);
    };
  }

  private cleanup(now: number): void {
    if (now < this.nextCleanup) return;
    this.nextCleanup = now + 60_000;
    for (const [source, attempts] of this.loginAttempts) {
      if (!attempts.pending && attempts.expiresAt <= now) this.loginAttempts.delete(source);
    }
  }
}
