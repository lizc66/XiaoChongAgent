# Tool Use 工具链路架构说明

> 豆包（本项目）的 Agent 工具调用完全遵循标准 Tool Use 协议，六步一一对应到代码。本文档可作为工具链路的架构说明与维护参考。

## 流程总览

```
用户问题 ──► ① 携带 tools 发起请求
                │
                ▼
            ② 模型返回 tool_calls（名称/参数/调用ID）
                │
                ▼
            ③ 解析 arguments JSON
                │
                ▼
            ④ executeTool 按名称分发执行
                │
                ▼
            ⑤ assistant(原声明) + tool(结果, 同一 tool_call_id) 追加进上下文
                │
                ├─ 模型还要工具 → 回到 ②（下一轮）
                └─ 模型不再要工具 → 最终回答
```

## 六步对照表

| 步骤 | 说明 | 对应实现 |
|---|---|---|
| 1. 定义工具与 Schema | 每个工具声明 `name`、`description`（模型靠它决定何时调用）、参数 JSON Schema（类型、必填项），转成 OpenAI function 格式随请求发出 | `src/lib/tools.js` |
| 2. Agent 调用模型 | 首次请求把 system 提示词 + 历史 + 用户问题 + `tools` 一起发出 | `src/views/ChatView.vue` 的 `runAgent` → `chatStream`（`src/lib/llm.js`） |
| 3. 模型返回工具调用请求 | 流式解析 `delta.tool_calls`：按 `index` 累积拼片，还原出完整的 工具名 + arguments JSON 字符串 + 调用 ID | `src/lib/llm.js`（含 `onToolCallDelta` 增量回调） |
| 4. Agent 解析返回值 | 读取 `t.name` 和 `t.id`，`JSON.parse(t.arguments)` 解成对象；流式期间用 `parsePartialArgs` 容错解析不完整 JSON | `src/views/ChatView.vue` |
| 5. Agent 调用工具 | 按名称分发到实际函数，参数展开传入执行：`list_dir` / `read_file` / `write_file` / `exec_command` / `web_fetch` / `get_current_time` | `src/lib/tools.js` 的 `executeTool(name, args)` |
| 6. Agent 再次调用模型 | **保留原 assistant 消息**（含 `tool_calls` 声明），紧跟 `role: 'tool'` 消息、**`tool_call_id` 与声明一一对应**，进入下一轮循环——直到模型不再要工具，产出最终回答 | `src/views/ChatView.vue` 的 `pushToolRounds` |

## 外层控制：熔断护栏（生产 Agent 与教科书示例的差别）

流程之外加了四道护栏，防止模型原地打转：

| 护栏 | 触发条件 | 行为 |
|---|---|---|
| 重复熔断 | 相同「工具 + 参数」反复出现（≥3 次原地打转） | 提前触发强制总结轮 |
| 同工具累计 | 同一工具累计调用 ≥3 次 | 强制总结 |
| 失败熔断 | 某工具连续 2 次失败 | 停止重试，基于已有信息收尾 |
| 轮次上限 | 工具轮次达到 **8 轮**（`MAX_TOOL_ROUNDS`） | 不再提供 tools，强制模型基于已收集结果总结作答 |

强制总结轮会注入指令：不能再调工具，基于已有信息给出最终结论。

## 流式增强：arguments 增量解析

标准流程要等整段 arguments JSON 收完才能解析。豆包在第 4 步做了增强：

- `llm.js` 的 `onToolCallDelta` 在 **arguments 仍在生成时** 就把增量片段回调出去；
- 前端用 `parsePartialArgs` 对不完整 JSON 做容错解析，实时喂给代码卡片打字机（`write_file` 的代码内容边生成边显示）；
- 效果：不用等整段 JSON 收完才看到卡片，写大文件的体验从「憋很久突然全出」变成「边写边长」。

## 上下文配套约定

- 旧轮次工具结果截短到 800 字、最后一轮保留 4000 字（`pushToolRounds` 的分级截断）；
- 历史 `write_file` 的 `content` 参数超 400 字替换为「已写盘 + 路径」占位符，改历史文件时按提示词纪律先 `read_file`；
- 工具轮次随消息归档（`toolCallRounds`），跨轮注入摘要，支持「改动视图」diff 等能力。
