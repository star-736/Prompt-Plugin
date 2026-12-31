# Cue 自建同步服务（Cloudflare Worker + KV）

可选的个人跨设备同步后端（默认同步普通库，兼容可选的私密库端到端加密密文存储），免代理、低延迟，内置 ETag 乐观锁、上一版本快照（`library:prev`）与 30 天按日快照（`library:daily:YYYY-MM-DD`）。

完整同步格式与合并规则见 [跨设备同步技术规格](../docs/specs/SPEC_GITHUB_SYNC.md)。

## 快速部署

1. 在本目录创建 KV 命名空间：

   ```sh
   npx wrangler kv namespace create SYNC_KV
   ```

2. 复制 `wrangler.example.jsonc` 为 `wrangler.jsonc`，将上一步得到的 `id` 填入 `kv_namespaces[0].id`（`wrangler.jsonc` 已加入 `.gitignore`，不会提交个人配置）。
3. 设置同步密钥 `SYNC_SECRET`（建议生成 32 位以上随机字符串并妥善保存）：

   ```sh
   npx wrangler secret put SYNC_SECRET
   ```

4. 部署 Worker：

   ```sh
   npx wrangler deploy
   ```

## 在 Cue 中连接

打开 Cue「设置 → 资料库云同步」：

- **同步地址或私有仓库**：填写部署后的 Worker URL（例如 `https://cue-sync.<你的子域>.workers.dev`）
- **同步口令 / Token**：粘贴你设置的 `SYNC_SECRET`
- 勾选「启用同步」与「自动同步」（如需同步私密 AIGC 可额外勾选「加密同步私密库」）→ 点击「保存设置」并授予该域名访问权限即可。

## 接口一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /health` | 健康检查（无需鉴权） |
| `GET /sync` | 读取当前同步文档与 `etag`（需 `Authorization: Bearer <SYNC_SECRET>`） |
| `PUT /sync` | 携带 `{ document, expectedEtag }` 写入更新，ETag 不一致返回 `409 Conflict` |
