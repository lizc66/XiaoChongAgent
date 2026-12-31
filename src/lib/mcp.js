// MCP（Model Context Protocol）客户端：Streamable HTTP 传输，请求经本地 /proxy 转发规避跨域。
// 流程：initialize → notifications/initialized → tools/list；调用：tools/call。
// 每个服务器一个会话（mcp-session-id 缓存在模块级 Map 中）。
import { reactive } from 'vue'

let seq = 0
const sessions = new Map() // serverUrl -> { sessionId, protocolVersion }

/** 解析响应：可能是普通 JSON，也可能是 text/event-stream（取包含指定 id 的 JSON-RPC 结果） */
async function parseRpcResponse(res, id) {
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (ct.includes('text/event-stream')) {
    const text = await res.text()
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim()
      if (!t.startsWith('data:')) continue
      try {
        const j = JSON.parse(t.slice(5).trim())
        if (j && (j.id === id || j.result || j.error)) return j
      } catch {}
    }
    return null
  }
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    // 有些服务返回 SSE 但未带正确 content-type
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim()
      if (!t.startsWith('data:')) continue
      try {
        const j = JSON.parse(t.slice(5).trim())
        if (j && (j.id === id || j.result || j.error)) return j
      } catch {}
    }
    return null
  }
}

function headersOf(server) {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  const extra = String(server.headers || '')
  for (const line of extra.split('\n')) {
    const i = line.indexOf(':')
    if (i > 0 && line.slice(0, i).trim()) h[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  const sess = sessions.get(server.url)
  if (sess && sess.sessionId) h['mcp-session-id'] = sess.sessionId
  if (sess && sess.protocolVersion) h['mcp-protocol-version'] = sess.protocolVersion
  return h
}

async function rpc(server, method, params, { notification = false, timeout = 20000 } = {}) {
  const id = ++seq
  const body = { jsonrpc: '2.0', method }
  if (!notification) body.id = id
  if (params !== undefined) body.params = params
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeout)
  try {
    const res = await fetch('/proxy?target=' + encodeURIComponent(server.url), {
      method: 'POST',
      headers: headersOf(server),
      body: JSON.stringify(body),
      signal: ctl.signal,
    })
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      throw new Error('HTTP ' + res.status + (t ? '：' + t.slice(0, 200) : ''))
    }
    const sid = res.headers.get('mcp-session-id')
    if (sid) {
      const s = sessions.get(server.url) || {}
      s.sessionId = sid
      sessions.set(server.url, s)
    }
    if (notification) return null
    const j = await parseRpcResponse(res, id)
    if (!j) throw new Error('服务器未返回有效响应')
    if (j.error) throw new Error(j.error.message || JSON.stringify(j.error))
    return j.result
  } finally {
    clearTimeout(timer)
  }
}

async function doInitialize(server) {
  const r = await rpc(server, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'xiaochong-agent', version: '0.1.0' },
  })
  const s = sessions.get(server.url) || {}
  s.protocolVersion = (r && r.protocolVersion) || '2025-03-26'
  sessions.set(server.url, s)
  await rpc(server, 'notifications/initialized', {}, { notification: true })
}

/** 拉取服务器的工具列表 */
export async function listMcpTools(server) {
  sessions.delete(server.url)
  await doInitialize(server)
  const r = await rpc(server, 'tools/list', {})
  return (r && r.tools) || []
}

/** 调用 MCP 工具，返回文本结果（拼接 content 里的 text 部分） */
export async function callMcpTool(server, toolName, args) {
  const r = await rpc(server, 'tools/call', { name: toolName, arguments: args || {} }, { timeout: 60000 })
  const content = (r && r.content) || []
  const parts = content
    .map((c) => (c && c.type === 'text' && typeof c.text === 'string' ? c.text : c && c.type === 'resource' && c.resource && c.resource.text ? c.resource.text : ''))
    .filter(Boolean)
  const text = parts.join('\n') || (r && r.structuredContent ? JSON.stringify(r.structuredContent) : '')
  if (r && r.isError) throw new Error(text || 'MCP 工具返回错误')
  return text || '(MCP 工具返回空结果)'
}

// 模块级响应式状态：url -> { status: 'idle'|'loading'|'ready'|'error', tools: [], error: '' }
export const mcpState = reactive({ servers: {} })

/** 同步配置的服务器：启用且未加载的自动连接；已移除的清理状态 */
export async function syncMcpServers(servers) {
  const list = Array.isArray(servers) ? servers : []
  const urls = new Set(list.filter((s) => s && s.enabled && s.url).map((s) => s.url))
  for (const url of Object.keys(mcpState.servers)) {
    if (!urls.has(url)) {
      delete mcpState.servers[url]
      sessions.delete(url)
    }
  }
  await Promise.all(
    list
      .filter((s) => s && s.enabled && s.url)
      .map(async (s) => {
        const key = s.url
        if (mcpState.servers[key] && mcpState.servers[key].status !== 'error' && mcpState.servers[key].status !== 'idle') return
        mcpState.servers[key] = { status: 'loading', tools: [], error: '' }
        try {
          const tools = await listMcpTools(s)
          mcpState.servers[key] = { status: 'ready', tools, error: '' }
        } catch (e) {
          mcpState.servers[key] = { status: 'error', tools: [], error: e.name === 'AbortError' ? '连接超时' : e.message || String(e) }
        }
      })
  )
}

/** 强制重新连接某个服务器 */
export async function refreshMcpServer(server) {
  if (!server || !server.url) return
  mcpState.servers[server.url] = { status: 'loading', tools: [], error: '' }
  try {
    const tools = await listMcpTools(server)
    mcpState.servers[server.url] = { status: 'ready', tools, error: '' }
  } catch (e) {
    mcpState.servers[server.url] = { status: 'error', tools: [], error: e.name === 'AbortError' ? '连接超时' : e.message || String(e) }
  }
}

/** 把已连接的 MCP 工具转成 Agent 工具定义（与 builtinTools 同构） */
export function buildMcpTools(servers) {
  const out = []
  for (const s of Array.isArray(servers) ? servers : []) {
    if (!s || !s.enabled || !s.url) continue
    const st = mcpState.servers[s.url]
    if (!st || st.status !== 'ready') continue
    const prefix = 'mcp_' + String(s.name || 'server').trim().replace(/\W+/g, '_')
    for (const t of st.tools || []) {
      if (!t || !t.name) continue
      out.push({
        name: prefix + '_' + String(t.name).replace(/\W+/g, '_'),
        description: (t.description || t.name) + '（MCP 工具）',
        parameters: t.inputSchema || { type: 'object', properties: {} },
        parallel: !!(t.annotations && t.annotations.readOnlyHint),
        run: async (args) => callMcpTool(s, t.name, args),
      })
    }
  }
  return out
}
