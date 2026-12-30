# Cue 开发指南

Cue 是本地优先的 Chrome / Edge MV3 扩展，管理 `General Prompt`、`Skill`、私密 `AIGC Prompt` 和 `Command`。使用 TypeScript、原生 ES Modules、HTML、CSS，以 `tsc` 编译到 `dist/`，不引入框架、打包器或运行时 CDN。

- 资料入口：先看 [README.md](README.md) 与 [docs/CONTEXT.md](docs/CONTEXT.md)；文档导航见 [docs/README.md](docs/README.md)，当前产品规格见 [docs/specs/SPEC.md](docs/specs/SPEC.md)，同步细节见 [docs/specs/SPEC_GITHUB_SYNC.md](docs/specs/SPEC_GITHUB_SYNC.md)，设计决策见 `docs/adr/`。历史描述与代码不一致时，以当前代码为准并说明差异。
- 自动化守卫：`npm run typecheck`（含严格控制流与未用符号检查）与 `npm run check` 已强制执行模块分层、禁止循环依赖、经典内容脚本（`palette` / `drawer`）、禁止 `@ts-nocheck` / `@ts-ignore`、禁止运行时 CDN、禁止绕过 `database-storage.ts` 写库键及 `vendor/` 依赖一致性；`npm run coverage` 强制 92% 行覆盖率。

## 模块与接口约定

- 共享服务导入时不得自动绑定页面事件或初始化页面；入口负责装配，功能模块通过显式参数与回调协作。
- 拆分围绕完整职责和状态生命周期，避免只搬代码或增加无收益的转发层。
- 变更 `src/core/store.ts` 公共导出前检查全部调用者；调整入口路径时同步检查 `manifest.json`、`src/platform/extension-paths.ts`、HTML 与动态脚本注册。

## 数据与并发约束

- 遵守[增量 schema 演进](docs/adr/0006-additive-schema-evolution-without-version-gating.md)：保持存储键、备份格式与已发布数据兼容；遇到更新版本数据进入只读，绝不用空库覆盖。
- 遵守[跨上下文写锁](docs/adr/0011-serialize-database-writes-across-extension-contexts.md)：共享写入走 `saveDatabase()` / `applyDatabaseChange()`，不在 mutator 内嵌套申请同一写锁。提交基于锁内最新数据检查引用与 revision；`onSaved` 仅同步更新内存，不执行异步写入或抛错。
- 排队超时只取消尚未开始的操作；已开始的持久化必须等待真实结果，不能用 `Promise.race()` 提前释放锁并重复提交。
- JSON 库与 IndexedDB 包无共同事务：遵循[无引用包恢复](docs/adr/0013-recover-unreferenced-skill-packages-under-the-database-lock.md)，提交失败与清理时保护已引用包，不把保存后清理失败误报为保存失败。
- 编辑器正式保存或放弃前，停止待写草稿并等待正在执行的草稿；存储变化不得替换正在输入的表单、丢失焦点或光标；异步返回需重新校验输入/队列/配置/会话，旧响应不覆盖新状态。

## 隐私与权限边界

- **AI 整理**：仅处理已保存、符合规则的普通 Prompt 与 Skill，保留人工修改优先；绝不发送私密资产、草稿、AIGC 或指令。
- **跨设备同步**：Cloudflare Worker 或 GitHub 私有库使用独立 Token 与固定白名单，不复用完整备份；默认仅同步普通库（排除草稿、密钥、Token、统计与目录句柄，保留撤回语义）。私密库仅在用户显式开启 E2EE 时以密文同步，绝不明文上传。见 [ADR 0012](docs/adr/0012-private-github-library-sync.md) 与同步规格。
- **密钥与会话**：密钥不入源码、日志、测试夹具或 issue；不扩大私密解锁与 Provider 会话生命周期为永久明文保存。
- **站点注入、Skill 与投递**：站点注入需用户显式启用授权，取用只插入不自动发送，停用或撤权后清理脚本与页面状态。Skill 脚本仅保存不执行，Markdown 保持消毒与资源限制。Agent 目录由用户授权，收集不自动写入，清理或撤回只处理确认归属本扩展的副本。
- 修改上述行为前阅读对应 ADR，并同步检查 UI、后台与持久化调用链。

## UI 与视觉约定

- **黑白极简（Zinc + Geist）**：默认用黑白灰层级表达结构（`--bg`、`--surface`、`--field`、`--edge`、`--fg`、`--muted`）；**实心纯黑（`--fg` 背景 + `--bg` 文字）只用于主操作按钮**；彩色仅用于语义状态（成功/命令绿 `--cmd`、危险红 `--danger`、同步态指示点）。
- **字体、图标与表单一致**：正文用 `--sans-font`，`Skill` / `Command` 代码区用 `--skill-mono-font`（等宽输入框的 `::placeholder` 须继承同一字体）；顶栏图标统一 17px Lucide 线性 SVG；聚焦态统一 `border-color: var(--fg); box-shadow: 0 0 0 3px var(--field)`；子页底部操作栏统一 `button-small` 且主按钮右对齐；子页标题用三列 grid（`1fr auto 1fr`）居中。
- **克制特效与密度**：避免堆砌解释小字、重复按钮层、多余徽章及花哨联动高亮；窄抽屉优先实时预览 + 独立表单而非行内嵌输入框；交互状态切换不得引起布局抖动（Layout Shift）。
- **双环境调试与 `cue-live` 部署**：改动视觉/交互前核对 `popup.css` 与最近 UI 风格，并保持 `content-palette.ts` 一致。先在 Dev 浏览器预览（**悬浮抽屉场景下，扩展重载后需同时刷新目标网页**才能加载最新 CSS/JS），确认后再运行 `npm run deploy:local` 更新日常目录；**日常扩展目录路径不得随意改名**（扩展 ID 绑定绝对路径，改名会重置本地存储）。

## 协作与验证

- 全程使用中文（分析、计划、汇报与文档）；除非用户要求，不额外创建审计报告或计划 Markdown 文件。保留用户已有修改；获授权才分派子 Agent，明确文件所有权并由主 Agent 整合验证。
- 变更分级验证：逻辑/重构/测试改动运行 `npm run typecheck && npm run check && npm run coverage`；纯样式/UI 改动至少运行 `npm run check`；纯文档改动检查准确性与链接。新增测试覆盖行为、边界或回归风险，通过注入依赖控制外部服务。
- 页面、权限、内容脚本或投递变更需在隔离配置浏览器实测；模拟测试不能替代真实 GitHub / Worker / Provider 网络、Edge 与原生目录授权验收。汇报明确区分实际验证与未验证限制，不把推测写成已确认问题；真实服务验收仅用显式测试配置与临时数据，不操作用户现有资料。
