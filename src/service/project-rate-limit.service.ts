import { Injectable } from '@nestjs/common';
import { ApiError } from '../util/api-error';
import { SettingsService } from './settings.service';

@Injectable()
export class ProjectRateLimit {
  private readonly windows = new Map<number, { startedAt: number; count: number }>();
  private cleanupAt = 0;

  constructor(private readonly settings: SettingsService) {}

  /** 每个项目共用一分钟的通知额度，Key 重置后仍使用同一额度。 */
  allow(projectId: number): void {
    const { requestsPerMinute } = this.settings.read();
    const now = Date.now();
    if (now >= this.cleanupAt) {
      for (const [id, window] of this.windows) {
        if (now - window.startedAt >= 60_000) this.windows.delete(id);
      }
      this.cleanupAt = now + 60_000;
    }
    const current = this.windows.get(projectId);
    if (current && now - current.startedAt < 60_000) {
      if (current.count >= requestsPerMinute) throw new ApiError(1429, `该项目每分钟最多发送 ${requestsPerMinute} 次通知`);
      current.count++;
    } else {
      this.windows.set(projectId, { startedAt: now, count: 1 });
    }
  }

  /** 项目删除后清除对应额度。 */
  remove(id: number): void {
    this.windows.delete(id);
  }
}
