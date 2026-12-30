# Cue 开发指南

## 项目与资料

Cue（原名 FutureContext，内部存储键与同步协议保持向后兼容）是本地优先的 Chrome / Edge Manifest V3 扩展，管理 `General Prompt`、`Skill`、私密 `AIGC Prompt` 和 `Command`。使用 TypeScript、原生 ES Modules、HTML、CSS，以 `tsc` 编译到 `dist/`，不使用应用框架或打包器。

- 先阅读 [README.md](README.md) 和 [docs/CONTEXT.md](docs/CONTEXT.md)，再按任务追踪实际源码、测试与调用者。
- 文档入口见 [docs/README.md](docs/README.md)；当前产品规格为 [docs/specs/SPEC.md](docs/specs/SPEC.md)，同步技术细节见 `docs/specs/SPEC_GITHUB_SYNC.md`，关键设计决策位于 `docs/adr/`。阶段背景合并在 `docs/specs/HISTORY.md`；遇到历史描述与当前行为不一致，应验证代码并说明差异。
- 扩展从仓库根目录的 `manifest.json` 加载。首次加载前运行 `npm run build`；Service Worker、页面模块与动态内容脚本均指向 `dist/` 中的 JavaScript，HTML / CSS 保留在 `src/`。源码导入继续使用 `.js` 后缀，TypeScript 在编译时解析对应 `.ts`。`vendor/` 保存运行时使用的 Markdown 依赖、Geist 字体及许可证；升级依赖时同时检查随扩展分发的文件，不引入运行时 CDN。

## 模块边界

| 目录 | 职责 |
| --- | --- |
| `src/core/` | 数据模型、资料库规则、加密，以及兼容的 `store.ts` 公共入口 |
| `src/platform/` | Chrome storage、IndexedDB 和扩展资源路径 |
| `src/features/` | AI 整理、GitHub 收集、跨设备同步（Cloudflare Worker / GitHub）、Skill 文件包和 Agent 投递 |
| `src/background/` | Service Worker 入口、消息分发和后台任务协调 |
| `src/content/` | 页面悬浮抽屉宿主（`drawer-host.ts`）以及授权站点上的输入定位与取用面板 |
| `src/ui/` | 页面入口、渲染、编辑器和阅读器生命周期 |
| `sync-worker/` | 可选的自建 Cloudflare Worker + KV 同步服务 |
| `test/`、`scripts/` | 回归测试、静态检查与本地稳定目录同步脚本 |

- 保持模型和资料库规则可独立测试；浏览器 API 与 DOM 副作用放在相应平台、服务或页面模块。
- 共享服务导入时不得自动绑定页面事件或初始化页面。入口负责装配，功能模块通过明确的参数和回调协作，避免循环依赖。
- 拆分应围绕完整职责和状态生命周期，避免只搬代码、增加无收益的转发层，或默认引入框架和新依赖。
- `src/core/store.ts` 的公共导出需要检查所有调用者后再变更。调整入口路径时同步检查 `manifest.json`、`src/platform/extension-paths.ts`、HTML 和动态脚本注册。
- 内容脚本按经典脚本加载；不能直接套用其他源码的 ES Module 导入方式。类型引用可使用 `import("…").Type`，不得使编译产物带上 `import` / `export`。

## 数据与并发约束

- 保持存储键、备份格式和已发布数据兼容。遵守 [增量 schema 演进](docs/adr/0006-additive-schema-evolution-without-version-gating.md)；遇到更新版本的数据进入只读模式，不能用空资料库覆盖。
- 共享资料库写入使用 `saveDatabase()` / `applyDatabaseChange()`，遵守 [跨上下文写锁](docs/adr/0011-serialize-database-writes-across-extension-contexts.md)。不要在 mutator 内嵌套申请同一写锁，或绕过入口直接覆盖 `futurecontext.v1`。
- 提交时基于锁内最新数据检查引用与 revision；UI 使用已确认的保存快照。`onSaved` 仅同步更新内存，不执行异步写入或抛出异常。
- 排队超时只取消尚未开始的操作。已开始的持久化操作必须等待真实结果，不能通过 `Promise.race()` 提前释放锁并重复提交。
- JSON 资料库和 IndexedDB 文件包不具备共同事务。处理提交失败与清理时保护仍被引用的文件包，不把保存后的清理失败误报成保存失败。
- 编辑器正式保存或放弃前，停止待写草稿并等待正在执行的草稿。存储变化不能替换正在输入的表单、丢失焦点或光标。
- 异步任务返回时重新检查输入、队列、配置和会话是否仍有效；旧响应不能覆盖新编辑或撤销后的状态。

## 隐私与权限边界

- AI 整理仅处理已保存、符合规则的普通提示词和 Skill；不发送私密资产、草稿、AIGC 或终端指令，保留人工修改的优先级。
- 跨设备同步（GitHub 私有库或自建 Cloudflare Worker + KV）使用独立 Token 和固定白名单，不复用完整备份。排除私密内容、草稿、密钥、Token、使用记录和设备目录授权；保留撤回语义。参见 [同步设计](docs/adr/0012-private-github-library-sync.md)。
- 密钥不写进源码、日志、测试夹具或 issue。私密解锁与 Provider 会话的生命周期不能被扩大为永久明文保存。
- 站点注入依赖用户明确启用和授权；取用只按用户操作插入内容，不自动发送。关闭功能或撤销授权后处理已注册脚本和现有页面状态。
- Skill 内脚本作为资料保存，不执行。Markdown 渲染保持消毒与资源访问限制。
- Agent 目录通过用户选择授权；收集 Skill 不自动写入目录。清理或撤回投递只处理能够确认归属本扩展的文件，保护外部副本。
- 修改相关行为前阅读对应 ADR，并同时检查 UI、后台和持久化调用链。

## UI 与视觉约定

- **黑白极简（Zinc + Geist）**：默认以黑白灰层级表达结构（`--bg`、`--surface`、`--field`、`--edge`、`--fg`、`--muted`），**实心纯黑（`--fg` 背景 + `--bg` 文字）只用于主操作按钮**；不随意引入高饱和彩色装饰，彩色仅用于语义状态（成功/命令绿 `--cmd`、危险红 `--danger`、同步态指示点）。
- **字体、图标与表单一致**：正文复用 `--sans-font`（Geist + 系统无衬线回退），`Skill` / `Command` 代码区域用 `--skill-mono-font`（Geist Mono + 中文无衬线回退；等宽输入框的 `::placeholder` 继承同一字体，不混排无衬线字体导致基线或光标错位）；顶栏图标统一使用 17px Lucide 线性 SVG；表单聚焦统一使用 `border-color: var(--fg); box-shadow: 0 0 0 3px var(--field)`；子页底部操作栏统一使用 `button-small` 并将主按钮靠右对齐；子页标题用三列 grid（`1fr auto 1fr`）居中。
- **克制特效与信息密度**：避免堆砌解释性小字、重复按钮层、多余药丸徽章以及花哨的联动高亮（如预览槽位焦点反白黑块或粗黑框）；窄抽屉内优先用实时预览 + 独立表单而非行内嵌输入框，交互状态切换不得引起布局抖动（Layout Shift）。
- **双环境调试与基线检查**：修改视觉或交互前先核对 `popup.css` 与最近 UI 提交风格，并同步保持 `content-palette.ts` 风格一致。改动先在 Dev 浏览器预览（**悬浮抽屉场景下，扩展重载后需同时刷新目标网页**才能加载最新 CSS/JS），确认后再运行 `npm run deploy:local` 更新日常目录；日常扩展目录路径不得随意改名（扩展 ID 绑定绝对路径，改名会重置本地存储）。

## 重构与审查流程

1. 理解相关入口、依赖、数据流、状态生命周期和错误路径；跨文件行为沿真实调用链追踪，不根据命名猜测。
2. 验证问题确实存在、代码可达、兼容要求与影响范围；每项修改明确说明解决的问题，优先采用更小且可验证的方案。
3. 按收益、风险和影响范围分批实施，保持行为与 API 兼容；确认的 Bug 单独说明其触发条件和修复方式。
4. 每轮重要修改及时验证，失败先追踪原因，不能为通过测试而降低断言或覆盖率要求。
5. 再审查修改区域及调用者，检查遗漏调用点、异常、并发、权限和跨平台行为。

保留用户已有修改。只有获得用户授权时才分派子 Agent；分工明确文件所有权，避免同时修改同一区域，整合后由主 Agent 验证。

分析、计划和结果直接在会话汇报，默认使用中文；除非用户要求，不创建额外审计报告或计划 Markdown 文件。结果说明修改、实际验证、未验证限制和下一步风险，不把推测写成已确认的问题。

## 验证与运行

使用 npm；默认分支为 `main`，CI 使用 Node.js 24。安装依赖运行 `npm ci`。

```sh
npm run build
npm run typecheck
npm run check
npm test
npm run coverage
```

- `build` 清理并编译 `src/**/*.ts` 到 `dist/`；`dev` 持续编译；`typecheck` 只检查类型。`check` 先构建，再检查产物语法、模块 / HTML 资源引用及入口路径一致性。`test` / `coverage` 自动构建并测试编译产物。当前保留兼容迁移配置，未启用 `noImplicitAny` 与严格空值检查，不得使用 `@ts-nocheck` 绕过已有类型检查。仓库没有独立的 lint 命令。
- 重要代码重构及逻辑/测试变更运行 `npm run typecheck`、`npm run check` 与 `npm run coverage`（覆盖率保留项目现有 92% 行覆盖率门槛）；纯样式/UI 调整至少运行 `npm run check`；纯文档修改检查准确性与链接即可。试验性大改前先确认工作区状态，避免多轮未提交改动混在一起。
- 新增测试覆盖行为、边界或回归风险，避免仅复述实现细节。浏览器 API、存储和外部服务的测试通过注入依赖控制。
- 页面、权限、内容脚本或投递生命周期变更需要相应浏览器验证：在隔离配置中加载仓库根目录，检查输入与草稿、跨页面并发、只读模式、脚本注册或目录行为。
- 模拟测试不能替代真实 GitHub / Provider 网络、Edge 和原生目录授权验收。没有执行的验证明确列出；真实服务验收使用显式选择的测试配置与临时数据，不操作用户现有资料。
