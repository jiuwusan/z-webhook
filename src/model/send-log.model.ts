import type { ChannelRow } from './channel.model';

export type DeliveryChannel = Pick<ChannelRow, 'id' | 'name' | 'type' | 'webhook_url' | 'secret' | 'enabled'>;
export type DeliveryProject = { id: number; code: string; name: string };
export type RetrySource = { id: number; requestId: string };

export type LogFilter = {
  projectId?: number;
  channelId?: number;
  result?: 'success' | 'failure';
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
};
