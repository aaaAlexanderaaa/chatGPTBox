# 已验证的经验与试错

以下条目按**时间倒序**整理历次 ChatGPT Web 适配中提炼出的可复用不变量。
历史中的操作许可不授权未来任务；版本映射、选择器结构与模型目录在下次适配时须重新核实。

## 2026-12-15：合并版 2026 统一选择器与 GPT-6.3 Astra（`f3dcbde`）

ChatGPT 2026 合并版模型选择器直接列出命名 Work 子模型并省略 `"Work"` 后缀（如 `GPT-6.3 Astra` / `6.3 Astra` 对应 `gpt-6.3-astra-wm`、`GPT-6.2 Sol` 对应 `gpt-6.2-sol-wm`），触发器与菜单头由无空格相邻 `<span>` 拼接（如 `<span>6.3 Astra</span><span>Light</span>`），旧模型收进 `Older models` 子菜单，且思考档位顺序需区分 `xhigh(4) < max(5) < pro(6)`。

本次适配要点：
1. [chatgpt-web-models.mjs](../../../../src/config/chatgpt-web-models.mjs) 新增 `gpt-6.3-astra-wm`（`Work, GPT-6.3 Astra`）与 `gpt-6-2-thinking-wm`（`Work, GPT-6.2 Thinking`）。
2. [model-lock-policy.mjs](../../../../src/native-chatgpt/model-lock-policy.mjs) 的 `listSelectableChatgptModels` 补入 fallback Work slugs，`parseModelIdentity` 独立提取 `submodel`（`astra`/`sol`/`luna`/`terra`），在合并菜单省略 `"Work"` 后缀时仍能准确匹配且不误配其他子模型。
3. [unified-model-picker.mjs](../../../../src/native-chatgpt/unified-model-picker.mjs) 新增 `readSegmentedText` 按文本节点边界保留空格、识别 `Older models` 子菜单并按独立 `STOP_RANK` 步进 Power 滑块。

来源：[模型目录](../../../../src/config/chatgpt-web-models.mjs)、
[锁定策略](../../../../src/native-chatgpt/model-lock-policy.mjs)、
[统一选择器驱动](../../../../src/native-chatgpt/unified-model-picker.mjs)、
[驱动回归](../../../../tests/native-model-lock-driver.test.mjs)、
[策略回归](../../../../tests/native-model-lock-policy.test.mjs)。

## 2026-12-10：发送前过期 JWT 与漂移代理页自动恢复（`c9d7ee4`）

发送前同时校验缓存与 MAIN 快照中的 JWT `exp`（[chatgpt-auth-token.mjs](../../../../src/utils/chatgpt-auth-token.mjs)），并在只读历史/模型/轮询路径上合并 `cache: 'no-store'` 的 `/api/auth/session` 刷新。遇到发送前令牌过期、`CHATGPT_WEB_RUNTIME_UNSUPPORTED` 或校验初始化失败时，仅在专用 `?chatgptbox_proxy=1` 代理页空闲时自动重载一次；遇到同账号发送前静默令牌/代际轮换（`CHATGPT_WEB_TOKEN_ROTATED`）自动重连取新快照一次，而真实切号/切空间（`BINDING_CHANGED`）与可能已发出的写请求始终保持 fail-closed 不重放。专用代理页设 `autoDiscardable: false` 并在被浏览器休眠丢弃时自动重载唤醒。

来源：[代理服务](../../../../src/background/chatgpt-proxy-service.mjs)、
[认证令牌校验](../../../../src/utils/chatgpt-auth-token.mjs)。

## 2026-12-06：2026 统一选择器下 `/?model=` 会锁死 Medium，须纯原生 UI 驱动

实测确认 ChatGPT 2026 统一选择器会将 `https://chatgpt.com/?model=gpt-6-thinking` 视为固定 URL 覆盖（锁定在 `6 Medium`，即使手动拖动滑块也会弹回）；干净加载 `https://chatgpt.com/` 并操作原生选择器则可稳定切到 `6 Extra High`（`thinkingEffort: "max"`）并保留手动切换。

四条长期边界：
1. 移除 `?model=` URL 注入与跳转回退，启动时通过 [native-model-lock-activation.mjs](../../../../src/background/native-model-lock-activation.mjs) 主动注销遗留的持久化动态脚本。
2. [unified-model-picker.mjs](../../../../src/native-chatgpt/unified-model-picker.mjs) 菜单打开期间优先读取实时菜单头与 `[role="status"]`（不信滞后的触发器属性）；`Enter` 闭合后必须复核状态，回弹即返回 `effort_not_confirmed`；`Model default` 在思考档下不强行降回 `Medium`。
3. [page-model-driver.mjs](../../../../src/native-chatgpt/page-model-driver.mjs) 成功关闭菜单优先点击外部或切换触发器，避免误发 `Escape` 触发 `onCancelPower`；兼容 2026 侧边栏 `<button>New chat</button>` 重置手动覆盖态。
4. [model-lock-controller.mjs](../../../../src/native-chatgpt/model-lock-controller.mjs) 在运行中也立即响应真实用户 `pointerdown`/`keydown` 手动切换并让位。

来源：[统一选择器驱动](../../../../src/native-chatgpt/unified-model-picker.mjs)、
[模型锁定控制器](../../../../src/native-chatgpt/model-lock-controller.mjs)、
[驱动回归](../../../../tests/native-model-lock-driver.test.mjs)。

## 2026-12-05：请求画像导出名被压缩与 auth/fetch 模块迁移

官网公开启动资源更新后，`Kwur` 中的浏览器请求画像函数导出名由 `getChatGptRequestProfile` 压缩为单字母 `d`，认证模块由 `QdUF` 迁至 `jny9`，原生网络函数由 `wl0r.d` 并入约 100 KB 的 `Zclu.d`（调用链 `Kwur -> kK7d -> GDNt -> KthI -> Zclu`，内部仍经 `y3uJ.a -> maGL.c -> KZHh.c` 单次调用 `fetch`）。

修复要点：
1. [runtime-inspection.mjs](../../../../src/services/clients/chatgpt-web/runtime-inspection.mjs) 的 `requestRole` 兼容 `chatgpt-native` + `chatgpt-browser`，并将单模块源码保留上限放宽至 250 KB。
2. [runtime-capabilities.mjs](../../../../src/services/clients/chatgpt-web/runtime-capabilities.mjs) 通过 `browserRequestProfile` 结构校验匹配压缩导出名，不再写死函数名。
3. [runtime-contracts.json](../../../../resources/chatgpt-web/integrity/runtime-contracts.json) 补充 `633146.53d63a0252.js` 映射。更新本地扩展目录 `../browser-extensions/chatgptbox/` 并重载后，只读核验 `/health`、`/engines`、`/v1/models`、`/chatgpt/projects` 与 MCP `initialize` / `tools/list` 均返回 `200`。

来源：[版本映射](../../../../resources/chatgpt-web/integrity/runtime-contracts.json)、
[主世界扫描](../../../../src/services/clients/chatgpt-web/runtime-inspection.mjs)、
[能力识别](../../../../src/services/clients/chatgpt-web/runtime-capabilities.mjs)、
[能力回归](../../../../tests/chatgpt-web-runtime-capabilities.test.mjs)。

## 2026-11-24：合并回答的显示节点与续聊节点不同，以及 Chat/Work 档位差异

新鲜 GET 中的最终可视化回答，`currentNode` / `messageId` 可与 `continuationMessageId` 不同。统一从当前显示节点上完整的最终回答取得 continuation，仅在同一次新鲜核验中证明的这对身份之间兼容旧绑定；绝不用旧轮次或未完成回答解除冲突。原故障会话只读核验即可，不为验证父节点追加临时问题。

同步新增 `GPT-6.2` Chat/Work 目录时确认：同一 Work slug 在嵌入 Chat 目录中可只有 4 档，而在 `/tpp/models/` 保留含 `xhigh` 的 5 档，须分别核对 Chat 与 Work 思考档位。

来源：[11 月 24 日修复与验证](../../../../docs/evidence/2026-11-24-chatgpt-continuation-models.md)。

## 2026-11-16—18：拆分遥测路由、`UNREAD` 终态与刷新前后分别核验

1. **拆分遥测包装校验（11-18）**：官网将遥测路由从 `maGL` 拆入 `KZHh`（仅允许同源 `/ces/v1/rgstr` 与 `/ces/v1/%72gstr`）并将首次观察门控压缩为 5 语句形态。`delegateRole` 匹配 `'ces_diag_id'` 或 `'/ces/v1/rgstr'`，[runtime-fetch-capabilities.mjs](../../../../src/services/clients/chatgpt-web/runtime-fetch-capabilities.mjs) 支持拆分代理与词法作用域遮蔽检查（`mutatesScoped`），`capabilityCheck.fetchWrappers` 同时校验 `y3uJ`、`maGL`、`KZHh` 三层，仍拒绝放宽路径、源站、POST 门控或额外 `fetch`。更新本地安装目录并重载扩展、刷新代理页与桥接页后，通过既有本地网关完成只读核验。
2. **刷新前后版本分别确认（11-16）**：刷新代理页后实际运行时可切换到新构建；已加载文档、刷新后文档与正式发送路径须分别确认，旧文档只读成功不代表重载后发送已适配。
3. **`UNREAD`（数值 `4`）不是仍在生成（11-16）**：官网常量中 `STREAMING: 3`、`UNREAD: 4`、实时状态 `5–7`（历史 `DEPRECATED_FINISHED: 2`）；仅将 `2/4` 归为非运行状态，完成恢复仍要求精确轮次、非空最终正文与新鲜网络证据，未知数值继续保持受保护。排查时区分网络层 `Failed to fetch` 与 `async_status` 误判，不要依赖旧枚举名或文件前缀搜索新模块。

来源：[能力识别](../../../../src/services/clients/chatgpt-web/runtime-fetch-capabilities.mjs)、
[原生传输回归](../../../../tests/chatgpt-web-native-transport.test.mjs)、
[统一快照与恢复语义](../../../../docs/api-server.md#get-chatgptconversationsid)。

## 2026-11-14：原生消息 UUID 映射与改写结果解包

统一适配器曾直接把不透明 `run-...` 编号放进 `messages[0].id`，触发原生端点 HTTP 422 `Invalid conversation body`。现于适配器边界稳定映射为 UUID（已有 UUID 保持原值），turn 索引与恢复使用原生 ID，公共 run/ledger 保留原编号。同时消费端仅对已知 `chatgptbox-genui` 渲染包装惰性解包为纯文本并保留段落/BR/实体，普通或围栏 HTML 源码保持字面文本。诊断 HTTP 状态时用 `PerformanceObserver` 观察而不覆盖 `window.fetch`，避免干扰原生能力识别。

来源：[原生改写修复与安装验收](../../../../docs/plans/2026-10-30-chatgpt-native-input.md#november-14-request-body-repair-and-installed-rewrite-verification)。

## 2026-11-06：从 `__reactRouterManifest` 发现缺失 script 入口的运行时

当代理页的 `<script>`、`modulepreload` 与 resource timing 均未暴露运行时 JS 时，同一 MAIN 文档的 `__reactRouterManifest.entry` 和 `routes.root` 仍声明启动模块列表。发现与连接两处统一读取该有界公开清单，继续校验 HTTPS、官网域名、JS 路径、唯一职责、身份、取消与单次发送（跳过私有 bootstrap 与未校验路由；query/hash 不同视为不同模块身份，遇冲突停止）。

来源：[11 月 6 日调查与部署证据](../../../../docs/evidence/2026-11-06-gateway-process-exits.md#follow-up-runtime-discovery-and-deployment)。

## 2026-10-08—09：原生可视化、静态组件契约与离线图表预览

1. **合并回答与完成判断**：长任务除 `message_stream_complete`/`[DONE]` 外，会出现 `finished` 隐藏分片、可见 `is_merged_message` 与末尾隐藏 continuation；绝不按最后消息覆盖或凭任意 finished 提前解除等待。
2. **静态组件解释与安全边界**：仅解释有界静态数组 `.map`、基础组件与自有属性，不执行任意函数/hooks/原型访问；引用与 `Link` 必须匹配解析后的 `safe_urls`；`table` 同时校验子节点与 `columns/rows`，`list` 校验 `items`，未知属性显式回退（局部 fallback 或完整 Markdown）；未使用的原生模型绑定 hook 声明可忽略，但真正依赖动态绑定的视图必须回退；`genui.css` 在窄屏（~390px）须同时还原网格列数与跨列/跨行，宽表独立滚动。
3. **跨设备离线 Drafts 预览**：HTML 与 Preview Action 从同一模板、共享 CSS 与受信任图表运行库生成，不依赖 CDN；打包时保护 `[[tags]]` / `%%Markdown%%` 并用 `replace` 回调避免 `$` 替换序列破坏代码，按完整内嵌脚本计算 CSP 哈希；数值轴用真实坐标范围（保留空值断点与负数符号）；已有回退笔记需更新扩展后重新 Get。

来源：[组件契约](../../../../docs/chatgpt-web-genui.md)、
[Drafts 预览说明](../../../../docs/drafts/README.md)、
[真实长任务与展示验证](../../../../docs/chatgpt-web-2026-09-25.md)。

## 2026-09-23—10-08：早期协议迁移、SSE、能力识别、默认模型、缓存与幂等恢复

- **跨 bundle 迁移与准备流程（9-23—24）**：按稳定协议标记（`delta_encoding`、`resume_conversation_token`）与调用关系追踪职责；区分 conversation prepare（conduit 路由材料）与 Sentinel prepare/finalize（校验要求），校验失败必须停止正式发送；`reasoningObserved: false` 仅表示未收到思考片段，须结合官网过程、wire 参数和服务端 recap 时长判断。来源：[9 月协议迁移记录](../../../../docs/chatgpt-web-2026-09-23.md)。
- **SSE 与续传解码（9-24）**：真实 SSE 的 `delta_encoding` 可以是 JSON 字符串 `"v1"` 而非裸文本，回归测试须经过真实 SSE 读取器；兼容 `c/p/o/v` 短键与省略键；区分 HTTP event offset 与 WebSocket topic offset，控制事件不当作正文/完成；offset 0 允许无 token 尝试，非零 offset 缺 token 不盲目重试。来源：[stream/resume 语义](../../../../docs/chatgpt-web-stream-resume.md)。
- **模块能力识别与 MAIN 自包含（9-25—10-08）**：保留新旧前端兼容层；复数会话接口仅用于状态快照，不冒充完整历史；模块 ID 和哈希漂移时通过公开资源的 AST 能力路径确认身份校验、`retry: never` 与单次 `fetch`（含经核验的 wrapper），先做只读 `/models` 验证；未知或歧义包装一律拒绝。保留构建排除规则并从最终生产包提取 MAIN 函数在无外部 helper 的 VM 中验证。来源：[新前端与自动识别](../../../../docs/chatgpt-web-2026-09-25.md)。
- **跨入口默认模型与 `xhigh`/`max`（9-27、10-08）**：Drafts Action 3 的 `MODEL_OVERRIDE = null` 委托网关（新会话用扩展默认，续聊用会话模型）；标准 Chat `gpt-6-thinking` 的 Extra High 实际参数为 `max`，而 Work 仍保留 `xhigh`（不全局混映）；`think: true` 是历史读取选项而非请求思考强度。来源：[Drafts 默认与覆盖](../../../../docs/drafts/README.md)。
- **缓存列表写入与标题保护（9-27、9-30）**：创建/续聊/详情 GET 快照必须同步写入列表缓存，不能靠加频全量同步掩盖写入缺口；真实详情标题补齐占位标题，且后续占位标题不覆盖真实标题（入口见 [验证与代码入口](validation.md)）。
- **不确定发送与幂等恢复（9-30）**：仅明确 `dispatched: false` 的发送前失败可释放标识（旧记录仅对精确已知发送前错误放行）；发送前保存标识与原参数，同一问题重试沿用原参数，若标识已对应成功旧问则恢复旧确认并把编辑文本留作待发，绝不靠换 key 或改文案重发不确定写请求。来源：[Drafts 操作恢复](../../../../docs/drafts/README.md)。
