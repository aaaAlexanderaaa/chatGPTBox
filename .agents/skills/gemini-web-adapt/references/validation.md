# 定位与验证入口

路径相对仓库根目录；用 `rg` 或 `grep` 找当前职责。

| 需检查的边界 | 现有 owner / 代码 / 回归 |
| --- | --- |
| 当前产品与账号/恢复约定 | `docs/gemini-web.md`、`docs/engine-contract.md`、`docs/mcp-server.md` |
| 模型目录、别名（含 `Helium`）与思考档位映射 | `src/config/gemini-web.mjs` |
| MAIN 公开 DOM/ARIA 操控、渲染提取与同源 `batchexecute` | `src/services/clients/gemini-web/dom-driver.mjs` |
| 零 CDP 页面驱动、跨标签草稿快照/还原、后台唤醒脉冲与 `hNvQHb` 定稿回填 | `src/services/clients/gemini-web/page-driver.mjs`；`tests/gemini-page-driver.test.mjs` |
| `StreamGenerate` / `processSession` / `MaZiqc` / `hNvQHb` 解析 | `src/services/clients/gemini-web/wire-parser.mjs`；`tests/gemini-wire-parser.test.mjs` |
| 专用 tab（非阻塞水合 / `autoDiscardable: false` / 丢弃重载）、三名额、逐请求 hold 与只读恢复 | `src/background/gemini-web-service.mjs`、`gemini-web-{journal,tabs,history,maintenance}.mjs`；`tests/gemini-web-service.test.mjs` |
| provider / 统一引擎投影 | `src/background/providers/gemini-web.mjs`、`src/engines/adapters.mjs`、`src/engines/execution-sink.mjs`、`runtime.mjs` |
| 模型就绪与界面 | `src/config/engine-selection.mjs`、`src/popup/components/GeminiWebTab.jsx`、`src/options/SettingsCenter.jsx` |
| HTTP、MCP（`ask_gemini` / `ask_engine` / `get_engine_run`）与恢复 | `scripts/api-server.mjs`、`scripts/lib/gateway-*.mjs`、`scripts/lib/engine-gateway.mjs`、`scripts/mcp-server.mjs`、`tests/mcp-http.test.mjs`、`tests/mcp-conversations.test.mjs` |
| Drafts | `scripts/drafts/gemini.js.txt`、`scripts/drafts/engine-routing.js.txt`、`scripts/sync-drafts-engines.mjs` |
| 各入口的受控回归 | `tests/engine-runtime.test.mjs`；用 `git ls-files tests` 找 `gemini`、`engine`、`drafts`、`mcp` 对应文件 |

## 变化与应取得的证据

- **DOM/ARIA 与模型选择**：检查 `dom-driver.mjs` 中的输入框、发送/停止按钮、模式选择器（含 `Auto`、`4 Neon`、`4 Carbon`、`4 Hydrogen`、`Helium`）和思考档位子菜单操控、以及 `message-content` 正文提取（不抓取思考/搜索状态栏）；验证唤醒隐藏 tab 时不会二次点击误关模式菜单，且生产构建后 `dom-driver.mjs` 各函数序列化仍无外部 Babel/webpack helper 依赖。
- **非阻塞水合、草稿保护与认证自愈**：确认新建/重载 tab 到达 `gemini.google.com/app` 后按 DOM/会话就绪判定（不死等 `tab.status === 'complete'`）；验证 `document.readyState === 'loading'` 与未水合账号徽章不误锁 `accountPause`、旧文档 401/403 不污染新文档、隐藏专用 writer 能快照并还原 `localStorage` 用户纯文本草稿（不碰前台/自有/附件/生成中页），以及丢弃 tab 或失效 `readTab` 自动重载一次。
- **提交/完成与零 CDP 边界**：严格最多点击一次 Send（`GEMINI_ALREADY_INVOKED`）；准备期间外部提交阻断本次 Send；后台未刷出时通过短时窗口内激活脉冲唤醒后切回原 tab；DOM 稳定 2.5 秒后通过 `hNvQHb` 回填权威 `serverTurnId`/`responseId`/Markdown，限流错误与静默中断快速失败且绝不重发。
- **历史/续聊**：覆盖 pinned 与普通 `MaZiqc` 列表、分页、`hNvQHb` 详情、刷新/重开、过期 head、缺 produced proof；读操作不导航 writer 或释放活跃 lease。
- **并发与恢复**：三笔独立发送同时运行，第四笔发送前拒绝；一笔 unknown 后另两笔仍可使用。支持一键 review、按 run 释放、重新绑定账号（空闲时）与清理空闲 tab；回收优先检查已核验完成页，其次对 DOM-fallback 页尝试只读 `history.read` 回填，最后回收未占槽空白失败 tab。
- **MCP `ask_gemini` 验证**：运行 `npx vitest run tests/mcp-http.test.mjs tests/mcp-conversations.test.mjs` 验证 `ask_gemini({query})` 的 schema、默认账号模型/思考档位解析、干净 Markdown 与平铺 `structuredContent`（`run_id`、`engine_id`、`conversation_id`、`message_id`、`format`、`status`、`text`、`response_timestamp`），以及在 4 并发 MCP 总上限内强制 Gemini 最多 3 并发且超限即返 `concurrency_limit` 不排队。
- **输出格式**：默认输出干净 Markdown（移除 `[cite: ...]` 与占位图链接），`scripts/lib/output-format.mjs` 仍兼容历史 `safe-html` 记录。

## 构建和真实环境

按 `CONTRIBUTING.md` 先跑相关测试，再跑完整 `npm test`、`npm run lint`、`npm run docs:check` 和 Chromium MV3 生产构建（`npm run build`）。
核对 `build/chromium/manifest.json` 不含 `"debugger"` 权限；从最终 `build/chromium/background.js` 核验 `dom-driver.mjs` 函数可独立编译。

核对浏览器扩展详情中的实际路径，更新该目录后在扩展管理页点击 Reload 并刷新受影响页面。使用 `npm run build:extension` 构建并同步 `../browser-extensions/chatgptbox/` 安装目录。网关或 MCP 脚本有变化才按原参数重启现有本地服务，保留端口、token、访问授权和未决请求账本。
