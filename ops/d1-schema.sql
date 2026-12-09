-- Cloudflare D1 免费无服务器同步数据库表结构 (可选公网边缘部署使用)
CREATE TABLE IF NOT EXISTS sync_workspaces (
  sync_key TEXT PRIMARY KEY,
  snapshot_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
