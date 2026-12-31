// OpenAI 兼容 API 调用（流式），支持工具调用（function calling）

export function normalizeBase(base) {
  let b = String(base || '').trim()
  // 容错：如果直接粘贴了完整端点（含 /chat/completions），自动去掉，只保留到 /v1
  b = b.replace(/(\/chat\/completions)+(\/v1)?\/?$/, '')
  return b.replace(/\/+$/, '')
}

async function doFetch(url, body, signal) {
  const payload = { model: body.model, temperature: body.temperature, messages: body.messages, tools: body.tools }
  if (body.stream) payload.stream = true
  // 深度思考模式（SenseNova Chat 协议）：thinking.enabled + reasoning_effort=max（深度推理档）。
  // 思考内容与正文共享 token 配额，8192 在长思考+多工具轮下会挤占正文导致回答截断，提到 16384；流式已开，避免长思考超时。
  if (body.deepThink) {
    payload.thinking = { type: 'enabled' }
    payload.reasoning_effort = 'max'
    payload.max_tokens = 16384
  }
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + body.apiKey },
    body: JSON.stringify(payload),
    signal,
  })
}

export async function chatCompletion({ baseUrl, apiKey, model, temperature = 0.7, messages, tools, stream, signal, deepThink }) {
  if (!apiKey) throw new Error('尚未配置 API Key，请先到「设置」页填写')
  if (!baseUrl) throw new Error('尚未配置 API 地址，请先到「设置」页填写')
  const body = { model: model || 'gpt-4o-mini', temperature, messages, apiKey, deepThink: !!deepThink }
  if (stream) body.stream = true
  if (tools && tools.length) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters || { type: 'object', properties: {} } },
    }))
  }
  const base = normalizeBase(baseUrl)
  const url = base + '/chat/completions'
  let res
  try {
    res = await doFetch(url, body, signal)
  } catch (e) {
    // 直连被浏览器 CORS/网络拦截时，自动切换到本地开发代理重试（vite dev 模式可用）
    if (e instanceof TypeError && /^https?:\/\//.test(base)) {
      res = await doFetch('/proxy?target=' + encodeURIComponent(url), body, signal)
    } else {
      throw e
    }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    // 常见状态码翻译成人话（原始返回保留在后面便于排查）
    const FRIENDLY = {
      429: 'API 配额已耗尽或触发限流（429）——资源池 tpm 用完了。请等一两分钟再试，或更换模型 / 充值配额。',
      401: 'API Key 无效或未授权（401），请到「设置」页检查密钥。',
      403: '无访问权限（403），请确认密钥是否开通了该模型。',
      404: '接口或模型不存在（404），请检查 API 地址与模型名拼写。',
      500: '模型服务端内部错误（500），请稍后重试。',
      502: '模型服务端网关错误（502），请稍后重试。',
      503: '模型服务暂时不可用（503），请稍后重试。',
    }
    const head = FRIENDLY[res.status] || 'API 返回 ' + res.status
    throw new Error(head + (text ? '（原始返回：' + text.slice(0, 300) + '）' : ''))
  }
  return res
}

/**
 * 流式对话，返回完整结果 { content, toolCalls }
 * @param {object} opts - chatCompletion 参数 + onDelta(chunkText, fullText)
 */
export async function chatStream(opts) {
  const { onDelta, onReasoning, onToolCallDelta, ...rest } = opts
  const res = await chatCompletion({ ...rest, stream: true })
  const reader = res.body && res.body.getReader ? res.body.getReader() : null

  // 兜底：部分厂商收到 stream:true 仍返回普通 JSON，直接按整体解析
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (!reader || ct.includes('application/json')) {
    const json = await res.json()
    const msg = json.choices?.[0]?.message || {}
    const content = msg.content || ''
    const reasoning = msg.reasoning || msg.reasoning_content || ''
    const toolCalls = (msg.tool_calls || []).map((tc) => ({
      id: tc.id || '',
      name: tc.function?.name || '',
      arguments: tc.function?.arguments || '',
    }))
    if (reasoning && onReasoning) onReasoning(reasoning, reasoning)
    if (content && onDelta) onDelta(content, content)
    return { content, reasoning, toolCalls, finishReason: json.choices?.[0]?.finish_reason || '' }
  }

  const decoder = new TextDecoder()
  let buf = ''
  let content = ''
  let reasoning = ''
  let finishReason = ''
  const toolCalls = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    // 兼容 \n\n 与 \r\n\r\n 两种 SSE 分隔（部分厂商如 SenseNova 用 CRLF）
    const chunks = buf.split(/\r?\n\r?\n/)
    buf = chunks.pop()
    for (const chunk of chunks) {
      for (const line of chunk.split(/\r?\n/)) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        const payload = t.slice(5).trim()
        if (payload === '[DONE]') continue
        let json
        try {
          json = JSON.parse(payload)
        } catch {
          continue
        }
        const delta = json.choices?.[0]?.delta || {}
        if (json.choices?.[0]?.finish_reason) finishReason = json.choices[0].finish_reason
        const rText = delta.reasoning || delta.reasoning_content || ''
        if (rText) {
          reasoning += rText
          if (onReasoning) onReasoning(rText, reasoning)
        }
        if (delta.content) {
          content += delta.content
          if (onDelta) onDelta(delta.content, content)
        }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const i = tc.index ?? 0
            if (!toolCalls[i]) toolCalls[i] = { id: '', name: '', arguments: '', idx: i }
            if (tc.id) toolCalls[i].id = tc.id
            if (tc.function?.name) toolCalls[i].name = tc.function.name
            if (tc.function?.arguments) {
              toolCalls[i].arguments += tc.function.arguments
              // 参数增量回调：write_file 的代码卡片用它做流式打字机（边生成边显示）
              if (onToolCallDelta) onToolCallDelta(toolCalls[i])
            }
          }
        }
      }
    }
  }
  return { content, reasoning, finishReason, toolCalls: toolCalls.filter((t) => t && t.name) }
}

/** 非流式快速请求，用于测试连通性 */
export async function chatOnce({ baseUrl, apiKey, model, prompt }) {
  const res = await chatCompletion({
    baseUrl, apiKey, model,
    messages: [{ role: 'user', content: prompt || 'ping' }],
  })
  const json = await res.json()
  return json.choices?.[0]?.message?.content || '(空响应)'
}
