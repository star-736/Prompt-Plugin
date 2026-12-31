# Cue

本地优先的 Edge / Chrome 扩展，用于收集、整理和取用 `General Prompt`、`Skill`、`AIGC Prompt` 与 `Command`。无需账号，默认保存在当前浏览器中，可选通过自建 Cloudflare Worker 或个人 GitHub 私有仓库跨设备同步普通库。

## 安装与开始使用

1. 本地源码首次使用先运行 `npm ci` 和 `npm run build`（需要 Node.js 24 或更新版本）。
2. 打开 `edge://extensions`（Chrome 使用 `chrome://extensions`），开启“开发人员模式”。
3. 点击“加载解压缩的扩展”，选择本项目根目录（包含 `manifest.json`）；如需区分日常稳定使用与开发目录，可运行 `npm run deploy:local` 同步运行产物到独立目录加载。
4. 将 Cue 固定到工具栏，点击图标在当前网页右侧展开悬浮抽屉（在 `edge://`、`chrome://` 等受限页自动回退为浏览器侧边栏）。

源码为 TypeScript，编译后的 JavaScript 位于 `dist/`；扩展仍从仓库根目录加载。点击右上角“在新标签页中打开”，可在更大的工作区中编辑和阅读 Skill。

## 主要功能

- **Prompt & Command 占位符**：`General Prompt`、`AIGC Prompt` 与 `Command` 可逐条启用双花括号模板（`{{变量}}`），在独立表单中填写变量并实时预览结果，再复制或在授权网页中插入；收藏保留模板，本次填写不保存。
- **资产管理**：搜索、编辑、复制（带即时反馈）、置顶与常用排序；`General Prompt`、`Skill` 和 `Command` 支持一级分类，其中 `Command` 行以终端等宽样式展示并高亮 `{{变量}}`。编辑草稿自动保留，支持 JSON 备份与合并导入。
- **Skill 收藏与投递**：编辑单文件 `SKILL.md`，或从公开 GitHub 的具体 `SKILL.md` 页面收集完整文件包；支持 Markdown 阅读、文件树与手动检查更新。选择并授权 Agent 目录后，可按条投递和撤回，撤回只删除能确认属于本扩展的副本。包内脚本仅保存，不执行。
- **网页取用与保存**：启用并授权站点后，在输入框中用 `//` 或 `Alt+Shift+F` 打开取用面板，确认后插入内容，不自动发送；选中文字后可通过右键菜单“保存到 Cue”收藏。
- **可选 AI 整理**：在设置中配置 Provider 并开启后台整理，为已保存的通用 Prompt 补标题、为通用 Prompt 与 Skill 归类，保留人工修改。支持 OpenAI、OpenCode Go、DeepSeek、OpenRouter 和自定义 OpenAI 兼容接口；私密内容、草稿、AIGC 与指令不发送给 AI。
- **私密 AIGC**：普通与私密库之间可手动迁移；私密库使用可恢复的本地隐私锁，关闭工作区后重新锁定。
- **可选跨设备同步**：支持连接自建 Cloudflare Worker + KV（源码见 `sync-worker/`）或个人 GitHub 私有仓库，默认同步普通库及 Skill 文件，并支持可选开启端到端加密（E2EE）同步私密库。顶栏提供同步状态指示点，支持自动与手动同步，断网仍可本地保存，冲突保留副本。

具体配置见[配置与使用指南](./docs/CONFIGURATION.md)，按需阅读同步服务、GitHub Token、AI 整理、网页取用、Agent 投递与备份步骤。

## 隐私说明

- 私密库用于防止他人随手打开扩展查看内容，不是强加密保险箱；能访问浏览器配置文件的人仍可能读取本地内容或重设隐私锁。
- **完整 JSON 备份包含私密内容**，请妥善存放。跨设备同步（Cloudflare Worker 或 GitHub 私有仓库）默认只包含普通资产、分类和 Skill 文件，不含私密库、草稿、密钥、使用记录和设备目录信息；开启可选的“加密同步私密库”后，私密 AIGC 会先用隐私锁密码在本地端到端加密再上传密文。删除或移入私密库不会清除已有 Git 历史。
- Provider API Key 加密保存，解锁后在当前浏览器会话供后台使用；GitHub Token 与 Worker 同步口令保存在本地扩展存储中，不写入备份，能访问浏览器配置文件的人可以读取。

## 开发与验证

使用 TypeScript、原生 ES Modules、HTML、CSS 与 Manifest V3，通过 `tsc` 编译，不使用框架或打包器。CI 使用 Node.js 24。

```sh
npm ci
npm run build
npm run typecheck
npm run check
npm test
npm run coverage
npm run deploy:local
```

`build` 清理并编译 `src/**/*.ts` 到 `dist/`，保留目录结构与 `.js` 模块导入路径。`dev` 持续编译，修改后在扩展管理页重新加载。`typecheck` 只检查类型；`check` 先构建，再检查产物语法、模块与页面资源引用及入口路径。`test` 和 `coverage` 自动先构建，测试实际编译产物；覆盖率最低要求为 92%。`deploy:local` 构建并将仅运行所需的文件同步到独立的日常扩展目录（默认 `~/Apps/cue-live`）。

核心数据、文件包、存储适配器和页面会话的类型集中在对应 TypeScript 模块。当前采用兼容迁移配置，暂未启用 `noImplicitAny` 和严格空值检查；外部数据仍经过原有运行时校验，类型声明不会替代数据校验。测试和开发工具保留 `.mjs`，第三方 Markdown 运行时与 Geist 字体均从 `vendor/` 本地加载，不依赖运行时 CDN。

源码位于 `src/`，按 `core`（模型与资料库）、`platform`（浏览器存储）、`features`（功能服务）、`background`（后台）、`content`（网页取用）、`ui`（页面）组织；测试位于 `test/`。

打包内容与商店资料见[发布指南](./docs/PUBLISHING_CHECKLIST.md)。

## 更多文档

[文档导航](./docs/README.md)按使用、开发、发布与历史整理了阅读入口；查当前功能规则可直接看[产品规格](./docs/specs/SPEC.md)。
