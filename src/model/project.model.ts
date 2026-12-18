import type { ChannelType } from './channel.model';

export type DeliveryMode = 'failover' | 'all';

/** 项目配置与按优先级排列的渠道 ID。 */
export type ProjectInput = {
  name: string;
  code?: string;
  enabled: boolean;
  remark: string | null;
  deliveryMode: DeliveryMode;
  channelIds: number[];
};

export type ProjectRoute = {
  id: number;
  name: string;
  type: ChannelType;
  enabled: boolean;
  priority: number;
};
