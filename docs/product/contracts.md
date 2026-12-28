---
doc_type: contract
status: current
authority: normative
implementation: partial
verification_status: partial
last_reconciled: 2026-12-28
supersedes: ["docs/history/2026-08-15-feature-contracts.md"]
---

# 产品行为与失败边界

本文拥有跨功能行为与失败边界约定。[产品定义](definition.md)拥有总入口，
[浏览器助手方向](browser-assistant.md)拥有当前工作入口与复用方式的产品设计，
具体接口与步骤由对应文档维护。

## 所选能力与材料范围

- 用户选择的连接身份应可见；不能把 API、网页连接或 agent 的类别当作能力
  保证。是否读取链接、支持图像、调用工具或跨中断继续，要按实际能力说明。
- 仅发送链接、发送选文、读取正文、改写输入分别保留自己的范围。不能因连接
  读不了链接就偷偷上传正文，也不能暗示已看见未取得的内容。截取、缺失和
  不支持的状态要说明，并提供调整方式。
- 用户主动运行才发送本次材料；页面标注、输入替换、审批等实际效果有明确
  动作。输入替换必须防止覆盖调用后发生的编辑，并在可用范围内支持撤销。
- 划词胶囊、命令条与浏览器助手共享同一纯数据预置目录（[preset-metadata.mjs](../../src/browser-assistant/preset-metadata.mjs)），并按物理焦点状态推断默认范围、结果形式与快/深轨（输入框→改写/快轨，选文→问答/快轨，整页→问答/深轨）；所有页内通用浮层以 Shadow DOM 配合 `popover="manual"` 顶层挂载，避免被宿主弹窗或层叠上下文遮挡。
- 划词气泡与命令条发起的后台任务在关闭页内浮层后继续运行（运行期保持 20 秒 MV3 保活，未收到 `done: true` 结束时一律落盘为 `incomplete`），并在侧边栏任务箱跟踪进度与接管；对远端结果不确定的写请求，内联错误恢复卡不提供自动重试，仍坚持只读核查边界。
- 跨站粘贴脱敏与外发提示词脱敏（含本机及局域网本地模型回退）遵循本地规则与显式启用边界，外发脱敏统一覆盖 `InlineBubble`、命令条、`BrowserAssistant` 与 Chrome 侧边栏（工具栏弹窗已收口为单屏控制与健康灯中枢，不再内嵌聊天发送）；网页长草稿防丢失保护（`inputDraftGuardEnabled`）严格默认关闭（需主动开启）；扩展侧边栏的非密钥占位符本地还原仅用于内存显示层与当前单条消息复制，不写入存储、日志或整段会话导出。
- 来自网页正文、选文、PDF 与多标签的非受信内容在拼装进模型提示词时通过数据边界标签封装（`<untrusted_web_context>`，转义内嵌闭合标签，`src/services/untrusted-context.mjs`），明确指示模型将其作为待处理数据而非指令。
- 侧边栏离线 PDF 解析在 MV3 独立 `null` 源沙盒页（`PdfSandbox.html`，`src/pages/PdfSandbox/sandbox-entry.mjs`）内执行，不拥有 `chrome.*` 扩展权限、禁用 `eval` 与 Worker 外网抓取，仅通过可转移 `ArrayBuffer` 消息回传提取文本；图片抓取与页面读取同时受流式字节上限与非扩展侧 SSRF（拒绝非 `http(s)` 与私网/回环/链路本地主机）约束。
- Personal Sync Pack（`chatgptbox.personal-sync-pack` v1，`src/config/personal-sync-pack.mjs`）导入导出仅覆盖可复用功能与脱敏规则，绝不修改 API 密钥、令牌或站点启用开关；侧边栏的 3 个下游出口（Research Context Packet、Drafts Reading Card / 可选 Webhook、Source Candidate Capture / 可选 Inbox Webhook，`src/browser-assistant/personal-exits.mjs`）仅在用户主动点击时触发，Webhook 地址默认留空且仅接受 `http(s)://`，绝不自动外发。
- 页面功能的当前格式、连接优先级、预览与结果使用方式见
  [使用说明](../browser-assistant.md)。工程探索中的配方 schema、执行器和
  任务账本不属于当前格式或已确认架构。

### 原生编辑框改写与粘贴的已知边界

以下边界自已完结的[ChatGPT 官网输入交付计划](../plans/2026-10-30-chatgpt-native-input.md)
正式转入长期产品契约，不视为已通过实测验收：

- **ProseMirror 富文本编辑器的扩展 Undo**：在 `chatgpt.com` 登录态 ProseMirror
  富文本输入框应用改写后，扩展自带的 Undo 按钮会因输入变更保护而拒绝（保留过期
  保护不放松）；聚焦输入框使用原生 `Cmd/Ctrl+Z` 可恢复原草稿。
- **物理 OS 输入法与真实 BFCache 命中**：实体系统 IME 组合边界与 `chatgpt.com`
  真实 BFCache 恢复（实测期间因站点 `Cache-Control: no-store` 未触发真实
  BFCache 命中）尚未取得真机验收证据。
- **目标浏览器范围**：自动粘贴拦截仅面向桌面 Chromium MV3（Firefox MV2 已退役）。

## 应答、失败与恢复

用户主动召唤的页内助手（`InlineBubble`、命令条、`BrowserAssistant`）与
Chrome 侧边栏必须给出答案、进度或明确失败；等待不能以无反馈的转圈代替状态。
具体时限由对应操作的接口定义，不能编造一个全局数字。错误要说明已知状态、
是否可能已经产生效果，以及用户下一步能做什么。

所有通用页内浮层运行于隔离的 Shadow DOM（配合 `popover="manual"` 顶层挂载与
键盘/IME 事件隔离），不向宿主页面注入样式表、不破坏原页面布局，也不抢走输入焦点。
旧版 17 个搜索引擎注入卡片与悬浮对话窗（`FloatingToolbar` / `DecisionCard`）已退役。

不把残缺流当完整答案，不把静默失败当成功，不暗示不存在的记忆。停止请求
应传到实际执行方；远端是否停止未知时如实说明。不能为了显示成功而伪造、
删除或改写底层记录。

## 引擎配置与会话归属

引擎作为 ChatGPTBox 可调用的执行后端，与平台适配、模型和访问入口分别承担
职责。[统一引擎设计](../engine-contract.md)拥有独立请求、指定会话追加、执行状态、
内部接口和 API/MCP 开放契约及兼容迁移。活跃网页引擎（**ChatGPT Web**、
**Gemini Web** 与按需启用的 **Grok Web**）已接入同一 background 运行服务；
DeepSeek Harness 已退役至 git 历史。平台适配覆盖仍不同，下述配置、绑定、历史与账号边界继续适用。
验证边界由[实施证据](../evidence/2026-11-12-engine-runtime-review.md)记录。

API 使用自定义提供商及其启用模型。厂商模板是预填配置，不是互不相通的
固定提供商系统。OpenAI 兼容连接以 `/v1` 为基础地址读取 `/models`，失败时
允许手填；特殊格式与实际字段由配置代码和设置界面维护。网页模型列表来自
账号的实际可用能力，不能用旧的硬编码目录宣称账号支持某模型。

2026-09-17 的已接受改写明确不兼容早期“每家固定 URL + model”的提供商配置；
不能从旧路线图的“升级零丢失”推导出这部分也有迁移保证。对话和设置仍可
导出，升级后的提供商需要按实际情况重新配置。来源保留在
[引擎改写记录](../plans/2026-09-17-engines-providers.md)。

扩展自己的会话列表与引擎侧历史分开保存，ChatGPT Web 与 Gemini Web 各自在
`设置 → 数据、历史与诊断` 维护独立隔离的本地历史库、按需同步、多页正文补全与
16 MiB 分卷备份（不混入扩展侧边栏会话列表），Grok Web 保持实时读取不建本地历史缓存。
换连接时应说明哪些上下文会保留、哪些记忆不能继续，避免暗示无缝继承。缓存与恢复的具体规则由[缓存契约](../cache-lifecycle.md)和[网关恢复契约](../api-server.md#at-most-once-writes-and-bounded-recovery)维护。

同一提供商内部换模型保留远端绑定。跨提供商切换保留本地可见记录，开始新的
远端会话；切回也不复活旧绑定。选择前说明数据流向：API 将按既有上下文长度
重发本地记录，网页引擎新会话只收到本次问题。运行中不切换，先 Stop。
本地记录与远端绑定代次分别持久化，旧快照不能把已解除的绑定恢复回来。
另一个窗口已改变连接时，旧窗口不能覆盖新的存储绑定；保存冲突须显示，保留
当前视图和未发草稿，暂停输入并提供重新打开已保存对话的入口。
仍在运行的请求保留明确的停止入口；保存冲突不解除用户的停止能力。
已保存对话的请求在后台开始执行前校验存储中的绑定与存在性；不等待异步保存
报错后才阻止派发。未获开始确认时保留输入，明确的新请求才解除先前终态。
校验中的新请求保持等待状态；拒绝后展示本次失败原因并恢复操作，先前的停止
确认不能提前结束它。
重试失败、停止、断流或未获发送许可时，在持久记录中保留之前的完整回答；只有新回答成功后
才替换对应的本地记录。

清空对话保留当前列表项的身份和连接选择，清除正文并开始新的远端绑定；旧窗口
和旧快照不能恢复已清空的绑定。首个问题未显示为气泡的卡片也遵守同样的重试
记录规则。提供商拒绝请求时保留未发草稿，只有本次提供商已接受的证据才确认提交。

## 网页引擎与真实账号

**ChatGPT Web**、**Gemini Web** 与 **Grok Web** 复用用户自己的站点登录会话，内容质量由服务方决定。
登录失效、配额、上游变更和访问受限必须如实呈现；不能把账号风险转化为
后台重复写入、换模型重发或不透明的自动探测。

已发出但结果不确定的写请求保留原身份并只读核查，绝不自动重发。运行账本与
网关操作账本触及 2,000 条容量上限时，仅按 FIFO 淘汰最早已终结（`resolved === true`）
的条目，绝不淘汰任何未确认写请求；超过 48 MiB 的网关 HTTP 请求（覆盖 completions、
ChatGPT 与 Grok 写入路由）直接返回 `413` JSON（`dispatched: false`）。
读状态、读历史与发送新消息是独立操作；恢复只读取已知会话或消息的状态。网关鉴权、
请求身份、确认与恢复边界由[API 契约](../api-server.md)和[MCP 契约](../mcp-server.md)维护。
ChatGPT Web 额外记录非敏感的静默降级遥测（`src/services/clients/chatgpt-web/degradation-telemetry.mjs`，
2 小时 TTL），在 OpenAI Sentinel PoW 难度升高（3 个前导零标记升高，4 个及以上标记严重）或
返回模型与请求模型静默不一致时，在工具栏弹窗 `Engines` 健康灯与 `ChatGPT Web` 设置页给出
非阻塞提示，不阻断用户操作也不自动重放写请求。

工具栏弹窗 `Engines` 环境健康灯明确区分**真正的引擎聊天阻断**与**历史同步限流锁**：
红色 `danger` 仅用于无法正常聊天的状态（如 Gemini 账号暂停 `Gemini paused` 或未配置引擎 `No engine`）；
ChatGPT Web 或 Gemini Web 的历史同步 HTTP `429` 安全锁不影响正常对话，呈现为琥珀色 `warn`
徽章（`ChatGPT sync paused` / `Gemini sync paused` / `History sync paused`）并直达
`数据、历史与诊断` 解锁，同时说明正常聊天仍可用；快/深轨指向已关闭的 Grok Web 时显示
`Grok Web disabled` 提示。

Gemini 的原生网页提交、零 `chrome.debugger` 公开 DOM/ARIA 驱动、默认关闭、三个独立并发名额与逐请求未确认保护
由 [Gemini Web 契约](../gemini-web.md)维护；其可选本地历史库与同步（位于 `设置 → 数据、历史与诊断 → Gemini Web History Library & Sync`）
复用唯一 `readTab` 与 `exclusiveRead`（不与 3 并发写槽位竞争），遵守共享纯限速策略
（`src/services/history/sync-policy.mjs`，`1–20` RPM 默认 `6`、空闲退让、`MaZiqc` 置顶+普通列表同步、
`hNvQHb` 至多 50 页按时间顺序去重水合并诚实标记 `complete`/`partial`、非 429 的 `accountPause` 不误锁 429、
连续 5 次失败熔断），并以 16 MiB 分卷 JSON 导出（`chatgptbox.gemini-web-history` v1，零 `accountSalt`/`accountFingerprint`）
及非破坏性幂等合并导入。

Grok Web 为默认关闭的可选第三网页引擎（`设置 → 引擎与 API → Web Engines`），通过独立域内脚本
`grok-proxy.js`（`https://grok.com/*`）与仅限扩展页发起的只读手动账号/模型探测（`GrokWebProbe`）
运行，串行化单引擎写入（`maxConcurrent: 1`），开放 `/engines/grokweb/*`、`/grok/conversations*` 与
MCP `ask_engine`，保留发送后最多一次语义且不声称支持精确自动恢复（早期背景设计见
[Grok 设计](2026-08-17-grok-web-design.md#账号安全优先对标-chatgpt-web)）。

2026 年 8 月的 ChatGPT Web“冻结搬迁”只约束当时的结构搬迁，不禁止之后
已授权的官网协议适配。新的适配以实际请求和当前代码为证据，遵守项目的
[适配流程](../../.agents/skills/chatgpt-web-adapt/SKILL.md)。

## 外部接口与页面操作

扩展不恢复已删除的扩展内 Assistant / ZIP Skills / HTTP MCP 运行时；
DeepSeek Harness 客户端也已随个人优先收口退役至 git 历史（早期
[专项设计](2026-08-18-dsh-full-client-design.md)仅作历史记录保留）。
本地 MCP 服务对外暴露 `ask_chatgpt`、`ask_gemini`、`ask_engine` 和
`get_engine_run`，与页面功能（可保存的浏览器做法）是各自独立的系统。

## 数据与验证

凭据保存在用户本地，发送到所配置的服务端点；不能增加未经授权的第三方
转发。配置、功能导出和诊断数据的内容不同，不能宣称所有导出都不含敏感
信息。可选历史同步或恢复读取属于已配置的后台活动，隐私说明不能写成
“只有点击发送才会联网”。

验证应观察用户实际完成工作、材料范围与外部效果，而非仅检查按钮或 JSON。
失败、重连、过期输入、错误身份、不该重复的请求和错误抑制均在相关边界
验证。按[开发纪律](../contracts/development.md#verify-promises-and-effects)
选择证据；单元、构建、确定性浏览器测试、真实账号和人工验收分别记录。

## 来源

本文将[8 月功能契约原文](../history/2026-08-15-feature-contracts.md)中仍有效的
预期与 9 月引擎改写、10 月浏览器助手方向对齐。早期强度分级与历史指标保留在原文中。
