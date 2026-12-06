# 已验证经验

这些是有条件的历史经验，当前行为以 [Gemini 契约](../../../../docs/gemini-web.md)和代码为准。
每次新编译、模型、身份或原生事件改变都需重新核对。

## 2026-12-06：移除 `chrome.debugger` 解决 Gemini Web 模板拒答与后台首帧节流

1. 真机受控 A/B 试验（同账号、同模型 `4 Neon High`、同提示词）证实：只要向 `gemini.google.com` 挂载 `chrome.debugger`（不论后台 `active: false` 还是前台 `active: true`），Google BotGuard/WAA 会把正常请求静默降级为“我只是一个语言模型 / 身为一个语言模型”模板拒答或中途断流（挂载 CDP 0/8 全失败；不挂载 CDP 含手动与扩展零 CDP 提交 8/8 全部返回完整回答，包括 4,090 字 AI 社区调研报告、5,462 字 BTC 暴跌报告与多轮模型切换续聊）。
2. 全链路改为零 `chrome.debugger` 的公开 DOM/ARIA 操控 + 同源 `batchexecute`（`MaZiqc` / `hNvQHb`）：移除 `src/manifest.json` 的 `"debugger"` 权限与 `cdp-session.mjs`，由 `page-driver.mjs` + `dom-driver.mjs` 统一完成模型/思考档位菜单点击、`execCommand('insertText')`、单次 Send 点击、DOM 稳定判定与 `hNvQHb` 权威 ID/Markdown 回填。
3. 后台首帧与状态识别两个实测坑点：
   - 无 `Emulation.setFocusEmulationEnabled` 时，Chromium/Brave 会挂起从未可见的后台新 tab 的 `requestAnimationFrame` 与 WebChannel/WAA 刷出；新 tab 需设 `autoDiscardable: false`，并在发送后未刷出时于窗口内短暂激活该 tab（不抢占系统窗口焦点）至会话刷出后立即切回原 tab。若浏览器整个窗口被其他桌面应用完全遮挡，macOS 窗口遮挡节流仍会延迟首帧。
   - `extractGeminiDomResponse` 只读取 `message-content .markdown` / `message-content` / `.model-response-text`，绝不回退抓取整个 `model-response`（避免把“Searching the web”误判为正文），且只以可见 Stop / `Answer now` 按钮判定 `generating`（不要匹配页面常驻的 loading/spinner 节点，否则生成结束后无法收口）。
来源：[Gemini 契约](../../../../docs/gemini-web.md#automatic-compatibility-for-identifier-changes)。

## 2026-11-21 晚间：Closure 原型别名漂移、`=>\n` 断行与 `structuredContent` `nodeType` 枚举整体 +1 移位

1. 同日晚间 Google 推出新构建（公开 `en_US.t2_00FiRTFM.2018.O` 及对应登录态更新）后，`structural-core` 自动发现暴露出 4 处耦合假设：
   - Closure 原型别名变量从 `_.aa` 漂移为 `_.ba`（`_.ba=_.SK.prototype; _.ba.WEa=_.ca(781)`），使硬编码 `_.aa` 的方法索引漏掉延迟注册的 `history.read` / `attestation`；改为按单元动态跟踪 `_.<alias>=_.<Class>.prototype` 并从运行时 AST 自动识别延迟 stub/registrar 对。
   - `unwrapClosureLines()` 漏掉了 `>` / `<` / `.`，遇到 Closure 在 `()=>\nthis.Ofa()?"Stop response"` 处断行时导致 `generating`/`preparing` 锚点失配。
   - `structuredContent` 转换器新增 `case 97 -> {nodeType: 16}`，导致原有 `nodeType >= 16` 全部 +1（容器 `16→17`、表格 `17→18`、文本 `18→19`、换行 `19→20`、无序列表 `20→21`、空占位 `21→22`）；改为从 protobuf 稳定字段号 `switch` 静态抽取全部已知 `nodeTypes`，由 `renderAnswer()` 按 `contract.nodeTypes` 渲染，未识别的 `nodeType` 降级为可见纯文本。
   - `runtime-inspection.mjs` / `automatic-contract.mjs` / `native-runtime.mjs` 优先精确匹配唯一 `m=vLefie`（仅在缺失时回退唯一 `/exm=_b/`），并在 `structural-core` 模式下始终比对核心对 URL，避免新 writer tab 在自动发现期间懒加载同版本 chunk 导致误报文档变化。
2. 同次故障同时复现了客户端版本差：若 Drafts 端仍运行旧版 `Get` 脚本（`307ce87` 之前，第 1157 行第 24 列），在包含 `## Unsent request` 且无原生会话 ID 的笔记上再次运行 `Get` 仍会报 `No native conversation identity is available...`；需在安装了 Drafts 的设备上同步更新共享脚本或动作包。
来源：[Gemini 契约](../../../../docs/gemini-web.md#automatic-compatibility-for-identifier-changes)。

## 2026-11-21：登录态多模块结构锚点自动适配、一键离线脚本与旧 `readTab` 自动刷新

1. 11/18–11/21 连续 5 个真实编译表明，Google 几乎每天都在 `app.js` 中增改少量非核心代码，且登录态页面会懒加载 40+ 个同版本 `m=...` 模块，全包逐 token 等价路径在登录态下无法命中。
2. 现统一采用单层 `structural-core` 自动适配（不执行网页代码、仅内存级 document 绑定）：`runtime-inspection.mjs` 抽取核心对（`m=_b` 与 `m=vLefie`/`/exm=_b/`），`structural-contract.mjs` 用语义/协议锚点解析提交、attestation、模型/思考与可选历史符号（历史锚点与提交锚点解耦），无需整包等价证明或源码指纹表。
3. 配套落地 `Settings → Gemini Web` 公开构建号与 2 URL/命令一键复制、`readImpl` 遇旧 `readTab` 报 `GEMINI_RUNTIME_UNSUPPORTED` 时仅退换一次只读 tab（不碰 writer）、`npm run gemini:adapt` 离线更新 `native-profiles.mjs` 以及 `npm run build:extension:fast` 单目标 Chromium 快速构建安装。
来源：[Gemini 契约](../../../../docs/gemini-web.md#automatic-compatibility-for-identifier-changes)。

## 2026-11-18：`/_/mss/` 资源路径、`_.da` 延迟注册与 `history.*` / Drafts 状态边界

1. `gemini.google.com/app` 迁移到 `https://gemini.gstatic.com/_/mss/boq-gemini-web-uiserver/_/js/k=.../m=...?wli=BardChatUi...` 后，发现器需放行该路径前缀及 `?wli=BardChatUi...` 参数，继续拒绝任意 query 与 `..` 路径。
2. 新构建开始使用 `_.ca(id)` / `_.da(id, fn)` 延迟注册，且登录态页面返回 `en.*`（按需加载数十个模块）而匿名访问返回 `en_US.*`；排查登录态兼容时直接核对浏览器实际加载的核心对（`m=_b` 与 `m=vLefie`）。
3. 后台 `invoke()` 的自动发现列表需包含 `'history.list'`、`'history.read'` 和 `'review'`；新建后台 tab（`active: false`）在 `status === 'complete'` 后仍可能短暂处于 Angular / `SignOutOptions` hydration 阶段，对首次只读探测留出短暂等待预算可避免误触发账号暂停。
4. Drafts 新建 `:g` 笔记若首次 `Send` 以 `dispatched: false`（未提交）失败，随后 `Get` / `older` 应明确提示上一笔请求未发出、尚无原生会话；当 `meta.conversationRef` 过期且存在 `nativeConversationId` 时，只读刷新可通过 `conversationId` 重新解析引用；当 `Get` 遇到已 settled 但非 `completed` / `not_attempted` 的 run 时应抛出实际错误并保留 `pending`。
5. 同日将 Gemini Web 默认模型切换为 `4 Neon / High`（`gemini-4-neon-high`、`THINKING_LEVEL_EXTENDED`）。更新 `scripts/api-server.mjs` 后若使用 macOS LaunchAgents，需按原参数重启本地服务。
来源：[Gemini 契约](../../../../docs/gemini-web.md#automatic-compatibility-for-identifier-changes)。

## 2026-11-16：并发容量需要准入、hold 与页数三方对齐

原来的三张 writer 保留上限与公共 descriptor 的单路租约、原生全局 hold 并存，
导致一笔未知请求就会阻塞其他独立问题。并发容量必须在公共准入、原生 per-request hold
与 writer 分配三个 owner 同时对齐；按稳定身份合并记录，缺租约时保留未知占用。
同一原生会话仍排他，完成页需核对文档、完整响应身份、草稿及前台状态后才可回收。

账号 notice 与 Send 的竞态需在最后一次异步 tab 查询后重验。短提交门只覆盖到
浏览器派发，不等待该文档回复，避免单个卡住的页面阻塞其他名额。改动调度或原生
日志后需对真实并发路径重新验证。
来源：[并发交付记录](../../../../docs/plans/2026-11-16-gemini-concurrency.md)。

## 2026-11-14：早期整包重命名自动兼容方案（已由 `structural-core` 取代）

早期为应付符号重命名曾实现整包 token 等价证明与 8 项入口 SHA-256 指纹表（见[历史记录](../../../../docs/plans/2026-11-14-gemini-auto-adapt.md)）。现已统一收口到单层 `structural-core` 结构锚点提取，减少维护成本并直接兼容登录态多模块构建。

## 2026-11-12：本地版本拒绝不是账号异常

初次安装只映射 `VxAhX7iBM_A.2018.O`，刷新后网站加载了 `qGl2D_iBXPk.2018.O`；
Angular view、类与字段职责发生变化。适配器在发送前报未验证版本，实际提交数为零。
早期操作者因此结束试验，误把自身兼容拒绝当成用户要求停止的网站异常。

只读检查公开脚本、真实实例和所需函数指纹后增加独立 profile，保留所有身份/提交保护。
新空白 writer 的思考档位重置为 Low；通过已检查的原生 menu setter 选择可用 High 并复核，
没有改手工页或请求体。随后一个 4 Argon / High 的真实 adapter 回合完成。
后续新版本仍按映射和自动兼容规则逐版核验；本地版本拒绝按适配器问题排查。
来源：[最初交付与后续纠正](../../../../docs/plans/2026-11-12-gemini-web.md#correction-after-the-users-runtime-check-clarification)。

## 2026-11-13—14：原生提交入口与单次效果

直接会话 service 调用会跳过输入上游门控，DOM 合成点击也会绕过完整原生提交校验。
必须复用真实输入组件已有的提交 handler，让网站保留准备、attestation、请求与原生恢复。
在准备前持久登记，在准备期间也监听意外 Send；稳定原生状态并不授权第二次调用。
生产打包会给注入函数引入外部 helper，因此需检查最终序列化函数，而不只检查源码。
来源：[原生设计与完成修正](../../../../docs/plans/2026-11-12-gemini-web.md#native-runtime-design-review)。

## 2026-11-14：续聊完成必须校验本次产出的新响应身份

两次 Argon / High 续聊观察到 success/idle，却没有本次可归属的新响应；均保持 unknown，未重发。
使用旧父 head 或按问题文本查 DOM 会误认旧答案。当前实现用提交后持久化的 produced-output proof
关联 common run、native request 与新 server turn/response；history 中缺旧 client ID 时不猜测。
success/idle 后仍缺响应的观察有明确短边界，保留 hold；MCP 等待器不能抢占活跃 writer 的恢复。

后续经 Hydrogen / Medium 完成的真实续聊与 native history 返回了相同正文和轮次，
Drafts Get 在丢失收据后也能按原 operation 找回。历史未知 run 保持独立记录。
来源：[交付与真实观察](../../../../docs/plans/2026-11-13-gap-closure.md#real-gemini-and-drafts-evidence)。

## 2026-11-14：时间来源和客户端验收分别记录

同一回答的 live 与 native-history 时间戳可能相差数秒，正文与轮次一致。
接口保留来源时间点（与官方思考耗时区分）。

扩展与 Drafts 动作各自独立部署；更新扩展后需通过 `npm run drafts:update` 或动作包
同步 Drafts 端副本。
来源：[时间与脚本证据](../../../../docs/plans/2026-11-13-gap-closure.md#real-gemini-and-drafts-evidence)。
