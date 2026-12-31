# Tool Use 工具链路架构说明

> 小虫 Agent（XiaoChongAgent）的 Agent 工具调用完全遵循标准 Tool Use 协议，并在其上扩展了并行执行、任务完成驱动循环、自定义工具、MCP 接入与安全护栏。本文档可作为工具链路的架构说明与维护参考。

## 流程总览

```
用户问题 ──► ① 携带 tools 发起请求（builtin + 自定义 HTTP + MCP）
                │
                ▼
            ② 模型返回 tool_calls（名称/参数/调用ID）
                │
                ▼
            ③ 解析/修复 arguments JSON（parseToolArgs）
                │
                ▼
            ④ 判断整批是否只读 → 并行 Promise.all / 串行 executeTool
                │
                ▼
            ⑤ assistant(原声明) + tool(结果, 同一 tool_call_id) 追加进上下文
                │
                ├─ 模型还要工具 → 回到 ②（下一轮，注入计划/进度/停滞提示）
                └─ 模型不再要工具 → 最终回答（含续跑与泄漏守卫）
```

## 六步对照表

| 步骤 | 说明 | 对应实现 |
|---|---|---|
| 1. 定义工具与 Schema | 每个工具声明 `name`、`description`、参数 JSON Schema，转成 OpenAI function 格式随请求发出；只读工具额外带 `parallel: true` 标记 | `src/lib/tools.js`（`builtinTools`、`buildHttpTools`）、`src/lib/mcp.js`（`buildMcpTools`） |
| 2. Agent 调用模型 | 请求包含 system 提示词 + 历史 + 用户问题 + `tools`（工具关闭或最终兜底轮时为空） | `src/views/ChatView.vue` 的 `runAgent` → `chatStream`（`src/lib/llm.js`） |
| 3. 模型返回工具调用请求 | 流式解析 `delta.tool_calls`：按 `index` 累积拼片，还原完整工具名 + arguments JSON 字符串 + 调用 ID；同时捕获 `finish_reason` | `src/lib/llm.js`（含 `onToolCallDelta` 增量回调） |
| 4. Agent 解析返回值 | `parseToolArgs`：先 `JSON.parse`，失败时去 ```json 包裹、截取 `{...}`、清理尾逗号再解析；流式期间用 `parsePartialArgs` 容错解析不完整 JSON | `src/views/ChatView.vue` |
| 5. Agent 调用工具 | 按名称分发：`executeTool(name, args, [...httpTools, ...mcpTools])`；整批均为只读工具时并行执行，含写/命令类时按顺序串行 | `src/lib/tools.js` 的 `executeTool`、`ChatView.vue` 的 `isParallelTool` |
| 6. Agent 再次调用模型 | **保留原 assistant 消息**（含 `tool_calls` 声明），紧跟 `role: 'tool'` 消息、**`tool_call_id` 与声明一一对应**，进入下一轮循环 | `src/views/ChatView.vue` 的 `pushToolRounds` |

## 内置工具清单（17 个）

| 类别 | 工具 |
|---|---|
| 本机操作 | `exec_command`（受命令安全策略约束）、`list_dir`、`read_file`、`write_file`（带时光机备份） |
| 信息 | `get_current_time`、`calculator`、`uuid_generate` |
| 笔记 | `note_save` / `note_list` / `note_read` / `note_delete` |
| 网络 | `web_search`（内置 Bing/DuckDuckGo，可选 Tavily / Serper API）、`web_fetch`（正文提取/缓存/超时） |
| 生成 | `generate_image` |
| 操作流 | `list_workflows`、`run_workflow`（运行用户保存的多步流水线） |

另有三类动态工具：
- **自定义 HTTP 工具**：设置页配置名称/描述/方法（GET/POST/PUT/PATCH/DELETE）/URL 模板/参数/Header/Body，经 `/proxy` 转发；GET/HEAD 标记为可并行。
- **MCP 工具**：设置页添加 Streamable HTTP 服务器，连接后自动发现并注册为 `mcp_<服务器>_<工具>`；`annotations.readOnlyHint` 为真时可并行。
- **操作流工具**：`list_workflows` 列出已保存的操作流，`run_workflow` 按名称/序号执行（支持 `input` 覆盖）。

## 外层控制：任务完成驱动循环（替代轮数熔断）

`runAgent` 以「任务完成」为终止条件，模型自己判断完成并给出最终答案：

| 机制 | 触发条件 | 行为 |
|---|---|---|
| 任务计划 | 首轮工具调用前模型给出的计划 | 存入 `m.plan`，后续每轮注入作为进度参照 |
| 进度提示 | 每轮工具执行后（`round > 0`） | 注入「已完成 N 轮，评估是否完成：完成则直接输出最终答案，未完成继续下一步」 |
| 停滞检测 | 相同「调用 + 结果」连续重复，或整轮工具全部失败 | 注入换策略/说明阻塞提示，**不强制停止**；连续多轮重复时要求停止重复并基于现有信息作答 |
| 空响应续跑 | 模型返回空内容 | 自动续跑（最多 2 次） |
| 长度截断续写 | `finishReason` 为 `length` / `max_tokens` | 累积已有正文继续请求剩余内容（最多 2 次） |
| 元推理泄漏守卫 | 正文出现「工具调用次数已达上限 / 本轮无法写盘」等自述文本 | 丢弃该文本并带提示重试一次 |
| 安全预算兜底 | 工具轮 ≥ 30 轮 或 累计工具耗时 ≥ 5 分钟 | 进入最终轮（不给 tools），要求基于已有信息输出最终答案并说明未完成部分 |

## 流式增强：arguments 增量解析

- `llm.js` 的 `onToolCallDelta` 在 **arguments 仍在生成时** 就把增量片段回调出去；
- 前端用 `parsePartialArgs` 对不完整 JSON 容错解析，实时喂给代码卡片打字机（`write_file` 的代码内容边生成边显示）；
- 效果：写大文件的体验从「憋很久突然全出」变成「边写边长」。

## 上下文配套约定

- 旧轮次工具结果截短到 800 字、最后一轮保留 4000 字（`pushToolRounds` 的分级截断）；
- 历史 `write_file` 的 `content` 参数超 400 字替换为「已写盘 + 路径」占位符，改历史文件时按提示词纪律先 `read_file`；
- 工具轮次随消息归档（`toolCallRounds`），跨轮注入摘要，支持「改动视图」diff 等能力；
- 会话超长时自动滚动摘要压缩（保留最近 8 条原文，其余压成 ≤600 字要点）；
- 过程脚本（`AIFiles/scripts/` 或同消息内被执行过的 `.py/.sh/.bat/.cmd/.ps1`）不在对话里展示代码卡片。

## 安全与可观测

- **exec 安全策略**（`server/handlers.mjs`）：默认黑名单拦截 `format`、`diskpart`、`shutdown`、`bcdedit`、`vssadmin delete`、`cipher /w`、`taskkill /f`、根目录 `del /s /q`、`rm -rf /` 等；可用项目根目录 `exec-policy.json` 或环境变量 `XIAOCHONG_EXEC_POLICY` 覆盖为 `allowlist` 模式。
- **SSRF 防护**：`/proxy` 校验目标字面 IP 与 DNS 解析结果，禁止回环/内网/链路本地/保留地址；重定向每跳校验；带空闲超时与响应体大小上限。
- **工具调用统计**（`src/lib/metrics.js`）：按工具记录调用次数、成功/失败、平均与最长耗时，设置页「工具调用统计」展示，可重置。
