# 随扩展分发的运行时依赖与字体

本目录保存浏览器端运行所需的本地静态资源，使扩展无需依赖运行时 CDN 或额外打包工具。发布或部署扩展时须完整保留本目录；应用源码的 TypeScript 通过 `npm run build` 单独编译。

## Markdown 运行时

从 `package.json` 与 `package-lock.json` 锁定的 npm 版本原样拷贝：

| 文件 | npm 来源 | 许可证 |
| --- | --- | --- |
| `marked.js` | `marked@18.0.13/lib/marked.esm.js` | `marked.LICENSE` |
| `dompurify.js` | `dompurify@3.4.15/dist/purify.es.mjs` | `dompurify.LICENSE` |

同级 `.d.ts` 文件仅供本地开发类型检查，复用已锁定 npm 包的类型定义，不属于运行时依赖。

## 内置字体

| 文件 | 来源 | 许可证 |
| --- | --- | --- |
| `fonts/Geist-Variable.woff2` | Vercel Geist Sans 可变字体 | `fonts/GEIST_LICENSE.txt` |
| `fonts/GeistMono-Variable.woff2` | Vercel Geist Mono 可变字体 | `fonts/GEIST_LICENSE.txt` |

升级 Markdown 依赖时，需重新拷贝上述两个模块及对应包根目录的 `LICENSE` 文件，并运行完整测试与浏览器排版检查。

渲染器在将 Markdown 转为 HTML 插入扩展前会先消毒，遵循 [Marked 安全指南](https://marked.js.org/)，白名单排除可执行 HTML、任意 data 属性与嵌入的远程资源。
