// 全局响应式状态 + localStorage 自动持久化
import { reactive, watch } from 'vue'
import { uid } from '../lib/storage.js'
import { builtinSkills } from '../lib/skills.js'

const KEY = 'ai-workbench-data-v2'

// 默认预配置：商汤 SenseNova（走本地代理绕过 CORS）
const DEFAULT_SETTINGS = {
  baseUrl: '/proxy?target=https://token.sensenova.cn/v1',
  apiKey: '', // 请在「设置」页填写自己的 API Key（不要写进源码）
  model: 'sensenova-6.9-flash',
  temperature: 0.7,
  enableTools: true,
  deepThink: false, // 深度思考模式：开启后请求带 thinking.enabled + reasoning_effort=max
  debugMode: false, // 开发者调试面板：开启才显示模型原始推理文本，默认只展示业务流程摘要
  customCommands: [], // 自定义 "/" 快捷指令：[{ cmd: '/xx', tpl: '消息模板' }]，在设置页增删
  confirmRisky: false, // 发送前确认：消息疑似包含删除/清空等危险指令时先弹窗确认
  modelPresets: [
    // 模型清单：设置页可增删；baseUrl/apiKey 留空 = 跟随上方「模型服务」的全局配置
    { model: 'sensenova-6.9-flash', baseUrl: '', apiKey: '' },
    { model: 'sensenova-6.8-flash-lite', baseUrl: '', apiKey: '' },
    { model: 'deepseek-flash', baseUrl: '', apiKey: '' },
    { model: 'glm-5.3', baseUrl: '', apiKey: '' },
    { model: 'gpt-4o-mini', baseUrl: '', apiKey: '' },
    { model: 'gpt-4o', baseUrl: '', apiKey: '' },
    { model: 'deepseek-chat', baseUrl: '', apiKey: '' },
    { model: 'moonshot-v1-8k', baseUrl: '', apiKey: '' },
    { model: 'qwen-plus', baseUrl: '', apiKey: '' },
    { model: 'glm-4-flash', baseUrl: '', apiKey: '' },
  ],
  sttBaseUrl: 'https://api.siliconflow.cn/v1', // 语音识别服务地址（OpenAI /audio/transcriptions 兼容）
  sttApiKey: '', // 语音识别 API Key（与对话模型 Key 相互独立）
  sttModel: 'FunAudioLLM/SenseVoiceSmall', // 语音识别模型：SenseVoiceSmall 免费额度、中文准
  imgBaseUrl: 'https://token.sensenova.cn/v1', // 图像生成服务地址（OpenAI /images/generations 兼容）
  imgApiKey: '', // 图像生成 API Key（留空复用上方对话模型的 Key）
  imgModel: 'sensenova-u1.6-lite', // 图像生成模型：商汤日日新文生图
  httpTools: [], // 自定义 HTTP 工具：[{ name, desc, method, url, params, headers, body }]，设置页增删，动态注册为 Agent 工具
  searchProvider: 'builtin', // 联网搜索服务：builtin（Bing/DuckDuckGo 免费抓取）| tavily | serper
  searchApiKey: '', // 搜索 API Key（Tavily / Serper 需要；内置免费引擎留空即可）
  mcpServers: [], // MCP 服务器：[{ name, url, headers, enabled }]，连接后其工具自动注册为 Agent 工具
}

function initial() {
  return {
    activeView: 'chat', // chat | workflow | skills | settings
    activeConversationId: null,
    activeWorkflowId: null,
    settings: { ...DEFAULT_SETTINGS },
    conversations: [],
    workflows: [],
    skills: builtinSkills.map((s) => ({ ...s })),
  }
}

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return initial()
    const data = JSON.parse(raw)
    const base = initial()
    const settings = { ...base.settings, ...(data.settings || {}) }
    delete settings.modelHistory // 已废弃的历史字段：避免旧数据残留并在下拉里"复活"已删除的模型
    // 旧版模型清单是字符串数组（无独立服务商配置）→ 迁移为对象结构，地址/Key 留空跟随全局
    settings.modelPresets = normalizePresets(settings.modelPresets)
    return {
      ...base,
      ...data,
      settings,
      skills: Array.isArray(data.skills) && data.skills.length ? data.skills : base.skills,
      // 旧操作流无 schedule 字段 → 补默认值（定时运行）
      workflows: (Array.isArray(data.workflows) ? data.workflows : []).map((w) => ({
        ...w,
        schedule: { enabled: false, time: '08:00', ...(w.schedule || {}) },
      })),
    }
  } catch {
    return initial()
  }
}

/** 模型清单归一化：兼容 string[]（旧版）与对象数组，剔除无效项 */
function normalizePresets(list) {
  return (Array.isArray(list) ? list : [])
    .map((p) =>
      typeof p === 'string'
        ? { model: p, baseUrl: '', apiKey: '' }
        : { model: (p && p.model) || '', baseUrl: (p && p.baseUrl) || '', apiKey: (p && p.apiKey) || '' }
    )
    .filter((p) => p.model)
}

export const state = reactive(load())

let timer = null
watch(
  state,
  () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(state))
      } catch {}
    }, 300)
  },
  { deep: true }
)

// 模型配置变更提示：往当前会话插入一条系统提示（role: sysnote，仅 UI 展示，buildApiMessages 会跳过、不进 API 上下文）
// 防抖合并：设置页逐字输入时只记最终结果，1.2s 内的连续变更合并为一条（保留最初的旧值）
let modelNoteTimer = null
let modelChange = null // { from, to }
watch(
  () => state.settings.model,
  (nv, ov) => {
    if (!nv || !ov || nv === ov) return
    if (!modelChange) modelChange = { from: ov }
    modelChange.to = nv
    clearTimeout(modelNoteTimer)
    modelNoteTimer = setTimeout(() => {
      const { from, to } = modelChange || {}
      modelChange = null
      if (!from || from === to) return
      const conv = state.conversations.find((c) => c.id === state.activeConversationId)
      if (!conv) return
      conv.messages.push({
        id: uid(),
        role: 'sysnote',
        content: `⚙️ 模型配置已更新：${from} → ${to}。之后的回复将使用新配置；历史回答里的旧模型名只是当时的配置记录，不代表当前配置。`,
      })
    }, 1200)
  }
)

export function newConversation() {
  const conv = { id: uid(), title: '新对话', createdAt: Date.now(), messages: [] }
  state.conversations.unshift(conv)
  state.activeConversationId = conv.id
  return conv
}

/** 新建操作流；传入模板（src/lib/flowTemplates.js）则一键套用其名称与全部步骤 */
export function newWorkflow(tpl) {
  const wf = {
    id: uid(),
    name: tpl ? tpl.name : '未命名操作流',
    input: '',
    steps: tpl
      ? tpl.steps.map((s) => ({ id: uid(), name: s.name, prompt: s.prompt }))
      : [{ id: uid(), name: '第一步', prompt: '{{输入}}' }],
    schedule: { enabled: false, time: '08:00' }, // 定时运行：每天到达该时间自动执行（应用需保持打开）
  }
  state.workflows.unshift(wf)
  state.activeWorkflowId = wf.id
  return wf
}
