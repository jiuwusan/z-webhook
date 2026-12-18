/** 首次初始化与登录共用的账号密码输入。 */
export type AdminCredentials = { username: string; password: string };

/** SQLite 中保存的管理员账号、密码盐及密码哈希。 */
export type StoredAdmin = { username: string; passwordSalt: string; passwordHash: string };
