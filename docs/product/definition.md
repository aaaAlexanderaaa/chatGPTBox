---
doc_type: contract
status: current
authority: normative
implementation: partial
verification_status: partial
last_reconciled: 2026-12-25
supersedes: ["docs/history/2026-08-15-product-definition.md"]
---

# ChatGPTBox 产品定义

ChatGPTBox 是一款**个人优先、源码公开**的 **Chromium Manifest V3** 浏览器
AI 扩展：让用户在浏览、阅读和写作的地方，用自己选择的 AI 处理眼前的工作，
并把好用的做法留下来继续修改和复用。

## 当前方向与维护位置

[浏览器助手的产品承诺与心智模型](browser-assistant.md)记录了 2026-10-21
已确认的方向：主入口在用户当前工作的网页，配置库服务于管理与扩展；用户
不需要先学会组装助手。它拥有这一方向的详细约定，本文负责产品总入口。

[产品契约](contracts.md)拥有跨功能的行为、失败和能力边界。
[浏览器助手使用说明](../browser-assistant.md)解释已经交付的页面功能及格式。
[架构](../../ARCHITECTURE.md)解释代码与运行边界。上述文档各有职责，不能
把工程候选、使用示例或旧执行顺序当作产品定稿。

## 用户与使用结果

用户可以直接提问，也可以使用或修改预置功能。阅读需要解答、依据与原文定位；
写作需要比较并采用修改；委派操作需要明确的进度、控制和结果。结果形式由
当前工作决定，不要求全部装进同一种聊天卡片。

用户选择 AI 连接、指定交出的材料，并能理解当前能力和限制。链接、选文、
正文和输入框文字各有明确语义。保存的是可复用的做法，不是未经说明收集的
网页内容。高级组合不能增加普通使用的前置负担。

## 引擎与扩展的分工

项目聚焦 Chromium MV3，支持用户配置的自定义 L1 API / Ollama 提供商以及
**ChatGPT Web**、**Gemini Web** 两个活跃网页会话引擎，界面语言内置 `en`、
`zh-hans`、`zh-hant`。API 或网页连接的名称不能替代实际能力判断；L1/L2/L3
只保留为旧设计与内部讨论的背景，不要求用户先选能力等级。具体承诺见
[所选能力与材料范围](contracts.md#所选能力与材料范围)。

扩展承担浏览器上下文、连接、本地脱敏、结果交互和做法复用。模型与外部服务
承担其真实具备的理解、规划和执行能力。原文标注和用户确认的输入改写属于扩展的
页面交互；扩展内不构建通用 agent 运行时。

## 范围与已退役边界

完整配置与开放接入（本地 API 网关、MCP 服务、Drafts）的空间保留；通用配置
编辑器、工作流画布、长期记忆和统一编排平台不因未来可能需要就成为前置建设。
翻译专项暂缓，已有翻译提示词继续沿用通用功能机制。后续参考与重新评估条件由
[浏览器助手方向](browser-assistant.md#翻译范围与后续参考)维护。

在个人优先收口边界下，Firefox MV2、`-without-katex-and-tiktoken` 精简包、
DeepSeek Harness、Grok Web 以及 10 种非核心语言包已退役并保留在 git 历史中；
早期的 [Grok 设计](2026-08-17-grok-web-design.md)与
[DeepSeek Harness 客户端设计](2026-08-18-dsh-full-client-design.md)仅作
历史参考保留，不再作为活跃目标。旧版首答 60 秒、审批 3 秒/2 次操作、设置
可寻性等目标保留在[原始产品定义](../history/2026-08-15-product-definition.md)
和[原始验收清单](roadmap.md)中。

## 来源

本入口汇总当前产品文档的适用关系。8 月原文保留在
[历史定义](../history/2026-08-15-product-definition.md)，早期决策记录见
[决策记录](decisions.md)。
