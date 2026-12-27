# 已验证经验

这些是有条件的历史经验，当前行为以 [Gemini 契约](../../../../docs/gemini-web.md)和代码为准。
每次新编译、模型、身份或原生事件改变都需重新核对。

## 2026-12-20：Helium 模型、非阻塞 tab 水合与重载 401/403 隔离（`38c11c8`）

1. 在 `src/config/gemini-web.mjs` 与 `src/services/clients/gemini-web/wire-parser.mjs` 新增 `Helium`（`gemini-helium` 及别名），支持账号模型探测与显式模型选择。
2. 新建或重载的 writer / history tab 在导航落到 `gemini.google.com/app` 后，不再阻塞等待 `tab.status === 'complete'`（`window.onload`）；改为直接轮询 DOM / 会话就绪（document 已解析、编辑器/账号/模式选择器或 `WIZ_global_data` 已挂载，续聊时已有轮次已渲染），防止单个缓慢或挂起的子资源拖死发送或历史读取。
3. 补齐三类竞态边界：
   - 唤醒隐藏 tab 打开模式菜单时避免二次点击误把已展开菜单关掉（控件卸载时提前退出）。
   - 在 `document.readyState === 'loading'` 或 Google Account 徽章文本尚未水合前不判定切号暂停，防止冷加载误锁 `accountPause`。
   - 隔离历史页重载前旧文档返回的陈旧 401/403，避免残留内存级账号暂停锁死后续发送。
来源：[Gemini 契约](../../../../docs/gemini-web.md)。

## 2026-12-15：MCP `ask_gemini` 工具与 3 并发账号上限（`14cbd8e`）

1. 在 `scripts/mcp-server.mjs` 新增 `ask_gemini({query})` 独立只问工具（与 `ask_chatgpt`、`ask_engine`、`get_engine_run` 并列），使用账号已配置的默认 Gemini 模型与思考档位，附加相同的纯文本回答提示，输出干净 Markdown 与平铺 `structuredContent`（含 `run_id`、`engine_id`、`conversation_id`、`message_id`、`format`、`status`、`text` 与有效原生 `response_timestamp`）。
2. 在 MCP 服务 4 并发总上限内强制 Gemini 最多 3 并发（对齐 Gemini Web 3 槽写上限），超限时在发送前直接返回 `concurrency_limit` 而不排队。
来源：[MCP 契约](../../../../docs/mcp-server.md)。

## 2026-12-10：跨标签恢复草稿快照保护与失效认证自动恢复（`c9d7ee4`）

1. Gemini 会在新打开的标签页自动恢复未发送的纯文本草稿。当隐藏的扩展专用 writer tab（严格排除前台激活页、用户自有页、生成中页面与含附件页面）出现跨标签恢复草稿时，`page-driver.mjs` 在 MAIN 内快照匹配的 `localStorage` 草稿键、清空后再输入本次 prompt，待 Gemini 接受本轮后还原经核验的用户草稿键（发送前中止则仅清理本次未发 prompt）。
2. 加固后台标签与失效会话自愈：
   - writer 与 `readTab` 均设 `autoDiscardable: false`，若仍被浏览器丢弃则自动重载唤醒。
   - 复用的 `readTab` 遇到陈旧 `WIZ_global_data` 令牌或 401/403 时原地重载并重试一次，再决定是否暂停账号。
   - 后台慢水合期间短暂唤醒隐藏 tab，且仅在页面可见实际 Sign in 按钮时才锁 `accountPause`；`Check Gemini page` 在用户页仅含纯文本草稿时仍可探测模型。
   - 达到 3 个 writer 上限时，先对未记录 server ID 的隐藏 DOM-fallback 完成页尝试一次只读 `history.read` 回填，再回收未占槽的空白失败 tab。
来源：[Gemini 契约](../../../../docs/gemini-web.md)。

## 2026-12-06：移除 `chrome.debugger` 解决 Gemini Web 模板拒答与后台首帧节流

1. 真机受控 A/B 试验（同账号、同模型 `4 Neon High`、同提示词）证实：只要向 `gemini.google.com` 挂载 `chrome.debugger`（不论后台 `active: false` 还是前台 `active: true`），Google BotGuard/WAA 会把正常请求静默降级为“我只是一个语言模型 / 身为一个语言模型”模板拒答或中途断流（挂载 CDP 0/8 全失败；不挂载 CDP 含手动与扩展零 CDP 提交 8/8 全部返回完整回答）。
2. 全链路改为零 `chrome.debugger` 的公开 DOM/ARIA 操控 + 同源 `batchexecute`（`MaZiqc` / `hNvQHb`）：移除 `src/manifest.json` 的 `"debugger"` 权限与 `cdp-session.mjs`，由 `page-driver.mjs` + `dom-driver.mjs` 统一完成模型/思考档位菜单点击、`execCommand('insertText')`、单次 Send 点击、DOM 稳定判定与 `hNvQHb` 权威 ID/Markdown 回填。
3. 后台首帧与状态识别实测要点：
   - 无 CDP 焦点模拟时，Chromium 会挂起从未可见后台新 tab 的 `requestAnimationFrame` 与 WebChannel/WAA 刷出；新 tab 需设 `autoDiscardable: false`，并在发送后未刷出时于窗口内短暂激活该 tab（不抢占系统窗口焦点）至会话刷出后立即切回原 tab。
   - `extractGeminiDomResponse` 只读取 `message-content .markdown` / `message-content` / `.model-response-text`，绝不回退抓取整个 `model-response`（避免把“Searching the web”误判为正文），且只以可见 Stop / `Answer now` 按钮判定 `generating`（不要匹配页面常驻 loading/spinner 节点）。
来源：[Gemini 契约](../../../../docs/gemini-web.md#automatic-compatibility-for-identifier-changes)。

## 已退役历史背景（2026-11-14 至 2026-11-21）：Closure AST / `structural-core` 路线

早期曾基于 Closure 混淆脚本静态分析实现整包 token 等价证明、SHA-256 指纹表、单层 `structural-core` 符号提取、`native-profiles.mjs` 与离线脚本 `npm run gemini:adapt`（详见[历史方案](../../../../docs/plans/2026-11-14-gemini-auto-adapt.md)）。该整套混淆符号与 CDP 适配路线已于 **2026-12-06 彻底退役**，由上述零 `chrome.debugger` 公开 DOM/ARIA + 同源 `batchexecute` 方案取代；排查当前问题时不再寻找 `structural-core`、`native-profiles.mjs` 或 `npm run gemini:adapt`。

## 仍有效的长期架构与协议不变量（2026-11-12 至 2026-11-16）

以下早先踩坑结论独立于具体驱动实现，继续约束当前运行：

1. **并发容量必须三方对齐（2026-11-16）**：公共准入（descriptor）、原生 per-request hold 与 3-writer tab 分配必须共享同一稳定执行身份；同一原生会话始终排他，完成页需核对文档、完整 server turn/response ID、无草稿及非前台状态后才可回收。账号 notice 与 Send 的竞态需在最后一次异步 tab 查询后重验；短提交门只覆盖浏览器派发，避免单页卡住阻塞其余两个名额。来源：[并发交付记录](../../../../docs/plans/2026-11-16-gemini-concurrency.md)。
2. **单次提交与最终打包自包含（2026-11-13—14）**：发送前先持久登记 hold，准备期间发现外部提交即阻断本次 Send，绝不二次提交。生产打包可能给注入函数引入外部 helper，因此必须检查最终 `build/chromium/background.js` 中序列化后的 MAIN 函数自包含性，而不只检查源码。来源：[原生设计与完成修正](../../../../docs/plans/2026-11-12-gemini-web.md#native-runtime-design-review)。
3. **续聊完成必须核验本次产出的新响应身份（2026-11-14）**：观察到 success/idle 却无本次可归属的新 server turn/response 时必须保持 `unknown` 并保留 hold，不能凭旧父 head 或按问题文本查 DOM 误认旧答案；MCP 等待器不能抢占活跃 writer 的恢复。来源：[交付与真实观察](../../../../docs/plans/2026-11-13-gap-closure.md#real-gemini-and-drafts-evidence)。
4. **本地兼容拒绝不是账号异常（2026-11-12）**：发送前因本地选择器/解析不匹配而返回 `dispatched: false` 时，按适配器兼容问题排查，不误报为网站封号或触发账号异常暂停。来源：[最初交付与后续纠正](../../../../docs/plans/2026-11-12-gemini-web.md#correction-after-the-users-runtime-check-clarification)。
5. **时间来源与客户端更新分开核对（2026-11-14）**：同一回答的 live 与 native-history 时间戳可能相差数秒，接口保留来源时间点（与思考耗时区分）；扩展与 Drafts 动作独立部署，变更共享脚本后需同步 Drafts 端（`npm run drafts:update`）。来源：[时间与脚本证据](../../../../docs/plans/2026-11-13-gap-closure.md#real-gemini-and-drafts-evidence)。
