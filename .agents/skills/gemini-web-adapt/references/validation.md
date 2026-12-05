# 定位与验证入口

路径相对仓库根目录；用 `rg` 找当前职责，不假定函数或混淆字段永久不变。

| 需检查的边界 | 现有 owner / 代码 / 回归 |
| --- | --- |
| 当前产品与账号/恢复约定 | `docs/gemini-web.md`、`docs/engine-contract.md` |
| 编译与静态 profile | `src/services/clients/gemini-web/native-profiles.mjs`（模型常量在 `src/config/gemini-web.mjs`） |
| MAIN 输入、准备、action、history 与输出 | `src/services/clients/gemini-web/native-runtime.mjs` |
| 自动结构锚点发现与公开脚本检查 | `structural-contract.mjs`、`automatic-contract.mjs`、`runtime-inspection.mjs`（同目录）；`tests/gemini-structural-contract.test.mjs` |
| 专用 tab、三个独立名额、逐请求 hold、同会话排他与只读恢复 | `src/background/gemini-web-service.mjs`、`gemini-web-{journal,tabs,history,maintenance}.mjs`；`tests/gemini-web-service.test.mjs` |
| provider / 统一引擎投影 | `src/background/providers/gemini-web.mjs`、`src/engines/adapters.mjs`、`src/engines/execution-sink.mjs`、`runtime.mjs` |
| 模型就绪与界面 | `src/config/engine-selection.mjs`、`src/popup/components/GeminiWebTab.jsx`、`src/options/SettingsCenter.jsx` |
| HTTP、MCP 等待与恢复 | `scripts/api-server.mjs`、`scripts/lib/gateway-*.mjs`、`scripts/lib/engine-gateway.mjs`、`scripts/mcp-server.mjs` |
| Drafts | `scripts/drafts/gemini.js.txt`、`scripts/drafts/engine-routing.js.txt`、`scripts/sync-drafts-engines.mjs` |
| 各入口的受控回归 | `tests/engine-runtime.test.mjs`；用 `git ls-files tests` 找 `gemini`、`engine`、`drafts`、`mcp` 对应文件 |

## 变化与应取得的证据

- **新增 runtime profile**：公开源码实际调用链、原生实例及核心方法一致；
  核对模型 setter、请求准备、attestation、Send、终态和 history，不只让 readiness 变绿。
- **自动兼容**：`structural-contract.mjs` 对核心对（`m=_b` + `m=vLefie`/`/exm=_b/`）静态提取锚点，
  提交锚点与可选历史锚点解耦；缺核心提交锚点、版本混杂或超限/失败资源读取仍拒绝。
  生产包中的 MAIN 检查函数需独立验证可序列化。
- **提交/完成**：原生 handler 一次；准备期间意外 Send 不再额外提交；
  不能将旧同文 DOM 或父回答与新 terminal action 拼成成功。Stop/最终发布竞态只结束一次。
- **历史/续聊**：覆盖 pinned 与普通列表、分页、刷新/重开、过期 head、缺 produced proof；
  只读 busy/失败保留原 run，读操作不导航 writer 或释放活跃 lease。
- **并发与恢复**：三笔独立发送同时运行，第四笔发送前拒绝；一笔 unknown 后另两笔仍可使用。
  支持一键 review、按 run 释放、重新绑定账号（空闲时）与清理空闲 tab；损坏的本地存储自动恢复而不是永久锁死。
  回收只能关闭隐藏、无草稿且原文档/head 未变化的已完成 writer，不碰活跃或未决页。
- **Drafts**：先落完整 request/key 再 HTTP；丢失 202 后按原 key 找原 run；
  pending 时 Send 只观察。Get/Load Older 保留 Waiting Reply 与生成区外备注。
- **时间/输出**：同一响应身份上的内容与终态一致；live/history 时间来源可不同。
  静态 HTML 不执行站点代码，未知 `nodeType` 降级为可见纯文本。

## 构建和真实环境

按 `CONTRIBUTING.md` 先跑相关测试，再由变化范围决定完整 suite、lint 和四包构建。
从最终 `background.js` 提取所有序列化 Gemini MAIN 函数，确认可单独编译、
无外部 bundler/Babel helper，并在适用的受控 fixture 执行。

核对浏览器扩展详情中的实际路径，再更新那个安装；Reload 后刷新受影响页面。
只改 skill 不更新安装或重启服务。网关脚本有变化才按原参数重启现有 API/MCP，
保留端口、token、访问授权和未决请求账本；检查 bridge 实际健康与连接。
重新生成 Drafts 脚本后需同步更新用户 Drafts 副本（保留地址和 token）。

记录实际覆盖的 runtime、模型、流程和环境（续聊、重启恢复、原生 Drafts、其他浏览器分别核实）。清理临时观察器和测试草稿，保留不确定 run、用户会话和账号保护。

## 离线适配命令

需要固化新编译到 `src/services/clients/gemini-web/native-profiles.mjs` 时，运行：

```sh
npm run gemini:adapt -- "<m=_b URL>" "<m=vLefie URL>" --write
```
