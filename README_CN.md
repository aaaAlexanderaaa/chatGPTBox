<p align="center">
  <img src="./src/logo.png" alt="ChatGPTBox logo" width="128" height="128" />
</p>

<h1 align="center">ChatGPTBox</h1>

<div align="center">

个人优先、源码公开的 Chromium MV3 浏览器 AI 助手：页内 3 秒微层、Chrome 侧边栏深度工作台、一屏弹窗控制与健康灯中枢、本地隐私脱敏与本地 API / MCP 网关。

[![license][license-image]][license-url]
[![release][release-image]][release-url]

[English](./README.md) &nbsp;&nbsp;|&nbsp;&nbsp; 中文

[功能](#功能) &nbsp;&nbsp;|&nbsp;&nbsp; [截图](#截图) &nbsp;&nbsp;|&nbsp;&nbsp; [安装](#安装) &nbsp;&nbsp;|&nbsp;&nbsp; [使用](#使用) &nbsp;&nbsp;|&nbsp;&nbsp; [配置](#配置) &nbsp;&nbsp;|&nbsp;&nbsp; [开发](#开发) &nbsp;&nbsp;|&nbsp;&nbsp; [API 服务桥接](#api-服务桥接) &nbsp;&nbsp;|&nbsp;&nbsp; [更新日志](#更新日志) &nbsp;&nbsp;|&nbsp;&nbsp; [致谢](#致谢)

</div>

## 功能

- **三正交工作面**：
  - **页内 3 秒微层**（`content-script.js <= 80 KiB`，零宿主 CSS，Shadow DOM 配合 `popover="manual"` 顶层挂载）：划词轻量胶囊（支持一键静音当前站）、全局命令条（`Alt+K`，按物理焦点自动推断范围与快/深轨）、`InlineBubble` 流式回答、词/汉字级 Diff 改写预览、空白输入框起草、自动高亮与悬停边注、可选网页长草稿防丢失保护，以及 ChatGPT 官网增强栏（`chatgpt.com` 草稿改写、默认模型锁定与本地粘贴检查）。参见[使用说明](./docs/browser-assistant.md)。
  - **Chrome 侧边栏（`Alt+Shift+S`，唯一深度工作台）**：多轮对话、Readability + Turndown 正文提取（含 GitHub 讨论与 YouTube 字幕）、DOM 点选区块、可黑框涂抹的可见区域截图、图片粘贴/上传（最多 4 张）、MV3 沙盒隔离离线 PDF 解析（`PdfSandbox.html` + `pdfjs-dist` + 中日韩字库）、手动勾选 2–5 个多标签汇总、间接提示词注入数据边界封装（`<untrusted_web_context>`）、后台任务接管与本页历史会话。
  - **工具栏弹窗（3 秒控制与环境健康灯中枢）**：单屏零闪烁控制中心（不内嵌聊天页签），提供 4 个主入口（`侧边栏`、`命令条`、`框选截图`、`点选区块`）、当前站点静音/粘贴脱敏/历史条、**3 枚可点击环境健康灯**（Bridge / Drafts 标签页状态；快/深引擎清晰区分真正的红色聊天阻断如 `Gemini paused` / `No engine` 与琥珀色 `warn` 历史同步 HTTP 429 限流锁 `ChatGPT sync paused` / `Gemini sync paused` / `History sync paused`——直达 `数据、历史与诊断` 解锁且明确提示正常聊天仍可用，同时包含缺失密钥、登录/检查、`Grok Web disabled` 与 ChatGPT Web 健康告警；以及隐私防护），以及紧凑常用控件。
- **侧边栏 3 个零积灰下游出口**：通过侧边栏 **导出 / 发送** 一键导出或发送 **调研资料包**（带 YAML frontmatter 的 Markdown 复制/下载）、**Drafts 阅读卡片**（`drafts://x-callback-url/create`，超长自动剪贴板回退，并可在 `设置 → 数据、历史与诊断` 配置可选的阅读卡片 Webhook），以及 **信源候选**（自动清理追踪参数的规范链接 TOML/JSON，并可在 `设置 → 数据、历史与诊断` 配置可选的信源候选收件箱 Webhook）。
- **个人同步包（Personal Sync Pack）**：通过 `npm run pack:personal` 将本地技能 Markdown（`*.md` / `SKILL.md`）与脱敏规则打包为无密钥同步包（`chatgptbox.personal-sync-pack` v1），在 `数据、历史与诊断` 中幂等导入导出，绝不触碰 API 密钥、令牌或站点开关。
- **本地历史库（ChatGPT Web 与 Gemini Web）**：在 `设置 → 数据、历史与诊断` 提供可选的本地历史同步、多页正文补全、检索/预览/Markdown 与 JSON 导出，以及 16 MiB 流式分卷备份。Gemini Web 历史库复用唯一专用 `readTab`（不与 3 并发写槽位竞争），按 `1–20` RPM 抖动限速并支持空闲退让，按时间顺序水合至多 50 页 `hNvQHb` 并诚实标记 `complete`/`partial`，区分 HTTP 429 安全锁与非 429 `accountPause`，导出 `chatgptbox.gemini-web-history` v1 分卷时严格剥离账号指纹与令牌。
- **全站本地隐私脱敏**：支持按站点开启 MV3 `document_start` 本地粘贴脱敏，在页内助手与侧边栏统一执行外发提示词脱敏（提醒 / 自动脱敏 / 敏感时改用本地 Ollama），并在侧边栏提供仅存内存的非密钥占位符本地还原显示。
- **活跃引擎与语言**：**ChatGPT Web**（默认，无需 API Key）、**Gemini Web** 与 **Grok Web**（在 `设置 → 引擎与 API → Web Engines` 按需启用），以及自定义 OpenAI 兼容预设（完整支持现代流式推理模型）、Anthropic、Ollama、Completions 和 Azure 提供商。界面语言内置 `en`、`zh-hans`、`zh-hant`。
- **本地 API 服务桥接、MCP 服务与 Drafts 动作**：本地 OpenAI 兼容网关（支持 ChatGPT Web、Gemini Web 与 Grok Web）、MCP 服务（`ask_chatgpt`、`ask_gemini`、`ask_engine`、`get_engine_run`）、macOS 登录自启管理（`npm run services`），以及统一支持 ChatGPT 和 Gemini（`:c ` / `:g ` 前缀）的 Drafts 动作。
- **Markdown 渲染**：增量分块渲染，支持代码块、语法高亮、表格一键复制 CSV/Markdown 与 KaTeX 公式。

## 截图

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_options_page.webp" alt="设置页面（浅色）" /><br />
      <b>设置页面（浅色模式）</b><br />
      <sub>Daylight Cool Fog 浅色设置中心，采用 4 个左侧导航分组</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_darkmode.webp" alt="设置页面（深色）" /><br />
      <b>设置页面（深色模式）</b><br />
      <sub>分层深色表面，支持按明暗主题独立选择强调色</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_popup_window.webp" alt="工具栏弹窗中枢" /><br />
      <b>工具栏弹窗中枢</b><br />
      <sub>单屏 3 秒控制中心：一键入口、当前站点控制、环境健康灯与紧凑快捷设置</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_context_menu.webp" alt="右键菜单" /><br />
      <b>右键菜单</b><br />
      <sub>覆盖网页、选文、输入框与图片的快捷操作</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_independent_panel.webp" alt="Chrome 侧边栏工作台" /><br />
      <b>Chrome 侧边栏工作台</b><br />
      <sub>深度对话工作台：多标签与沙盒 PDF 阅读、本页历史、任务箱与 3 个下游出口</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_features_tab.webp" alt="站点与增强" /><br />
      <b>站点与增强</b><br />
      <sub>ChatGPT 官网增强（草稿改写、默认模型锁定）、静音站点、按站点引擎覆盖与自定义提取规则</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_modules_tab.webp" alt="引擎与 API" /><br />
      <b>引擎与 API</b><br />
      <sub>配置自定义 API 提供商、ChatGPT Web、Gemini Web 与 Grok Web</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_functions_tab.webp" alt="功能库" /><br />
      <b>功能库</b><br />
      <sub>统一管理可复用的网页、划词与改写功能，共享给所有入口</sub>
    </td>
  </tr>
</table>

## 安装

这是一个**个人优先、源码公开**的 Chromium Manifest V3 扩展分支，未在官方浏览器扩展商店上架。

请从 [GitHub Releases](https://github.com/aaaAlexanderaaa/chatGPTBox/releases) 下载 `chromium.zip`，或从源码构建：

```bash
npm ci
npm run dev        # 开发构建 → build/chromium/
npm run build      # 生产构建 → build/chromium.zip
npm run build:extension # 生产构建并更新 ../browser-extensions/chatgptbox/
```

本地更新时运行 `npm run build:extension` 即可。脚本以项目位置为基准定位目标目录，构建成功后才替换 Chromium 扩展文件，并清除旧版本遗留文件。首次加载请选择 `../browser-extensions/chatgptbox/`；后续更新只需在浏览器扩展管理页点击 ChatGPTBox 的重新加载按钮。目标目录由脚本管理，请勿在其中存放个人文件。

加载扩展：

- **基于 Chromium 的浏览器（Chrome / Brave / Edge）**：在 `chrome://extensions` 启用开发者模式，将 `build/chromium/` 作为未打包的扩展加载。

## 使用

- 打开全局命令条：<kbd>Alt</kbd>+<kbd>K</kbd>（或点击工具栏弹窗中的 `命令条`，可在浏览器快捷键中自定义）。
- 打开页面感知 Chrome 侧边栏：<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>（或点击工具栏弹窗中的 `侧边栏`）。
- 摘要页面：<kbd>Alt</kbd>+<kbd>B</kbd>（通过快捷键或右键菜单）。
- 在网页上选中文本即可弹出 Shadow DOM 划词胶囊（支持一键静音当前站点）。
- 点击扩展图标打开单屏控制与环境健康灯中枢（4 个主入口、当前站点控制、Bridge / 引擎 / 隐私健康灯与常用设置）。点击 `完整设置` 进入完整配置工作区。
- 在 Chrome 侧边栏中点击 **导出 / 发送**，可直接复制或发送调研资料包、Drafts 阅读卡片或信源候选条目。
- 运行 `npm run pack:personal -- --skills-dir <dir> --redaction <file> --out sync-pack.json` 生成个人同步包，并在 `网关与数据 -> 数据、历史与诊断` 中导入。

## 配置

从工具栏弹窗的 `完整设置` 或扩展选项页面打开设置界面。

- 工具栏弹出窗口是单屏控制与健康灯中枢：一键唤起侧边栏/命令条/框选截图/点选区块、当前站点静音与脱敏开关、3 枚可点击环境健康灯（Bridge / Drafts、快/深引擎区分聊天阻断与琥珀色历史同步 429 告警及 ChatGPT Web 健康告警、隐私防护），以及主题、语言（`en`、`zh-hans`、`zh-hant`）、划词触发方式与快/深引擎选择。
- 完整设置左侧为 4 个导航分组（8 个核心页面，外加已启用网页引擎的动态子页），支持全局搜索（`⌘K`）、`已修改` 筛选按钮与 `@modified` 搜索筛选：

完整设置工作区的主要区域：

- **工作区（Workspace）**：`通用与快捷键`（语言、快捷键、划词触发）、`外观与交互`（主题、强调色、代码配色、发送键与阅读舒适度）和 `功能`（内置与自定义网页、划词和改写功能）。
- **引擎（Engines）**：`引擎与 API`（自定义 OpenAI 兼容预设与 API 提供商、网页引擎开关与快/深双轨路由），以及已启用网页引擎的动态子页（`ChatGPT Web`、`Gemini Web`、`Grok Web`）。
- **站点与隐私（Sites & Privacy）**：`隐私与脱敏`（4 层本地粘贴检查、统一外发脱敏与实时测试沙盒）和 `站点与增强`（ChatGPT 官网增强、静音站点、按站点覆盖引擎与自定义正文提取规则）。
- **网关与数据（Gateway & Data）**：`本地 API 与 MCP`（API 服务桥接、引擎外部访问开关与近期运行）和 `数据、历史与诊断`（默认脱敏密钥的配置导出/导入、Personal Sync Pack 导入/导出、可选个人出口 Webhook、ChatGPT Web 与 Gemini Web 历史库/同步/备份、诊断与安全重置）。

提供商说明：

- 添加 OpenAI 兼容提供商时 URL 填到 `/v1`。从 `{base}/models` 拉取模型，或手填模型 id。
- **Ollama**、**Anthropic**、**Azure**、**Completions** 是自定义提供商的格式，不是厂商卡片。

## 文档

- [文档入口](docs/README.md)：查找当前产品、接口、架构与历史记录的维护位置。
- [网页功能说明](docs/browser-assistant.md)：阅读、标注、输入改写与功能复用。
- [项目架构](ARCHITECTURE.md)：浏览器、模型连接、模块与本地服务的边界。
- [贡献指南](CONTRIBUTING.md)：支持的 Node 版本、安装、命令、构建与验证。

## 开发

按[贡献指南](CONTRIBUTING.md)准备运行环境后，执行 `npm ci` 和 `npm run dev`。
开发产物位于 `build/chromium/`；生产归档（`build/chromium.zip`）和浏览器加载方式也由
贡献指南维护。修改文档后运行 `npm run docs:check`。

## API 服务桥接

ChatGPTBox 包含一个本地 OpenAI 兼容网关，通过扩展代理 ChatGPT Web、Gemini Web 与 Grok Web：

- 在扩展中打开 `网关与数据 -> 本地 API 与 MCP -> 打开桥接控制台`。
- 在该页面开启 `启用 API 服务桥接`。
- 使用 `npm run api-server` 启动本地服务器。
- 将 `~/.chatgptbox/gateway-api-token` 中的 API token 配置为 HTTP 客户端的 API key。
- 使用网关时保持 API 服务页面处于打开状态。
- 确保已登录 [chatgpt.com](https://chatgpt.com)。
- 默认发送请求到 `http://127.0.0.1:18080/v1/chat/completions`。

如需手动打开页面，也可以在扩展 Service Worker 控制台中运行：

```js
chrome.tabs.create({ url: chrome.runtime.getURL('ApiServer.html') })
```

桥接工作原理：

- 客户端向 [`scripts/api-server.mjs`](./scripts/api-server.mjs) 中的本地 Node.js 网关发送 HTTP 请求。
- 网关通过 WebSocket 将请求转发到 [`src/pages/ApiServer/App.jsx`](./src/pages/ApiServer/App.jsx) 中的扩展页面。
- 该页面要求扩展后台通过所选网页引擎发送请求。
- 响应以 OpenAI 兼容格式流式传回客户端，或通过 `/engines/:engineId/runs` 与 `/runs/:runId` 跟踪。

支持的端点：

- `POST /v1/chat/completions`、`GET /v1/models`
- `GET /engines`、`GET /engines/:engineId/models`、`POST /engines/:engineId/runs`
- `GET /runs/:runId`、`POST /runs/:runId/recover`、`POST /runs/:runId/cancel`、`POST /runs/:runId/release`
- `GET /engines/:engineId/conversations`、`GET /engines/:engineId/conversations/:ref`
- `GET /status`、`GET /health`
- ChatGPT 与 Grok 兼容端点（`/chatgpt/conversations*`、`/grok/conversations*`）

MCP 客户端还需启动 `npm run mcp-server`（或用 `npm run services -- install` 安装 macOS 登录自启服务），使用 Streamable HTTP 地址 `http://127.0.0.1:18081/mcp` 和 `~/.chatgptbox/mcp-token` 中的 Bearer token。MCP 服务暴露 `ask_chatgpt`、`ask_gemini`、`ask_engine`（支持 `chatgptweb`、`geminiweb`、`grokweb`）和 `get_engine_run`，等待最终答案且不重发不确定的写请求。详见 [`docs/mcp-server.md`](./docs/mcp-server.md)。

网关配置：

- CLI 参数：`--port`、`--host`、`--timeout-seconds`、`--thinking-timeout-seconds`
- 环境变量：`CHATGPT_GATEWAY_PORT`、`CHATGPT_GATEWAY_HOST`、`CHATGPT_GATEWAY_TIMEOUT_SECONDS`、`CHATGPT_GATEWAY_THINKING_TIMEOUT_SECONDS`
- 扩展设置：`保留 API 服务聊天到 ChatGPT 历史`、`API 请求超时（秒）`、`思考请求超时（秒）`

默认健康检查端点为 `http://127.0.0.1:18080/health`。

对话 API 说明：

- `GET /chatgpt/conversations` 只读取本地缓存的 ChatGPT Web 对话列表。添加 `force_sync=true` 可先请求一次受 RPM 限制的完整列表同步；必须先在扩展设置中启用 ChatGPT 历史同步。
- 完整列表同步会逐页立即保存，不会预下载每个会话的正文。自动同步默认关闭；启用后每次只获取最新 100 个会话。
- 自动及批量历史请求受设置中的 RPM 限制。收到 HTTP 429 后会停止并锁定所有自动历史任务，直到用户检查设置并手动解除锁定。
- `GET /chatgpt/conversations/:id` 返回标准化的对话快照。添加 `think=true` 可包含推理相关节点，`force_refresh=true` 可立即获取最新快照。
- `POST /chatgpt/conversations`、`POST /chatgpt/conversations/:id/messages` 与 `POST /engines/:engineId/runs` 支持可选的 `Idempotency-Key` 请求头用于客户端去重；Drafts 动作会在发送前自动生成并保存该键。
- `POST /chatgpt/conversations/:id/messages` 向现有 ChatGPT 对话发送后续消息并返回确认；可通过本地轮次状态接口等待最终答案。
- `POST /chatgpt/conversations/:id/refresh` 刷新对话，可选择恢复待处理的助手输出。
- `/grok/conversations*` 经由独立 `grok.com` 代理页（`grok-proxy.js`，无本地缓存）提供实时读取，以及带 `Idempotency-Key` 与 48 MiB HTTP `413` JSON 体积拒绝的最多一次写入。
- Gemini Web 历史同步、多页正文补全与 16 MiB 分卷备份位于 `设置 → 数据、历史与诊断 → Gemini Web History Library & Sync`（复用单一 `readTab`、`1–20` RPM 限速，触发 HTTP 429 安全锁后不影响正常对话）。

完整 API 服务文档：[`docs/api-server.md`](./docs/api-server.md)

## 架构说明

扩展没有托管的项目后端或数据库。可选的本地 Node.js 进程提供 API 网关与
MCP 服务。运行边界见[项目架构](ARCHITECTURE.md)，提供商适配与客户端布局见
[services 说明](src/services/README.md)。

## 隐私

ChatGPTBox 运行在浏览器中，也可配合本地网关和 MCP 进程使用。网络请求使用
您配置的提供商和网页引擎登录会话。用户操作、已启用的历史同步及已确认轮次
的恢复检查均可能产生请求；后台行为见[缓存](docs/cache-lifecycle.md)与
[网关](docs/api-server.md)说明。含凭据的配置导出和诊断抓包应保存在私有位置。

## 更新日志

### 尚未发布

- **恢复 Grok Web 为第三活跃网页引擎**：可在 `设置 → 引擎与 API → Web Engines` 按需启用并展示动态 `Grok Web` 子页，配备独立 `grok-proxy.js`（`https://grok.com/*`）、仅限扩展页发起的只读账号/模型探测（`GrokWebProbe`），以及完整的本地网关与 MCP 路由（`/engines/grokweb/*`、`/grok/conversations*` 与 MCP `ask_engine`），补齐 v6 HTTP `413` JSON 体积拒绝与严格发送方信任校验；DeepSeek Harness、Firefox MV2、旧悬浮/搜索引擎卡片与 10 种非核心语言包继续保持退役状态。
- **新增 Gemini Web 本地历史库、同步、多页正文补全与分卷导出**：在 `设置 → 数据、历史与诊断 → Gemini Web History Library & Sync` 按需启用，复用唯一的专用 `readTab` 与 `exclusiveRead` 串行锁（`MaZiqc` 置顶+普通列表同步，`hNvQHb` 按时间顺序水合至多 50 页/会话、按 `nativeTurnId` 去重并诚实标记 `complete`/`partial`），绝不与 Gemini 的 3 并发写槽位竞争；内置共享纯限速策略（`1–20` RPM 默认 `6`、空闲退让）、独立区分 HTTP 429 安全锁（需手动解锁）与非 429 `accountPause`、连续 5 次失败熔断、16 MiB 流式分卷 JSON 备份与非破坏性幂等合并导入（`chatgptbox.gemini-web-history` v1，零 `accountSalt`/`accountFingerprint`），以及内嵌 `GeminiHistoryBrowser`（搜索、筛选、预览、单会话刷新、复制/下载带 YAML frontmatter 的 Markdown 与 JSON）。
- **澄清工具栏弹窗环境健康灯语义**：将 ChatGPT Web 与 Gemini Web 的历史同步 HTTP 429 安全锁收口为琥珀色 `warn` 徽章（`ChatGPT sync paused`、`Gemini sync paused`、`History sync paused`），点击直达 `数据、历史与诊断` 解锁并明确提示正常聊天仍可用；红色 `danger` 严格留给引擎级聊天阻断（`Gemini paused`、`No engine`），并为选中已关闭 Grok Web 的轨道新增 `Grok Web disabled` 提示。

### v6.0.0

- 收敛至 v6 个人前哨 Chromium MV3 架构与三正交工作面（页内 `<= 80 KiB` `popover="manual"` Shadow DOM 微层与单源预置目录、Chrome 侧边栏唯一深度工作台、一屏工具栏弹窗控制与环境健康灯中枢），退役旧悬浮对话窗、弹窗聊天页签、17 个搜索引擎注入卡片、Firefox MV2、DeepSeek Harness、Grok Web 与 10 种非核心语言包。
- 加固 L1 现代推理模型 API、后台助手任务服务（严格发送方校验、20 秒 MV3 保活、不完整流契约）、流式字节上限与 SSRF 校验、全站粘贴脱敏同步及本地网关 WebSocket / 413 / 账本淘汰可靠性；新增确定性属性守卫与 Direction A Token 一致性检查，并按职责拆分 Privacy、ApiServer 与 ConversationCard 模块。
- 新增无密钥 Personal Sync Pack（`npm run pack:personal`）、侧边栏 3 个零积灰出口（Research Context Packet、Drafts Reading Card / 可选 Webhook、Source Candidate Capture / 可选 Inbox Webhook）、MV3 沙盒隔离离线 PDF 解析（`PdfSandbox.html`）、间接提示词注入数据边界（`<untrusted_web_context>`）以及 ChatGPT Web PoW 摩擦与静默模型降级可观测告警。

### v5.1.3

- 重构全站浏览器助手与本地隐私脱敏流程：以 Shadow DOM 隔离划词轻量胶囊（支持一键静音当前站）、全局命令条（`Alt+K`）、工具栏弹窗中枢、完整右键菜单与页面感知 Chrome 侧边栏（`Alt+Shift+S`）；新增 Readability + Turndown Markdown 提取、DOM 点选区块、可黑框涂抹的可见区域截图、图片粘贴/附带（最多 4 张）、离线 PDF 解析（`pdfjs-dist` + 中日韩 CMap）、2–5 标签页多页综合、按词/字对比改写预览、空白输入框起草、悬停原文标注、长草稿防丢失保护、快/深双轨引擎路由、后台任务接力、内联错误恢复，以及全站本地脱敏（多 AI 站点 MV3 粘贴检查、含本地 Ollama 回退的统一外发脱敏、侧边栏仅存内存的占位符本地还原）。
- 在本地 MCP 服务中新增 `ask_gemini` 工具（与 `ask_chatgpt`、`ask_engine`、`get_engine_run` 并列），在 4 并发总上限内强制 Gemini 最多 3 并发且不排队。
- 更新 ChatGPT Web 默认模型锁定与模型目录以适配 2026 合并版统一模型选择器（兼容分段 trigger/header 文本、`Older models` 子菜单与 `Max`/`Pro` 档位顺序），并新增 `GPT-6.3 Astra` 与 `GPT-6.2 Thinking` Work 模型条目。
- 扩展 Gemini Web 模型支持并加固后台标签页可靠性：在模型目录与协议解析中新增 `Helium`（`gemini-helium` 及别名）；新建与重载的写/历史标签页在导航落到 `gemini.google.com/app` 后直接校验 DOM/会话就绪而不再死等 `tab.status === 'complete'`（`window.onload`）；避免唤醒隐藏标签页打开模式菜单时二次点击误关（控件消失时提前退出）；前置 `document.readyState === 'loading'` 检查并避免未水合的账号徽章文本误报切号暂停；隔离历史页重载前旧文档返回的 401/403，防止残留内存级账号暂停锁死后续发送。

### v5.1.2

- 新增 ChatGPT Web 认证过期与运行时失配的发送前自动恢复：发送前校验本地缓存与 MAIN 快照中的 JWT `exp`，在只读历史、模型列表与长任务轮询路径上合并执行 `cache: 'no-store'` 的 `/api/auth/session` 刷新；在发送前令牌过期或 `CHATGPT_WEB_RUNTIME_UNSUPPORTED` / 校验初始化失败时自动重载空闲的 `?chatgptbox_proxy=1` 代理标签页一次；同账号发送前静默令牌/代际轮换（`CHATGPT_WEB_TOKEN_ROTATED`）自动重取一次新快照，真实切号/切空间（`BINDING_CHANGED`）与可能已发出的写请求仍严格中断不重放。
- 新增 Gemini Web 后台标签页多项自动恢复：在隐藏的扩展专用写标签页自动清理 Gemini 跨标签恢复的纯文本草稿，并在 MAIN 内备份与还原已验证的 `localStorage` 草稿键（不触碰前台激活页、用户自有页、生成中页面或附件）；后台慢加载等待放宽至 12 秒并支持超过 2 秒短暂唤醒一次，仅在页面可见登录按钮时才锁定 `accountPause`；复用的 `readTab` 遇到令牌失效或 401/403 时原地重载并重试一次再决定是否暂停；达到 3 标签上限时新增只读 `history.read` 补齐回收与未占槽空白标签回收；思考档位子菜单受后台节流时自动短暂唤醒一次；设置页「检查 Gemini 页面」在用户标签仅含纯文本草稿时仍可完成模型探测与就绪检查。
- 加固代理页、桥接页、Grok Web 与通用引擎运行时的自愈能力：为 ChatGPT/Grok 代理页、Gemini `readTab` 与 `ApiServer.html` 设置 `autoDiscardable: false` 并在被浏览器休眠丢弃时自动重载唤醒；扩展重载/更新后自动刷新已打开的 `ApiServer.html` 桥接页，浏览器启动时自动唤醒休眠桥接页；通用引擎在返回 `ENGINE_BUSY` 前自动对已结束且带 `nativeRef` 的阻塞 run 执行一次只读 `recover()` 释放已完成槽位；加固 Grok 代理冷启动等待、`grok-proxy.js` 回执与 `undefined` 自动补注、发送前 401/登录失败空闲重载一次，并修复已取消请求 tombstone 影响空闲判定的问题。

### v5.1.1

- 将 `<all_urls>` 静态内容脚本拆分为轻量、零 CSS 的触发壳（`content-script.js`），仅在划词、触发菜单/快捷键、点击草稿改写或访问已启用的站点适配时按需注入完整页面 UI 与样式（`shared.js`、`content-script-ui.js`、`shared.css`、`content-script.css`），显著降低普通浏览标签页的启动耗时与常驻内存。
- 将 `chatgpt-proxy.js` 改为仅按需动态注入到专用 `?chatgptbox_proxy=1` 代理标签页，不再随普通 `chatgpt.com` 浏览页加载，减少日常聊天页面的代理内存占用与多余会话请求；加固冷启动代理页等待（忽略 `about:blank` 与已关闭页）、并发注入去重、注入前实时 URL 校验、连接超时保护（已受理请求不误判为未发送）、401 失效令牌清理、跳转登录恢复，以及设置页「刷新模型」的引擎调用、代理回退与空结果保护。
- 加固 ChatGPT 官网增强（本地粘贴检查、草稿改写与默认模型锁定）：消除多增强共存时的锚点重排循环，过滤回答流式输出引起的无关 DOM 监听唤醒，修复 BFCache（`pagehide`/`pageshow`）返回后控制器与主题监听失效的问题，修复模型锁定重试退避被旁路及跨项目新建对话未重置状态的问题，并保持 `native-chatgpt-ui.js` 轻量化。
- 优化流式渲染与全局配置读取：在 ChatGPT Web、Gemini Web 与 Grok Web 上统一按 64ms 合并流式界面更新（去除逐 token 重复转发的会话消息，并在流式阶段跳过高开销的代码高亮与公式排版），为 `getUserConfig()` 增加单次 IPC 合并读取与克隆隔离缓存，为对话卡片端口断开补充有上限的重连退避，并跨内容脚本包统一页面卸载清理。

### v5.1.0

- 重构设置中心为 4 组左侧导航（工作区、引擎、站点与隐私、网关与数据）共 8 个聚焦页面及启用引擎动态子页，新增全局 `⌘K` 实时搜索与区块直达、已修改项筛选（`已修改`）、带实时摘要的折叠高级抽屉、`<760px` 窄屏抽屉导航，并将桥接/外部访问收敛至「本地 API 与 MCP」、将备份/历史同步/诊断/安全重置收敛至「数据、历史与诊断」（与已打开的 `ApiServer.html` 桥接页实时双向同步）。
- 升级本地粘贴脱敏为 4 层 AI 友好脱敏工作台（「隐私与脱敏」）：内置三大可勾选检测包（密钥与令牌、含身份证/银行卡校验位验证的个人身份信息、内网地址与主机名）、免正则转义且最长优先匹配的「词表与别名」、支持 `原文 => [别名]` 行列表 / YAML / JSON / Markdown 代码块及一键复制安全 AI 提示词的「批量配置（适配 AI）」、不落盘的「实时测试沙盒」，以及支持手动微调候选文本并执行有效密钥复扫的粘贴审查窗口。
- 优化原生粘贴脱敏体验：扩展支持 ChatGPT Projects（`/g/g-p-.../project` 与 `/g/g-p-.../c/...`），无命中富文本默认静默去格式按纯文本插入（可切换为始终弹窗审查），支持在 5,000–200,000 字符间配置扫描上限，并采用页面级递增占位符（`[EMAIL_1]`）。
- 补齐一批高频低垂配置项：实时展示浏览器快捷键、发送消息快捷键（`Enter` / `Cmd+Enter`）、悬浮窗默认宽高与自动跟随滚动阈值、常用 API 提供方预设（OpenAI / Anthropic / DeepSeek / OpenRouter / Groq / SiliconFlow / Ollama）及 Ollama 保活时长与分页模型检索、Gemini 网页默认思考深度、Grok 网页手动只读账号/模型探测、功能库材料范围筛选/排序/可点击插入模板变量、分组站点规则与按需单站模型覆盖、页面正文提取字符上限（`pageContextMaxChars`）、协议自动检查开关、Popup 当前站点快捷开关，以及默认脱去 API 密钥的按模块配置导出/导入（保留本地密钥）与安全重置。
- 补全简体中文与繁体中文界面翻译，并为 100+ 词表、正则、模型与站点列表统一增加顶部固定工具栏、关键词/状态筛选、单行高密度排版、限高滚动容器与 40/50 条分页展开。

### v5.0.1

- 修复 ChatGPT 默认模型锁定（`锁定 chatgpt.com 默认模型`）在 2026 统一模型选择器下被锁死在 `6 Medium` 的问题：移除 `document_start` 的 `?model=` URL 注入脚本与 `?model=` 跳转回退（ChatGPT 2026 会把 `/?model=` 视为固定 Medium 覆盖并拒收后续切换），并在扩展启动时主动注销历史残留的 `chatgptbox-native-model-lock` 持久化 MV3 动态脚本。
- 完善 2026 统一选择器驱动与状态机边界：菜单打开期间优先读取实时菜单头与 `[role="status"]` 避免滞后属性导致滑块越界到 `Pro`，提交后复核闭合状态防止回弹误报已锁定，成功路径避免误发 `Escape` 取消提交，`跟随模型默认` 在已处于思考档位时不强行降回 `Medium`，运行中也可即时让位给用户手动切换，并兼容 2026 侧边栏 `<button>New chat</button>` 重置手动暂停态。

### v5.0.0

- 重写 Gemini Web 适配为零 `chrome.debugger` 的公开 DOM/ARIA 操控 + 同源 `batchexecute`（`MaZiqc` / `hNvQHb`）方案，下线 Closure AST / `structural-core` 混淆符号嗅探并彻底避免 `chrome.debugger` 触发 Google BotGuard 将正常提问降级为“语言模型”模板拒答；新增账号可用模型自动探测（`Auto`、`4 Hydrogen`、`4 Neon`、`4 Carbon`）、纯 DOM 模型与思考档位切换（`low` / `medium` / `high`）、后台新标签页短暂唤醒刷出、干净 Markdown 输出，以及一键恢复、按运行释放、重新绑定账号与清理空闲标签页。
- 更新 ChatGPT Web 运行时发现（适配新版 `codex-webview` rspack 构建与更大模块扫描范围），并将默认模型锁定（`Lock default model on chatgpt.com`）升级支持 2026 统一模型选择器（常规档位、Thinking Power 滑块与 Instant 回退），同时保留身份、取消与单次发送检查；独立 ChatGPT 代理脚本自行初始化进度和错误翻译。
- 修复 Gemini 账号暂停恢复，清理或重新绑定账号时保留活跃、已编辑或已变化的标签页。完成后若存储清理失败，单任务释放可清除残留占用并保留已验证结果。
- 简化外部引擎访问为每引擎一个总开关，新增 `POST /runs/:runId/release`，使网关写入的 `Idempotency-Key` 对临时调用可选，`npm run services` 新装默认端口对齐 18080/18081，精简 `ask_chatgpt` MCP 文本回复提示，并移除闲置的 HTTP 轮询桥接代码。
- 将 Drafts 统一为五个共享动作，支持 `:c ` / `:g ` 引擎选择、可读笔记标题、共享设置及初始化后的 `npm run drafts:update` 更新；Preview 新增离线公式、SVG 与 Mermaid 渲染。
- 修复 Drafts 首次发送丢失收据后的恢复，保留已编辑问题和未决身份。读取与新发送使用当前网关地址；未决 ChatGPT 发送保留原目标地址，换地址后先用 Get 恢复收据，再使用 Send。
- 减少 Drafts 与原生粘贴摩擦：缺失 `settings.json` 时使用默认配置、取消 Gemini 笔记的校验和编辑锁、7 天过期改为弹窗确认清理；原生粘贴对 20,000 字符内无命中纯文本直接插入，对带格式富文本、规则命中或不超过 200,000 字符的长文本打开粘贴审查，允许取消误报密钥并统一写入纯文本。
- 将 ChatGPT 与 Grok 代理脚本拆分到各自域名（`chatgpt-proxy.js`、`grok-proxy.js`），将 ECharts 拆分为仅扩展页加载的 `genui-charts.js`，将 ChatGPT 官网增强 UI 移入仅限 `chatgpt.com` 的 `native-chatgpt-ui.js`，将 `re2js` 配置导入校验移出共享存储路径，统一后台发送方信任边界与 `CONVERSATION_CHAT_PORT` 显式白名单，并消除后台动态 chunk 加载。
- 新增默认关闭的 ChatGPT 官网默认模型锁定与统一增强停靠栏（仅在 `chatgpt.com` 运行，统一承载模型锁定与草稿改写入口），并将 ChatGPT Web 外部引擎输出默认改为纯 Markdown（按需选用 `format=safe-html`）。
- 统一全端界面至 Daylight Cool Fog + Apple Blue 浅色优先设计体系（`docs/design/DESIGN.md`）：设置中心收口为 5 个固定分组（通用与外观、引擎与模型、功能、站点与集成、隐私、桥接与数据）并支持浏览器前进/后退与行内重置确认；移除设置页重复聊天预览并补充 Popup“在面板中继续”无缝承接；将浏览器助手浮层迁入 Shadow DOM 并使用显式 `px` 单位隔离宿主样式；将 Drafts HTML 预览升级为暖纸阅读版式（正文 `42rem` 栏宽）；修复 Popup、IndependentPanel、ApiServer、PasteReview 与 DSH 的输入法、无障碍及对比度缺陷（含关闭态开关对比度、窄屏设置页顶栏换行、用户提问气泡文字对比度与 Markdown/步骤列表序号）；统一迁移图标至 `lucide-react`、移除 `@primer/octicons-react`，并更新扩展主界面截图。
- 下线旧版 v1 `models.mjs`/`predicates.mjs` 模型目录，用结构化通道 `ExecutionChannel`（`src/engines/execution-sink.mjs`）替代 `FakePort` 形成严格无环的提供商路由，将 `engine-options.mjs` 下沉至 `src/config/`，并将 5 个超长单文件（`scripts/api-server.mjs`、`chatgpt-web/client.mjs`、`gemini-web-service.mjs`、`ConversationCard/index.jsx`、`content-script/styles-new.css`）按职责拆分为独立模块。
- 修复 ChatGPT Web 原生消息 UUID 映射与纯文本改写应用，新增 `npm run services` 与手动触发的 [GitHub Release 发版流程](RELEASING.md)。

**更新方式：**重新加载 ChatGPTBox 并刷新提供商页面和 API Server Bridge。更新网关/MCP 源码并重启两个 Node.js 进程，保留现有地址、端口、token 和操作记录。旧版外部操作授权受限的引擎，升级后需在 **Engines → External engine access → Allow external API access** 重新启用；此开关现在授予包括历史读取在内的全部已支持外部操作。

按 [Drafts 安装指南](docs/drafts/README.md) 成组替换 List/Get/Send/More，并更新 Preview。发送带前缀的问题前停用旧 ChatGPT/Gemini 动作；旧 Send 会把 `:g` 当作普通 ChatGPT 文本。保留凭据、设置、已有笔记和未决请求身份；已初始化的 Mac 安装以后使用 `npm run drafts:update` 更新。

### v4.3.5

- 扩展、本地 API 和 MCP 共用网页引擎接口，分别控制各引擎外部权限，持久保留运行身份；恢复不会重发结果不明的写请求。MCP 等待器只观察执行中的原运行，不与写入端争抢恢复。
- 新增 Gemini Web，使用 **4 Hydrogen / Medium**，支持原生会话列表、详情、旧轮次分页、刷新或重新打开后的会话头核对与续聊，以及按本次产出身份精确恢复。原生响应时间戳仅表示时间点，不是官方思考耗时。
- 新增四个独立的 [Gemini Drafts 动作](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.5/docs/drafts/README.md#gemini-history-requests-and-continuation)：List Conversations、Get、Send、Load Older Turns。发送前保存完整请求，丢失收据后按原 key 找回；保留未发送文本和生成历史之外的备注。
- YouTube 原有摘要与可复用网页功能共用带时间戳的字幕材料，兼容当前原生文字记录布局。每个视频重新取材、预览并冻结，保存功能只保存做法。
- 适配当前登录态 ChatGPT 富文本编辑器的本地粘贴审阅与改写入口；两项官网增强仍默认关闭。
- **已知限制：**真实 ChatGPT 改写请求返回 `400 Invalid conversation body`，请求体兼容修复、完整改写/视频 AI、原生 Drafts 导入/设备同步及 Firefox 运行验收仍待完成。此前两次 Gemini Argon 续聊仍为未知，未重发；Hydrogen 成功不能证明旧异常的原因。Grok 与 DSH 真实验收本轮暂缓。
- **更新方式：**重新加载扩展并刷新提供商页面和 API Server Bridge。网关/MCP 用户更新本地源码并重启两个 Node.js 进程，保留原有地址、端口和 token。Gemini 历史/续聊需单独授予外部权限，更新不会自动扩权。四个 Gemini 动作与原有五个 ChatGPT 动作分开导入，配置后的副本应保持私密。保留旧笔记及未决请求身份。

已通过 2,061 项本地测试、lint、文档检查及四种生产包构建。真实 Gemini 问答/历史/恢复/续聊与经过网关的 Drafts 脚本已验证，脚本检查不代表原生 Drafts 或设备验收。两个真实 YouTube 页面验证了新字幕取材及做法复用，不计为视频 AI 处理完成。

### v4.3.4

- 网页功能运行前冻结完整请求。模板需要的额外网页材料先明确列出并预览，自动入口同样遵守；请求超出预算时拒绝发送，不再静默截短。
- 从速览改为原文标注时，保留本次材料与追加要求；保存的做法包含改变后的结果形式，在新页面复用时读取新材料。GitHub 摘要与网页功能共用已加载讨论的读取入口。
- 将最终正文、过程展示和结束状态分开。停止、失败、断流或输出受限时保留部分内容，不开放正常改写采用或原文标注。跨提供商切换保留本地历史并新建远端会话；Grok 成功回答进入本地记录。
- 重试成功后才替换原完整回答。防止草稿、已保存功能和会话被迟到读写、读取失败或旧连接覆盖；重连、旧 Stop 确认和发送前拒绝保持正确状态，不自动重发。
- Drafts 控制块绑定其生成文档，阻止把列表当问题发送或猜测歧义控制；不确定的文本/照片发送沿用原 key 和完整请求恢复。网关账本满时拒绝新写入，保留保护期内旧 key；ChatGPT 缓存索引并发更新统一到后台写入。
- DSH 轻量入口新任务先明确选择工作区，历史与实时事件按身份合并，最终结果只采用已确认正文。关闭观察视图不取消任务，明确的 Stop 才请求取消共享会话。Ollama Stop 不再额外触发生成。
- **更新方式：**重新加载 ChatGPTBox，并刷新代理页和 API Server Bridge 页。网关用户还需更新本地源码并重启 Node.js 服务，保留原有地址、端口和 token。请一起替换**全部五个 [Drafts 动作](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.4/docs/drafts/README.md)**，保留网关与模型选项。歧义旧笔记和未决发送 ID 应完整保留；通过新生成的 List/Get 笔记核查原对话，不要另建发送 ID。

已通过 1,840 项本地测试、lint、文档检查、四个生产包和受控 Chromium 流程验证。原生 Drafts 导入/设备同步、真实提供商/DSH 任务及 Firefox 运行验收仍单独保留。

### v4.3.3

- 修复 ChatGPT 页面启动脚本、预加载与资源记录不再暴露运行时模块时的兼容性错误。从当前页面的公开启动清单发现候选，同时保留账号与会话校验、取消、单次发送保护及冲突模块拒绝。
- 加固本地 API 网关，避免畸形 HTTP URL、会话 ID 编码和桥接消息导致进程退出。新增有大小上限的私有进程日志，记录启动、终止信号和致命退出；结果不确定的写请求不会自动重发。
- 兼容原生客户端 widget 的 bar、line、pie、scatter 图表，保留坐标轴、区间带及说明文字。写作、地图、翻译与学习块保留可读静态内容或明确的局部回退，不执行生成代码。
- 改进扩展及 Drafts 离线预览的图表提示和曲线。降低大量历史导出及实时统计的内存占用，改进功能行内编辑、模板输入、焦点和保存状态处理。
- 更新后请重新加载 ChatGPTBox，并刷新代理页和 API Server Bridge 页。网关用户还需更新本地源码并重启 Node.js 服务，保留原有地址、端口和 token。新图表需导入更新后的 [Drafts Preview HTML 或 Action](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.3/docs/drafts/README.md#html-preview)，再运行 Get；Get/Send 脚本无需更换。

### v4.3.2

- 修复 ChatGPT 代码块及可见引用文字在实时回答、续传、历史读取和 Drafts Get 中丢失的问题。已解析的代码组件转为转义后的静态代码；不支持的内容保留可见回退文字。
- 兼容官网以内联导出形式提供的原生 fetch 包装器与委托函数，保留账号与会话校验、取消和单次发送保护。
- ChatGPT 历史备份继续使用 schema-2 分卷格式，并兼容已有旧格式。并发导入及混合时间格式的已知限制见[缓存指南](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.2/docs/cache-lifecycle.md#risks-and-limitations)；请在本地历史活动空闲时导入。

### v4.3.1

- 修复官网网络运行时更新引发的 ChatGPT 网页兼容性错误，恢复扩展及本地 API/MCP 桥接的 ChatGPT Web 连接。
- 保留账号与会话校验、取消和单次发送保护。更新后请重新加载 ChatGPTBox，并刷新专用 ChatGPT 代理页，再重试原操作。

### v4.3.0

- 在“站点适配”中新增两个独立且默认关闭的 ChatGPT 官网增强：本地粘贴检查与原生草稿改写入口。改写复用“功能”、材料预览、对比、主动应用和撤销；原生消息仍由用户自行发送。
- 自定义脱敏规则改为“正则 → 替换内容”，支持 RE2 语法、大小写/多行/点号标志、捕获组替换和删除。审阅页展示原文与替换候选；已识别的密钥保持遮罩，输入变化或取消审阅会使操作失效。旧敏感词按转义后的字面量规则读取。
- 明确 `ask_chatgpt` MCP 的无状态约定：每次调用都创建独立新会话，问题必须自包含必要背景、源码与前次结论。补充当前 ChatGPT Web 运行时回归与代理页刷新恢复记录。
- 自动粘贴检查首期覆盖受支持的桌面 Chromium 主编辑框。已实测游客编辑器的粘贴、审阅与撤销；登录态富文本、账户切换、实体输入法和实际 BFCache 验收仍待完成。两项官网增强均需主动开启。详见[使用指南](docs/browser-assistant.md)与[验证记录](docs/evidence/2026-10-30-chatgpt-native-input.md)。

### v4.2.1

- 将内置和自定义做法统一为“功能”，在同一个功能库管理。右键菜单、划词栏、功能选择窗口及已有的正文速览快捷键共用一个目录；每项功能可选择入口，原有配置和提示词模板继续可用。
- 修复前置思考、JSON 代码围栏及说明文字导致的导读解析失败；无法提取结构化导读时保留可读回答，改写应用与复制只使用最终文字。
- 修复中英文语言设置、预置要求、已打开的设置页及原生右键菜单不同步；预置随语言切换，用户自己填写的文字保持原文。补齐简繁中文翻译，并防止较慢的旧语言读取覆盖新选择。

### v4.2.0

- 新增网页内浏览器助手，提供正文速览、解释选文、链接速览、导读与标注、改写输入；支持预览发送材料、选择 AI 连接、保存可复用功能及 JSON 导入导出。
- 新增经过原文核验的网页标注，以及需要主动应用、支持撤销并保护已修改输入的改写预览；正文提取会排除编辑框草稿，覆盖 plaintext-only 和空属性的 contenteditable 编辑器。
- 改进 API Server Bridge 与 MCP 在完成事件丢失或暂时断连后的恢复：读取原轮次而不重发，保留已下载历史与分页进度，并沿用原等待期限。
- 包含 ChatGPT 图片上传和原生 Projects、Drafts 图片与 Project 支持、选中会话复制导出，以及最新 ChatGPT 运行时兼容修复。

### v4.1.2

- 新增共享的本地 ChatGPT 会话浏览器，支持历史游标分页浏览、选中会话导出为 JSON / Markdown，以及 schema-2 全量备份；支持保留断点续传和恢复时保留分支。
- 增强 ChatGPT Web 自动运行时识别：同时支持旧版认证上下文比较和新版认证 generation 校验，沿模块导入追踪网络包装函数，无需人工添加映射即可平滑兼容官网最新更新。

### v4.1.1

- 修复 API Server Bridge 中已完成会话仍显示 pending：按具体轮次同步列表状态，优先使用最新会话详情，完成或刷新后及时更新标签。
- 适配 ChatGPT 最新原生运行时的认证版本检查，保留账户与会话校验以及仅提交一次的行为。
- 扩展 ChatGPT 可移植可视化回答的组件与交互图表，新增内置图表渲染和样式的离线 Drafts 预览。

### v4.1.0

- 支持 GPT-6 Chat 模型，新对话默认使用 GPT-6 Thinking；统一扩展、网关和 Drafts 的模型与思考强度处理。
- 将支持的 ChatGPT 原生可视化回答转换为可移植 HTML，保留卡片、网格、表格与安全引用链接；不支持的布局使用 Markdown 回退。
- 修复长回答恢复：选择同一轮次已完成的合并答案，保留正确的续聊消息，避免重复发送用户问题。网关 SSE 保持连接，待最终元数据到齐后输出完整答案。
- 新增仓库维护 skill `chatgpt-web-adapt`，包含兼容性检查与部署指引；这是开发维护技能，与扩展 `Agents -> Skills` 中的运行时技能分开。
- 包含此前未发布的 v4.0.3 改进：原生 Rspack 兼容、需要身份验证的本地 MCP 桥接与轮次状态接口、独立的网关/Bridge token，以及本机 Chromium 安装命令 `npm run build:extension`。

### v4.0.3

- 适配 ChatGPT 使用 Rspack 的新版网页，同时保留旧版运行时支持；补充最新已核对的网页运行时映射。
- 增加需要身份验证的本地 MCP 桥接和轮次状态接口，并将网关 API token 与扩展 Bridge token 分开。
- 增加 `npm run build:extension` 本机 Chromium 安装命令，修正对话时间戳排序，统一网关与 Drafts 的默认模型选择。

### v4.0.2

- 适配了 ChatGPT 新的会话标准。

### v4.0.1

- ChatGPT Web 历史现在可以从本地目录可选备份会话正文，支持停止 / 续传和熔断，仍受 RPM 限制。
- 自动及批量历史请求会在一分钟窗口内随机分布，并等到该窗口结束再开下一窗，避免完整同步过快打穿设定 RPM。
- 对话快照会带上最近一轮思考时长，发送后立即确认，并在浏览器里收齐思考模型的按轮回答，方便 Drafts 取结果。
- 同步了最新的 ChatGPT 会话协议包和 Chat / Work 模型目录，并监视 `current/` 脚本是否发生协议漂移。

### v4.0.0

- 扩展现为完整的 DeepSeek Harness Web 客户端：Harness shell、按 workspace 分组的会话、schema 驱动的设置与 preset roster、composer 上的 command/skill/permission/plan，以及 jobs、subagents、trajectory 与 workflow runs。
- 新增 Grok Web 一等引擎，包括登录探测、对话 API，以及 API Server Bridge 的 `/grok/conversations` 路由。
- 按功能域重做 popup / options，并在窄宽度表面收回输入区。
- 加固 ChatGPT Web / API Server Bridge 生命周期：补齐 create-ack、conversation GET 与 model-cache 竞态；登出后不再残留 Grok 目录，429 / timeout 也不再被标成可盲目重试。

### v3.2.2

- 为本地 API 服务桥接添加了缓存的 ChatGPT 对话 API，包括列表、详情、创建、后续消息和刷新端点。
- 添加了本地对话缓存以及用于检查线程和通过网关发送排队跟进的草稿工作流脚本。
- 重新设计了设置体验，围绕快速设置和更清晰的顶级选项卡（常规、功能、Agent、模块和高级配置）。
- 改进了网关和 Brave 浏览器的兼容性，包括反向端口消息传递、连接健康处理、缓冲的 WebSocket 事件和更安全的设置页面行为。
- 更新了模型处理方式，使 ChatGPT Web 对话请求保留上游 slug 并适配新的动态模型列表流程。
- 扩展了 API 服务文档，包含准确的端点行为、缓存语义和请求/响应示例。
- 改进了 Brave 和 macOS 上 ChatGPT Web 桥接的可靠性，包括更安全的代理路由、连接恢复和缓冲的 WebSocket 处理。

## 维护者

本分支由 [@aaaAlexanderaaa](https://github.com/aaaAlexanderaaa) 维护。

## 致谢

本项目从 [ChatGPTBox-dev/chatGPTBox](https://github.com/ChatGPTBox-dev/chatGPTBox) 分支而来，
原项目基于 [josStorer/chatGPT-search-engine-extension](https://github.com/josStorer/chatGPT-search-engine-extension)，
该项目又从 [wong2/chat-gpt-google-extension](https://github.com/wong2/chat-gpt-google-extension) 分支，
并受到 [ZohaibAhmed/ChatGPT-Google](https://github.com/ZohaibAhmed/ChatGPT-Google) 的启发。

[license-image]: https://img.shields.io/badge/license-MIT-blue.svg
[license-url]: https://github.com/aaaAlexanderaaa/chatGPTBox/blob/master/LICENSE
[release-image]: https://img.shields.io/github/v/release/aaaAlexanderaaa/chatGPTBox?display_name=tag
[release-url]: https://github.com/aaaAlexanderaaa/chatGPTBox/releases/latest
