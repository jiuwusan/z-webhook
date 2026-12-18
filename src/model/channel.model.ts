export type ChannelType = 'feishu' | 'dingtalk';

/** 通知渠道在 SQLite 中的完整配置，仅供服务端使用。 */
export type ChannelRow = {
  id: number;
  name: string;
  type: ChannelType;
  webhook_url: string;
  secret: string | null;
  enabled: number;
  remark: string | null;
  created_at: string;
  updated_at: string;
};

/** 已通过表单校验的渠道配置。编辑时省略 URL 和密钥可保留原值。 */
export type ChannelInput = {
  name: string;
  type: ChannelType;
  webhookUrl?: string;
  secret?: string;
  clearSecret: boolean;
  enabled: boolean;
  remark: string | null;
};

export type NotificationMessage = {
  title?: string;
  content: string;
  format?: 'text' | 'markdown';
};

export type DeliveryResult = { ok: true } | { ok: false; reason: string };
