# 小虫 Agent（XiaoChongAgent）

一个跑在本机的 AI 工作台：对话式 Agent + 真实本机操作能力 + 产出闭环。前端 Vue 3 + Vite，本地 Node 服务提供命令执行、文件读写、CORS 代理等能力，AI 生成的网页/文档/图片直接落到固定输出目录并可一键分享。

## 功能总览

### 对话核心
- 流式回复 + 打字机效果，深度思考时间线可视化（问题定义 → 信息盘点 → 方案推演 → 风险与自检 → 结论 五步阶段高亮）
- 多步工具调用（Agentic Loop）：以任务完成为终止条件，支持任务计划参照、停滞检测、空响应/截断续跑、元推理泄漏守卫；30 轮 / 5 分钟仅作安全兜底
- 只读工具整批并行执行（多页抓取/多文件读取提速），写文件与命令类保持串行
- 消息排队（发送时可编辑/删除）、引用回复、↑ 键调出上一条、草稿按会话自动保存
- 上下文用量指示、自动压缩长对话、Esc 渐进取消、发送前敏感操作确认
- 自定义 `/` 快捷指令（设置页增删）

### 内置工具（15 个）
| 类别 | 工具 |
|---|---|
| 本机操作 | `exec_command`（执行命令）、`list_dir`、`read_file`、`write_file`（带时光机回滚） |
| 信息 | `get_current_time`、`calculator`、`uuid_generate` |
| 笔记 | `note_save` / `note_list` / `note_read` / `note_delete` |
| 网络 | `web_search`（内置 Bing/DuckDuckGo，可选 Tavily / Serper API）、`web_fetch`（经本地代理绕过跨域，带正文提取/缓存/超时） |
| 生成 | `generate_image`（文生图，图片内联显示在回复里） |

另支持：
- **自定义 HTTP 工具**：在设置页配置 名称 + URL 模板（`{{参数}}` 占位）+ 方法（GET/POST/PUT/PATCH/DELETE）+ Header + Body，即可注册为新工具供模型自动调用（工具市场雏形）。
- **MCP 服务器**：设置页添加 Streamable HTTP 类型的 MCP 服务器，连接后自动发现其工具并注册为 `mcp_<服务器>_<工具>` 供模型调用（只读工具可并行）。

### 模型管理
- 输入区 🤖 芯片一键切换模型，系统提示词与请求参数同步跟随
- 设置页「模型清单」：每个模型可配独立的服务地址与 API Key，留空跟随全局
- 兼容所有 OpenAI 风格接口（SenseNova / DeepSeek / GLM / OpenAI 等）

### 产出闭环
- AI 生成内容统一写入 `AIFiles/`（web / docs / data / scripts / images / misc 分类），项目骨架文件写入保护
- 右侧面板实时预览生成的网页（源码/渲染双模式）、Markdown
- `write_file` 每次覆盖前自动备份到 `AIFiles/.history/`，代码卡片一键「撤销本次修改」
- **一键发布**：生成的网页/图片一键生成局域网链接 + 二维码，手机扫码即看（`/share` 只读端点，高权限接口仅限回环访问）

### 语音与图像
- 语音输入：MediaRecorder 录音 → 云端转写（SiliconFlow SenseVoice 等 OpenAI 兼容 ASR）
- 文生图：sensenova-u1.6-lite 等 images 接口，对话里说"画一张…"即自动调用

### 可观测
- 设置页「工具调用统计」：按工具记录调用次数、成功率、平均/最长耗时，localStorage 持久化，可一键重置

### 操作流（工作流）
- 多步提示词流水线，步骤间变量传递（`{{输入}}` / `{{上一步输出}}` / `{{步骤名}}`）
- 模板库一键创建；支持每日定时自动运行（应用打开期间生效）

## 快速开始

```bash
npm install
npm run dev        # 开发模式，http://127.0.0.1:5180
```

生产运行：

```bash
npm run build
npm start          # node server.mjs，默认 http://127.0.0.1:3002
```

首次使用到「设置」页配置：
1. **模型服务**：API 地址 + Key + 模型名（任何 OpenAI 兼容接口）
2. 可选：语音识别 Key、图像生成 Key、搜索 API（Tavily/Serper）、自定义工具、模型清单、MCP 服务器

### exec 命令安全策略
`/local/exec` 默认启用命令黑名单，拦截 `format`、`diskpart`、`shutdown`、`bcdedit`、`vssadmin delete`、`cipher /w`、`taskkill /f`、根目录 `del /s /q`、`rm -rf /` 等破坏性命令。可在项目根目录放 `exec-policy.json` 覆盖：

```json
{ "mode": "blocklist", "blocklist": ["正则1", "正则2"] }
{ "mode": "allowlist", "allowlist": ["dir", "git", "npm", "node"] }
```

也支持环境变量 `XIAOCHONG_EXEC_POLICY` 传入同样的 JSON。

## 测试

```bash
npm run dev                       # e2e 依赖 dev server（127.0.0.1:5180）
node test/e2e-composer-features.mjs    # 输入区/模型切换/系统提示词跟随（24 项断言）
node test/e2e-voice-stt.mjs            # 语音转写链路
node test/e2e-image-gen.mjs            # 文生图工具链路
node test/e2e-highlights.mjs           # 回滚/自定义工具/定时/发布 四大亮点（21 项断言）
node test/e2e-stream-code.mjs          # 流式代码卡片
node test/e2e-flow-templates.mjs       # 操作流模板
node test/e2e-entry-scroll.mjs / test/e2e-fail-group.mjs / test/e2e-image-preview.mjs
```

e2e 基于 Playwright（本机 chromium），拦截 `/proxy` 模拟模型响应，无需真实 API Key。

## 架构

```
src/
  views/    ChatView（对话+工具循环） / SettingsView / SkillsView / WorkflowView
  lib/      tools.js（工具注册与执行） llm.js（SSE 流式） md.js（Markdown 渲染）
            stt.js（语音转写） flowRunner.js（操作流引擎） scheduler.js（定时调度）
            mcp.js（MCP 客户端） metrics.js（工具调用统计）
  store/    app.js（全局状态 + localStorage 持久化）
server/
  handlers.mjs  /proxy（CORS 代理 + SSRF 防护） /local/exec|fs（本机能力 + 命令安全策略） /share（只读分享） /local/preview
server.mjs       生产静态服务（与 dev 共用同一套 handlers）
test/            Playwright e2e 测试脚本
```

安全设计：`/local/exec`、`/local/fs` 仅接受回环地址请求；`/share` 严格限制在 `AIFiles/` 目录内且不可访问 `.history`；项目目录内只允许写入 `AIFiles/`；`/proxy` 禁止访问内网/回环地址（SSRF 防护）并带超时与响应大小限制；exec 命令带默认黑名单。

## 已知限制

- 操作流定时只在应用打开期间生效（浏览器应用的天然限制，客户端化后可常驻）
- 浏览器语音识别（Web Speech API）国内 Chrome 不可用，已默认改用云端转写方案
