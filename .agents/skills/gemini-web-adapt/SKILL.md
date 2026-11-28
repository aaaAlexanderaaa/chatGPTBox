---
name: gemini-web-adapt
description: 维护本项目的 Gemini Web 原生网页适配，在官网运行时、模型或思考档位、提交、历史、续聊、恢复或输出变化影响扩展、API/MCP、Drafts 时使用。不用于 Google Gemini API 接入或其他网页供应商。
---

# Gemini Web 适配

让扩展、API/MCP 和 Drafts 沿 Gemini 网页自己的输入与请求链路工作，并用本次产出的原生身份确认结果。
这是仓库维护 skill，保存在 `.agents/skills/`；不新增扩展内 agent 或运行时技能。

先读 [Gemini 契约](../../../docs/gemini-web.md)、当前代码和本次故障；
产品范围、账号边界与恢复规则仍由该契约拥有。定位入口、生产包与安装验证见
[验证与代码入口](references/validation.md)。遇到相似失败再查
[已验证经验](references/lessons.md)，不把历史编译名当成新版本常量。

## 先区分本地兼容拒绝与网站异常

- 核对浏览器实际加载目录、运行中的编译版本、原生模型和思考档位，以及原始错误来源。
  `This Gemini website version has not been verified` 是适配器在发送前触发的本地兼容拒绝，
  未向网站发出请求；核对并修复本地映射后，可继续尚未使用的授权发送。
- 网站挑战、配额、身份不符与结果不确定分别处理。兼容调查不能绕过网站检查，
  不能换账号、模型或入口重发可能已提交的问题。先声明账号调用量和停止条件。
- 请求链路是页面功能/对话 → provider → 共用 engine runtime → Gemini background owner
  → 专用 Gemini 页的 MAIN 原生输入处理器 → 网站自己的 HTTP/流。
  API 从本地网关经 `ApiServer.html` 到同一 owner；MCP 和 Drafts 是网关客户端。

## 原生适配的方法

1. 沿当前公开脚本核对真实输入组件、非 mock 会话服务、提交处理器、准备与 attestation、
   模型/思考状态、原生 action 和响应行。版本字符串或类名只能用于定位，需与实际
   结构锚点及字段职责一起核实。
2. 在 `src/services/clients/gemini-web/native-profiles.mjs` 保留最近两个已检查静态
   profile（UI 配置与模型常量留在 `src/config/gemini-web.mjs`）。未知编译按契约走只读
   `structural-contract.mjs` 自动验证（不执行网站代码、不在线持久化信任）：对核心对
   （`m=_b` 与 `m=vLefie`/`/exm=_b/`）做静态 AST 锚点提取，提交锚点与可选历史锚点解耦；
   未识别的 `structuredContent` `nodeType` 降级为可见纯文本。需固化新版本时运行
   `npm run gemini:adapt -- "<m=_b URL>" "<m=vLefie URL>" --write` 更新 `native-profiles.mjs`，
   再用 `npm run build:extension:fast`（或发布/全检时用 `npm run build:extension`）更新本机扩展。
   不用泛化 DOM 点击、相似函数或直接 root-service 调用替代完整输入链路。
3. 使用同一顶层 MAIN 文档中已存在的输入实例和原生提交处理器。保留网站输入门控、
   请求组装、内容校验和 transport；不重建 Google HTTP 请求，不搬运 cookie、token 或 attestation。
   一次扩展 handler 调用不保证网站只发一个 HTTP 请求，原生恢复仍由网站拥有。
4. 每次发送重验绑定账号和 document；调用方显式指定模型或思考档位时核对对应选择，
   未指定时跟随页面当前选择（新空白 writer 默认优先尝试 High 档位）。本地模型选择符
   不是 Google API 模型 ID，不改用户手工页。

## 提交、结果与恢复的不变量

- Background 是持久提交记录和 hold 的唯一 owner。持久化确认在原生准备前；
  worker 重启、页面丢失、断流或超时不能使旧问题重新获得发送许可。
- 在准备开始时就监听原生 Send；发现意外的用户/网站提交，阻止额外 handler 调用。
  按当前契约保留三个独立执行名额、同一原生会话排他和独立只读通道；每笔未决请求
  只占自己的名额。旧记录仅凭稳定身份合并计数，不把 busy 变成隐式队列。
- 用本次 native request、server turn/response 和成功 terminal action 关联结果，
  从同一原生行读取正文与终态，不按同文 DOM、旧父回答、用户气泡或空闲状态判定完成。
  `started` 与 `finalContent` 各自按契约要求校验对应证据。
- 精确恢复依赖提交后持久化的 produced-output proof。父 head 只是续聊输入，
  不能冒充新产出；缺 proof 的旧记录或持久化前崩溃保持 unknown。
  成功 action 后无可归属响应的等待边界由契约/代码拥有，不用无限等待或重发代替它。
- 列表/详情使用单独只读 tab 的原生 history service，不刷新或导航 writer。
  重开续聊需重验账号、会话和已完成 server head；不把整个旧 transcript 当作新问题恢复。
  活跃 run 的观察不能抢占其 writer、释放 lease 或提前退休 binding。
- 完整结果在异步 journal 清理前同步发布，Stop 与完成只有一个终态 owner。
  Stop 仅尝试对应原生取消；未知远端结果仍保留 hold。人工允许新工作不改变旧 run 的未知结果。
- 只将支持的原生内容转为静态安全 HTML；未识别的 `nodeType` 降级为可见纯文本。
  原生响应时间戳和本地 run 耗时分别报告，不把两者差值标为官方思考耗时。

## 验证与交付

用实际故障对应的受控回归检查 native 调用次数、账号/document/model、终态与恢复身份、
Stop/重启/收据丢失。历史和 Drafts 改动同时检查分页、Waiting Reply、外部备注和旧 run。
生产 MAIN 函数必须在打包后仍闭包自包含，不能只测试源码函数。

真实试验从就绪检查开始，使用不含私人信息的自然任务，在现有授权和声明预算内发送。
结果不明只观察原请求；本地未发送证明与网站异常分开。没有本轮授权则不为写 skill 制造账号流量。
报告源码、构建、安装/Reload、网关/桥接和 Drafts 副本各层的实际状态，并说明是在 VM 还是原生 Drafts 设备上验证的。

遵循 `CONTRIBUTING.md` 的相关检查；本地编译映射修复仅更新本地适配，按需另走发版流程。
原始会话、账号标签、捕获、凭据及日志留在 Git 外，只将机制、公开编译事实与合成回归写入仓库。
