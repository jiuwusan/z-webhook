import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ApiError } from '../util/api-error';

export const sessionLifetime = 8 * 60 * 60 * 1000;
const lockoutTime = 10 * 60 * 1000;
const maxFailures = 5;

type Session = { username: string; expiresAt: number };
type LoginAttempts = { failures: number; pending: number; expiresAt: number };

@Injectable()
export class AdminSessions {
  private readonly sessions = new Map<string, Session>();
  private readonly loginAttempts = new Map<string, LoginAttempts>();
  private nextCleanup = 0;

  /** 在登录成功时更换当前浏览器的会话标识。 */
  create(username: string, previousToken: string | undefined): string {
    const now = Date.now();
    this.cleanup(now);
    this.revoke(previousToken);
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(token, { username, expiresAt: now + sessionLifetime });
    return token;
  }

  /** 查询有效会话并返回公开的管理员身份。 */
  user(token: string | undefined): { username: string } | undefined {
    if (!token) return;
    const session = this.sessions.get(token);
    if (session && session.expiresAt > Date.now()) return { username: session.username };
    this.sessions.delete(token);
  }

  /** 退出后立即作废服务端会话。 */
  revoke(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }

  /** 管理员密码变更后让所有旧会话失效。 */
  revokeAll(): void {
    this.sessions.clear();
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
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(token);
    }
    for (const [source, attempts] of this.loginAttempts) {
      if (!attempts.pending && attempts.expiresAt <= now) this.loginAttempts.delete(source);
    }
  }
}
