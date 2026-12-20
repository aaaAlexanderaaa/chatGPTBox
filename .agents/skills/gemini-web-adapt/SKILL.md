---
name: gemini-web-adapt
description: 维护本项目的 Gemini Web 原生网页适配，在官网运行时、模型或思考档位、提交、历史、续聊、恢复或输出变化影响扩展、API/MCP、Drafts 时使用。不用于 Google Gemini API 接入或其他网页供应商。
---

# Gemini Web 适配

让扩展、API/MCP 和 Drafts 通过零 `chrome.debugger` 的公开 DOM/ARIA 控件与同源 `batchexecute`（`MaZiqc` / `hNvQHb`）沿 Gemini 网页自己的输入与请求链路工作，并用本次产出的原生服务器身份确认结果。
这是仓库维护 skill，保存在 `.agents/skills/`；不新增扩展内 agent 或运行时技能。

先读 [Gemini 契约](../../../docs/gemini-web.md)、当前代码和本次故障；
产品范围、账号边界与恢复规则仍由该契约拥有。定位入口、生产包与安装验证见
[验证与代码入口](references/validation.md)。遇到相似失败再查
[已验证经验](references/lessons.md)。

## 先区分本地适配故障与网站异常

- 核对浏览器实际加载目录、当前页面 DOM/ARIA 元素（输入框、发送/停止按钮、模型选择器、思考档位子菜单、`message-content`）以及同源 `batchexecute`（`MaZiqc` / `hNvQHb`）响应。
- 严禁在 `gemini.google.com` 挂载 `chrome.debugger`：2026-12-06 真机受控 A/B 试验已证实（挂载 CDP 0/8 全部模板拒答或中断，移除 CDP 5/5 完整输出），CDP 挂载会触发 Google BotGuard/WAA 将正常提问静默降级为“我只是一个语言模型”拒答。
- 网站挑战、配额、账号不符与结果不确定分别处理。兼容调查不能绕过网站检查，不能换账号、模型或入口重发可能已提交的问题。先声明账号调用量和停止条件。
- 请求链路是页面功能/对话 → provider → 共用 engine runtime → Gemini background owner → `page-driver.mjs`（`dom-driver.mjs` 执行公开 DOM/ARIA 操作与渲染提取 + `wire-parser.mjs` 解析同源 `batchexecute`）→ 网站自己的 BotGuard 与请求发送。API 从本地网关经 `ApiServer.html` 到同一 owner；MCP 和 Drafts 是网关客户端。

## 零 CDP 公开 DOM + 同源 batchexecute 适配方法

1. **写入侧只依赖公开 DOM/ARIA，绝不挂载 `chrome.debugger`**：
   - 在 `src/services/clients/gemini-web/dom-driver.mjs` 中用公开语义锚点操作编辑器（`execCommand('insertText')` + 段落节点兜底）、发送/停止按钮、模型选择按钮和思考档位子菜单，所有导出函数必须完全自包含（无外部模块依赖、无 Babel helper），便于 `chrome.scripting.executeScript` 序列化执行。
   - Chromium/Brave 会挂起从未可见的后台 tab 的 `requestAnimationFrame` 与 WebChannel/WAA 初始化；`gemini-web-tabs.mjs` 为新 tab 设置 `autoDiscardable: false`，新建/重载 tab 只要导航已落到 `gemini.google.com/app` 即进入 DOM/会话就绪探测（不死等 `tab.status === 'complete'`/`window.onload`，避免慢子资源卡死 60 秒以上），`page-driver.mjs` 在后台打开模式菜单或发送未立即刷出请求时于窗口内短暂激活该 tab（不抢占系统窗口焦点，唤醒后先复查菜单状态再决定是否补点）并立即切回用户原 tab。
   - 不嗅探或调用 Angular/NgRx 混淆内部字段，不重建 Google 聊天请求、不搬运 cookie 或伪造 BotGuard，也不挂载 `chrome.debugger`。
2. **读取侧以 DOM 稳定判定 + 同源 `hNvQHb` 定稿**：
   - `extractGeminiDomResponse` 只读取 `message-content .markdown` / `message-content` / `.model-response-text`，不回退抓取整个 `model-response`（避免把“Searching the web”或思考进度条误当正文）；同时通过 Stop / `Answer now` / 加载指示器判定生成状态，并透传页面错误条与挑战弹窗实现快速失败。
   - 生成结束且正文稳定 2.5 秒后，`page-driver.mjs` 调用同源 `hNvQHb`（若服务端落盘略滞后则 800ms 后重试一次）回填权威 `serverTurnId`、`responseId`、`responseTimestamp` 与服务端原始 Markdown；若 `hNvQHb` 暂不可用则直接返回稳定 DOM Markdown，绝不重发。
3. **模型与思考档位**：
   - 支持从 `Check Gemini page` 通过纯 DOM 菜单点击自动探测账号可用模型（`4 Neon`、`4 Carbon`、`4 Hydrogen`、`Helium`、`Auto`）并写入 `geminiWebAccountModels`（目录定义在 `src/config/gemini-web.mjs`）。
   - 调用方指定模型或 `thinkingEffort`（`low` / `medium` / `high`）时，通过纯 DOM 点击模式选择器和思考档位子菜单并复验结果；账号不可用时发送前拒绝，不静默降级。
4. **历史读取**：
   - 在独立只读 tab 中使用同源 `batchexecute` RPC（`MaZiqc` 列表、`hNvQHb` 详情，读取公开 `window.WIZ_global_data` 的 `SNlM0e` / `cfb2h` / `FdrFJe`）。

## 提交、结果与恢复的不变量

- Background 是持久提交记录和 hold 的唯一 owner。持久化确认在准备前；worker 重启、页面丢失、静默中断或超时都不能让旧问题重新发送。
- `prepare` 与 `send` 均在点击 Send 前复核 `user-query` 计数、草稿内容与停止按钮状态；若发现意外外部提交立即阻断本次点击并保留 hold。
- 保留 3 个独立并发名额、同会话排他和独立只读通道；每次发送前校验 `GEMINI_ALREADY_INVOKED`，严格最多点击一次 Send。
- 精确恢复依赖提交后持久化的 server turn（`r_...`）与 response ID（`rc_...`）；父 head 仅作续聊输入。
- 完整结果在异步 journal 清理前同步发布，Stop 与完成只有一个终态 owner；Stop 通过 DOM 点击停止按钮一次，未知远端结果仍保留 hold。
- 自动回收已完成 tab 只允许关闭带有已确认 `serverTurnId` + `responseId` 且文档/会话/轮次均未变化的隐藏空闲 tab；未核验 `serverTurnId` 的 tab 留给用户手动处理。

## 验证与交付

用受控回归测试覆盖 `wire-parser`（`StreamGenerate`、`processSession`、`MaZiqc`、`hNvQHb`）、`page-driver`（纯 DOM 模型/思考切换、后台唤醒脉冲、DOM 稳定 + `hNvQHb` 回填、限流与静默中断快速失败、外部提交拦截、at-most-once、Stop）以及 `gemini-web-service` 全部安全与并发不变量。
生产包构建后，确认 `build/chromium/manifest.json` 与 `build/firefox/manifest.json` 均不含 `"debugger"` 权限，并确认 `dom-driver.mjs` 在最终 `background.js` 中序列化自包含。

真实试验从只读 `Check Gemini page` 和历史读取开始，在获得用户明确授权后再执行真实账号发送。报告源码、测试、构建、本机扩展安装/Reload、网关和真机验证状态。原始会话、账号标签、抓包与日志留在 Git 外。
