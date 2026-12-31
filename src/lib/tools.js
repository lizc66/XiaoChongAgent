// 内置工具（Agent 可调用的本地能力）
import { nowStr } from './storage.js'
import { state } from '../store/app.js'
import { runWorkflow } from './flowRunner.js'

const NOTES_KEY = 'ai-workbench-notes'

async function postJson(url, data) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error('本地接口错误 HTTP ' + res.status + '（本地文件/命令工具仅在 dev 模式可用）')
  return res.json()
}

function readNotes() {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY)) || []
  } catch {
    return []
  }
}
function writeNotes(n) {
  localStorage.setItem(NOTES_KEY, JSON.stringify(n))
}

// 粗提取 HTML 正文为纯文本，方便模型阅读：优先取 <main>/<article> 主内容，剔除导航/页脚/脚本等噪音，
// 保留 <title> 作为首行（便于模型和来源卡片识别页面主题），并解码数字/命名实体
function decodeHtmlEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…', mdash: '—', ndash: '–', middot: '·' }
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)) } catch { return '' } })
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(parseInt(n, 10)) } catch { return '' } })
    .replace(/&([a-z]+);/gi, (all, k) => (named[k.toLowerCase()] !== undefined ? named[k.toLowerCase()] : all))
}
function htmlToText(html) {
  const raw = String(html || '')
  if (!/<[a-z][\s\S]*>/i.test(raw)) return decodeHtmlEntities(raw).trim()
  // 标题：<title> 或 og:title
  let title = ''
  const tm = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || raw.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
  if (tm) title = decodeHtmlEntities(tm[1].replace(/\s+/g, ' ').trim())
  // 主内容容器：有 main/article 时只取它（去掉页眉页脚/侧栏/导航）
  const mainM = raw.match(/<(article|main)[\s>][\s\S]*<\/\1>/i)
  let s = mainM ? mainM[0] : raw
  s = s
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|nav|footer|header|aside|form|select|button|dialog)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|main|blockquote|pre|table|dt|dd)>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
  s = decodeHtmlEntities(s)
  s = s.replace(/[ \t\u00a0]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').replace(/ *\n */g, '\n').trim()
  if (title && !s.startsWith(title)) s = title + '\n' + s
  return s
}

// 网页抓取缓存：同一 URL 短时间重复抓取直接命中（搜索→精读常重复访问），减少外网请求与被限流
const FETCH_CACHE = new Map() // url -> { text, ts }
const FETCH_CACHE_TTL = 5 * 60 * 1000
const FETCH_CACHE_MAX = 60
function cacheGet(url) {
  const hit = FETCH_CACHE.get(url)
  if (!hit) return ''
  if (Date.now() - hit.ts > FETCH_CACHE_TTL) {
    FETCH_CACHE.delete(url)
    return ''
  }
  return hit.text
}
function cacheSet(url, text) {
  if (FETCH_CACHE.size >= FETCH_CACHE_MAX) FETCH_CACHE.delete(FETCH_CACHE.keys().next().value)
  FETCH_CACHE.set(url, { text, ts: Date.now() })
}
/** 带超时的 fetch（避免单个站点挂起拖住整轮工具调用） */
async function fetchWithTimeout(url, opts = {}, ms = 20000) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    return await fetch(url, { ...opts, signal: ctl.signal })
  } finally {
    clearTimeout(timer)
  }
}

// 行级差异统计：先裁掉公共前后缀（绝大多数修改只动中间一小段），再对中段做 LCS
// 返回 { added, removed }——把旧文变新文需要新增/删除多少行
function diffCounts(oldText, newText) {
  const a = String(oldText || '').replace(/\r/g, '').split('\n')
  const b = String(newText || '').replace(/\r/g, '').split('\n')
  while (a.length && a[a.length - 1] === '') a.pop()
  while (b.length && b[b.length - 1] === '') b.pop()
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let e = 0
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++
  const am = a.slice(s, a.length - e)
  const bm = b.slice(s, b.length - e)
  if (!am.length) return { added: bm.length, removed: 0 }
  if (!bm.length) return { added: 0, removed: am.length }
  const n = am.length
  const m = bm.length
  if (n * m > 4000000) return { added: m, removed: n } // 中段过大放弃精确计算，给出上界
  const w = m + 1
  const dp = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = am[i] === bm[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    }
  }
  const common = dp[0]
  return { added: m - common, removed: n - common }
}

/** 按响应声明的字符集解码响应体（Content-Type 头 → 正文 meta 嗅探）。
 *  很多中文老站点（财经/行情类居多）是 GBK/GB2312 编码，按 UTF-8 强解会满屏 � 乱码 */
async function decodeRes(res) {
  const buf = await res.arrayBuffer()
  let cs = ''
  const m1 = (res.headers.get('content-type') || '').match(/charset=([\w-]+)/i)
  if (m1) cs = m1[1].toLowerCase()
  if (!cs) {
    // 头里没声明：用 UTF-8 宽松解前 2KB 嗅探 <meta charset>（GBK 字节解出的 ASCII 标签部分不受影响）
    const head = new TextDecoder('utf-8').decode(buf.slice(0, 2048))
    const m2 = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)
    if (m2) cs = m2[1].toLowerCase()
  }
  if (/^(gb2312|gbk|gb18030|big5)$/.test(cs)) {
    try {
      return new TextDecoder(cs === 'gb2312' ? 'gbk' : cs).decode(buf)
    } catch { /* 引擎不支持该字符集时退回 UTF-8 */ }
  }
  return new TextDecoder('utf-8').decode(buf)
}

/** 搜索 API：Tavily（POST /search，api_key 在 body） */
async function searchTavily(q, n, apiKey) {
  const res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent('https://api.tavily.com/search'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, query: q, max_results: n, search_depth: 'basic' }),
  }, 20000)
  if (!res.ok) throw new Error('Tavily HTTP ' + res.status)
  const json = await res.json()
  return (json.results || []).map((r) => ({ title: r.title || '', url: r.url || '', snippet: String(r.content || '').slice(0, 200) })).filter((r) => r.url)
}

/** 搜索 API：Serper（POST google.serper.dev/search，X-API-KEY 请求头） */
async function searchSerper(q, n, apiKey) {
  const res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent('https://google.serper.dev/search'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
    body: JSON.stringify({ q, num: n, hl: 'zh-cn' }),
  }, 20000)
  if (!res.ok) throw new Error('Serper HTTP ' + res.status)
  const json = await res.json()
  return (json.organic || []).map((r) => ({ title: r.title || '', url: r.link || '', snippet: String(r.snippet || '').slice(0, 200) })).filter((r) => r.url)
}

export const builtinTools = [
  {
    name: 'exec_command',
    description:
      '在本机执行一条 shell 命令（Windows cmd），返回 stdout/stderr 和退出码。注意：每次执行都是独立进程，cd 不会延续到下一次；要切目录请用 cwd 参数，或写成一条命令（如 cd /d E:\\xxx && dir）。也支持 git、npm、node 等。查看目录内容、确认路径存在时优先用 list_dir 工具，不要用 if exist / echo EXISTS / dir 组合命令绕路。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的命令，如 dir、type file.txt、git status' },
        cwd: { type: 'string', description: '工作目录的绝对路径（推荐传，如 E:\\xxx\\project）' },
      },
      required: ['command'],
    },
    run: async ({ command, cwd }) => {
      const r = await postJson('/local/exec', { command, cwd })
      let out = ''
      if (r.stdout) out += r.stdout
      if (r.stderr) out += (out ? '\n' : '') + '[stderr] ' + r.stderr
      if (r.message) out += (out ? '\n' : '') + '[error] ' + r.message
      if (!out) out = '(命令执行成功，无输出)'
      return `退出码 ${r.code}\n` + out.slice(0, 6000)
    },
  },
  {
    name: 'list_dir',
    parallel: true,
    description:
      '列出本机某个目录下的文件和子目录（含大小）。用户发来一个路径、说 cd 到某目录、或要求查看目录内容时，直接调用本工具，一轮完成。需要查看"目录下所有内容/包含子目录"时，传 depth 参数（2~3）一次性递归返回整棵目录树，严禁逐个子目录一轮一轮地反复调用。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目录绝对路径' },
        depth: { type: 'number', description: '递归深度：1=仅当前层（默认），2~3=递归列出子目录内容。要看全部内容时用 3' },
      },
      required: ['path'],
    },
    run: async ({ path, depth }) => {
      const maxDepth = Math.min(Math.max(Number(depth) || 1, 1), 3)
      const lines = []
      let truncated = false
      async function walk(p, prefix, level) {
        if (truncated) return
        const r = await postJson('/local/fs', { op: 'list', path: p })
        if (r.error) {
          lines.push(`${prefix}(无法读取: ${r.error})`)
          return
        }
        if (!r.items.length) {
          if (level === 1) lines.push('(空目录)')
          return
        }
        for (const it of r.items) {
          if (it.dir) {
            lines.push(`${prefix}[目录] ${it.name}/`)
            if (level < maxDepth) await walk(p.replace(/[\\/]+$/, '') + '/' + it.name, prefix + '  ', level + 1)
          } else {
            lines.push(`${prefix}${it.name}${it.size != null ? ` (${it.size} B)` : ''}`)
          }
          if (lines.length >= 300) {
            lines.push('…(条目过多已截断)')
            truncated = true
            return
          }
        }
      }
      await walk(path, '', 1)
      return lines.join('\n').slice(0, 6000)
    },
  },
  {
    name: 'read_file',
    parallel: true,
    description: '读取本机一个文本文件的内容（最大 2MB）',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: '文件绝对路径' } },
      required: ['path'],
    },
    run: async ({ path }) => {
      const r = await postJson('/local/fs', { op: 'read', path })
      if (r.error) throw new Error(r.error)
      const c = String(r.content || '')
      return c.length > 8000 ? c.slice(0, 8000) + `\n…(共 ${c.length} 字符，已截断)` : c
    },
  },
  {
    name: 'write_file',
    description:
      '把文本内容写入本机文件（覆盖写入，目录不存在会自动创建）。AI 生成的产出文件（网页/文档/数据/脚本/图片等）必须写入固定输出目录 C:\\Users\\李志崇\\Desktop\\XiaoChongAgent\\AIFiles\\ 并按类别分子目录：web\\、docs\\、data\\、scripts\\、images\\、misc\\。例如生成网页写到 AIFiles\\web\\<project-name>\\index.html；相对路径按 AIFiles 目录解析。子目录与文件名一律用英文（小写字母、数字、连字符），禁止中文命名。禁止写该目录以外的 index.html、src\\ 等应用骨架文件（服务端会拒绝）。仅当用户明确给出已有文件的路径并要求修改时，才写用户指定的路径。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件绝对路径' },
        content: { type: 'string', description: '要写入的内容' },
      },
      required: ['path', 'content'],
    },
    run: async ({ path, content }) => {
      // 写入前取旧内容算行级差异，结果里带上 +N -M（供前端"查看源码"展示修改量）
      let diffTag = ''
      try {
        const prev = await postJson('/local/fs', { op: 'read', path })
        if (prev.error) {
          if (/ENOENT|no such/i.test(prev.error)) diffTag = '，新建'
        } else if (typeof prev.content === 'string') {
          const d = diffCounts(prev.content, content)
          diffTag = `，修改 +${d.added} -${d.removed}`
        }
      } catch {}
      const r = await postJson('/local/fs', { op: 'write', path, content })
      if (r.error) throw new Error(r.error)
      // [backup] 行供前端「撤销本次修改」按钮定位时光机备份（服务端写入前自动备份旧内容）
      return `已写入 ${path}（${r.bytes} 字节${diffTag}）` + (r.backup ? `\n[backup]${r.backup}` : '')
    },
  },
  {
    name: 'get_current_time',
    parallel: true,
    description: '获取用户本地的当前日期和时间',
    parameters: { type: 'object', properties: {} },
    run: async () => '当前时间：' + nowStr(),
  },
  {
    name: 'calculator',
    parallel: true,
    description: '计算一个数学表达式，支持 + - * / ( ) % 和小数。仅做纯数学计算。',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string', description: '数学表达式，如 (1+2)*3/4' } },
      required: ['expression'],
    },
    run: async ({ expression }) => {
      if (!/^[\d+\-*/().%\s]*$/.test(String(expression || ''))) {
        throw new Error('表达式只能包含数字和 + - * / ( ) % 运算符')
      }
      // eslint-disable-next-line no-new-func
      const v = Function('"use strict";return (' + expression + ')')()
      return `${expression} = ${v}`
    },
  },
  {
    name: 'note_save',
    description: '保存一条本地笔记（持久存储，跨对话可用）',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '笔记标题（唯一，重复则覆盖）' },
        content: { type: 'string', description: '笔记内容' },
      },
      required: ['title', 'content'],
    },
    run: async ({ title, content }) => {
      const notes = readNotes()
      const exist = notes.find((n) => n.title === title)
      if (exist) {
        exist.content = content
        exist.updatedAt = nowStr()
      } else {
        notes.push({ title, content, createdAt: nowStr() })
      }
      writeNotes(notes)
      return `已保存笔记《${title}》，当前共 ${notes.length} 条笔记`
    },
  },
  {
    name: 'note_list',
    parallel: true,
    description: '列出所有本地笔记的标题和保存时间',
    parameters: { type: 'object', properties: {} },
    run: async () => {
      const notes = readNotes()
      if (!notes.length) return '（暂无笔记）'
      return notes.map((n) => `《${n.title}》（${n.createdAt}）`).join('\n')
    },
  },
  {
    name: 'note_read',
    parallel: true,
    description: '读取指定标题的本地笔记内容',
    parameters: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    },
    run: async ({ title }) => {
      const n = readNotes().find((x) => x.title === title)
      return n ? n.content : `未找到笔记《${title}》`
    },
  },
  {
    name: 'note_delete',
    description: '删除指定标题的本地笔记',
    parameters: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    },
    run: async ({ title }) => {
      const notes = readNotes()
      const idx = notes.findIndex((x) => x.title === title)
      if (idx < 0) return `未找到笔记《${title}》`
      notes.splice(idx, 1)
      writeNotes(notes)
      return `已删除笔记《${title}》`
    },
  },
  {
    name: 'web_search',
    parallel: true,
    description: '联网搜索：把关键词提交给搜索引擎，返回结构化结果列表（编号/标题/链接/摘要）。查资料先用本工具搜索，再用 web_fetch 抓取 1~2 个最相关结果页细读。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词（中文或英文）' },
        count: { type: 'number', description: '返回条数，默认 8，最多 10' },
      },
      required: ['query'],
    },
    run: async ({ query, count }) => {
      const q = String(query || '').trim()
      if (!q) throw new Error('query 不能为空')
      const n = Math.min(Math.max(Number(count) || 8, 3), 10)
      // 设置页配置的搜索 API（Tavily / Serper）优先；未配置或调用失败时回退内置免费引擎
      let searchCfg = {}
      try { searchCfg = (JSON.parse(localStorage.getItem('ai-workbench-data-v2')) || {}).settings || {} } catch {}
      if (searchCfg.searchProvider && searchCfg.searchProvider !== 'builtin' && searchCfg.searchApiKey) {
        try {
          const isTavily = searchCfg.searchProvider === 'tavily'
          const items = (isTavily ? await searchTavily(q, n, searchCfg.searchApiKey) : await searchSerper(q, n, searchCfg.searchApiKey)).slice(0, n)
          if (items.length) {
            return `搜索引擎 ${isTavily ? 'Tavily' : 'Serper'}，「${q}」共 ${items.length} 条结果：\n` +
              items.map((it, i) => `${i + 1}. ${it.title}\n   ${it.url}${it.snippet ? '\n   ' + it.snippet : ''}`).join('\n')
          }
        } catch { /* 搜索 API 失败时回退内置引擎 */ }
      }
      const docOf = (html) => new DOMParser().parseFromString(html, 'text/html')
      // Bing：li.b_algo 里 h2>a 是标题链接，.b_caption p 是摘要
      const parseBing = (html) => {
        const out = []
        for (const li of docOf(html).querySelectorAll('li.b_algo')) {
          const a = li.querySelector('h2 a')
          const href = a ? (a.getAttribute('href') || '') : ''
          if (!/^https?:/.test(href)) continue
          out.push({
            title: (a.textContent || '').trim(),
            url: href,
            snippet: ((li.querySelector('.b_caption p') || li.querySelector('p'))?.textContent || '').trim().slice(0, 120),
          })
        }
        return out
      }
      // DuckDuckGo html 端点：a.result__a 是标题链接（真实地址在 uddg 参数里），.result__snippet 是摘要
      const parseDdg = (html) => {
        const out = []
        for (const a of docOf(html).querySelectorAll('a.result__a')) {
          let href = a.getAttribute('href') || ''
          const m = href.match(/[?&]uddg=([^&]+)/)
          if (m) { try { href = decodeURIComponent(m[1]) } catch { /* 保底用原值 */ } }
          if (!/^https?:/.test(href)) continue
          out.push({
            title: (a.textContent || '').trim(),
            url: href,
            snippet: (a.closest('.result')?.querySelector('.result__snippet')?.textContent || '').trim().slice(0, 120),
          })
        }
        return out
      }
      const engines = [
        { name: 'Bing', url: 'https://www.bing.com/search?q=' + encodeURIComponent(q) + '&count=10&mkt=zh-CN', parse: parseBing },
        { name: 'DuckDuckGo', url: 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), parse: parseDdg },
      ]
      for (const eng of engines) {
        let html = ''
        try {
          let res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent(eng.url), {}, 15000)
          if (!res.ok) res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent(eng.url) + '&ua=min', {}, 15000)
          if (!res.ok) continue
          html = await decodeRes(res)
        } catch { continue }
        let items = []
        try { items = eng.parse(html).slice(0, n) } catch { items = [] }
        if (items.length) {
          return `搜索引擎 ${eng.name}，「${q}」共 ${items.length} 条结果：\n` +
            items.map((it, i) => `${i + 1}. ${it.title}\n   ${it.url}${it.snippet ? '\n   ' + it.snippet : ''}`).join('\n')
        }
      }
      throw new Error('搜索失败：两个搜索引擎都没有返回可用结果，可稍后重试或改用 web_fetch 抓取已知站点')
    },
  },
  {
    name: 'web_fetch',
    parallel: true,
    description: '抓取一个网页 URL 并返回正文文本（自动走本地代理绕过跨域限制；仅支持公开网页，不适用于需要登录的页面）',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: '完整 URL，以 http(s):// 开头' } },
      required: ['url'],
    },
    run: async ({ url }) => {
      if (!/^https?:\/\//.test(String(url || ''))) throw new Error('URL 必须以 http:// 或 https:// 开头')
      const cached = cacheGet(url)
      if (cached) return cached
      let text = ''
      let got = false
      // 第一跳：浏览器直连（能 CORS 过的站最快）
      try {
        const res = await fetchWithTimeout(url, {}, 15000)
        if (res.ok) { text = await decodeRes(res); got = true }
      } catch { /* CORS 拦截或超时，走代理 */ }
      // 第二跳：本地代理（浏览器 UA）
      if (!got) {
        let res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent(url), {}, 20000)
        // 第三跳：部分站点 WAF 见"浏览器 UA 但无 Cookie"就 403，换极简 UA 重试一次
        if (!res.ok && (res.status === 403 || res.status === 502)) {
          res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent(url) + '&ua=min', {}, 20000)
        }
        if (!res.ok) throw new Error('抓取失败，HTTP ' + res.status)
        text = await decodeRes(res)
      }
      text = htmlToText(text)
      if (!text) return '(页面无有效文本内容)'
      // 超长截断：尽量在段落边界处收尾，不把一句话/一个代码块从中间切断
      const LIMIT = 6000
      let out = text
      if (text.length > LIMIT) {
        const cut = text.slice(0, LIMIT)
        const nl = cut.lastIndexOf('\n')
        out = (nl > LIMIT * 0.6 ? cut.slice(0, nl) : cut) + '\n…(内容已截断)'
      }
      cacheSet(url, out)
      return out
    },
  },
  {
    name: 'list_workflows',
    parallel: true,
    description: '列出用户在「操作流」里保存的多步提示词流水线（名称、步骤、定时配置），配合 run_workflow 使用',
    parameters: { type: 'object', properties: {} },
    run: async () => {
      const list = state.workflows || []
      if (!list.length) return '（还没有操作流。用户可在左侧「操作流」页面创建或从模板库新建）'
      return list
        .map((w, i) => {
          const steps = (w.steps || []).map((s) => s.name).join(' → ')
          const sch = w.schedule && w.schedule.enabled ? `（每天 ${w.schedule.time} 定时）` : ''
          return `${i + 1}. ${w.name}${sch}\n   步骤：${steps || '（无）'}`
        })
        .join('\n')
    },
  },
  {
    name: 'run_workflow',
    parallel: false,
    description:
      '运行用户保存的「操作流」（多步提示词流水线，步骤间自动传递变量）。用户说"跑一下周报操作流""执行润色工作流"等时调用。可先 list_workflows 查看有哪些操作流，按名称或序号指定。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '操作流名称（支持部分匹配）或序号（从 1 开始，来自 list_workflows）' },
        input: { type: 'string', description: '本次运行的输入内容（对应步骤里的 {{输入}} 变量）；不传则使用操作流保存的输入' },
      },
      required: ['name'],
    },
    run: async ({ name, input }) => {
      const list = state.workflows || []
      if (!list.length) throw new Error('还没有任何操作流，无法运行')
      const key = String(name || '').trim()
      if (!key) throw new Error('缺少操作流名称')
      let wf = null
      if (/^\d+$/.test(key)) wf = list[Number(key) - 1] || null
      if (!wf) wf = list.find((w) => w.name === key)
      if (!wf) wf = list.find((w) => w.name.includes(key))
      if (!wf) throw new Error('未找到操作流「' + key + '」，可用：' + list.map((w) => w.name).join('、'))
      if (!wf.steps || !wf.steps.length) throw new Error('操作流「' + wf.name + '」没有步骤')
      const wfInput = input !== undefined && String(input).trim() ? String(input) : wf.input || ''
      const runCopy = { ...wf, input: wfInput }
      const results = await runWorkflow(runCopy, {})
      const last = results[results.length - 1]
      const ok = !!last && last.status === 'done'
      // 记录最近一次运行（与手动运行一致，供定时器判断"今天已运行过"）
      wf.lastRunAt = new Date().toISOString()
      wf.lastRunOk = ok
      wf.lastRunAuto = false
      const body = results
        .map((r) => `【${r.name}】${r.status === 'done' ? '' : '（' + (r.error || '失败') + '）'}\n${r.output || ''}`)
        .join('\n\n')
      return `操作流「${wf.name}」运行${ok ? '完成' : '失败'}（共 ${results.length} 步）：\n\n` + body.slice(0, 8000) + (body.length > 8000 ? '\n…（内容已截断）' : '')
    },
  },
  {
    name: 'generate_image',
    parallel: true,
    description:
      'AI 文生图：根据文本描述生成一张图片，返回图片 URL。用户要求画图/生成图片/插画/海报/头像/logo/设计图等视觉内容时调用本工具。拿到 URL 后在回复中原样使用 ![生成图片](URL) 语法展示，并简单说明画面内容。',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '画面描述，尽量具体：主体、动作、场景、艺术风格、色调、氛围、构图' },
        size: { type: 'string', description: '图片尺寸，宽x高像素，如 1024x1024（默认）、2048x2048；不支持的尺寸接口会报错，届时换标准比例重试' },
      },
      required: ['prompt'],
    },
    run: async ({ prompt, size }) => {
      const p = String(prompt || '').trim()
      if (!p) throw new Error('prompt 不能为空：请描述要生成的画面')
      // 图像 API 配置独立于对话模型（服务地址/Key/模型），留空回退：地址用 SenseNova 生图端点、Key 用对话 Key
      let cfg = { baseUrl: '', apiKey: '', model: '' }
      try {
        const s = (JSON.parse(localStorage.getItem('ai-workbench-data-v2')) || {}).settings || {}
        cfg = { baseUrl: s.imgBaseUrl || '', apiKey: s.imgApiKey || s.apiKey || '', model: s.imgModel || '' }
      } catch { /* 设置缺失时用默认值 */ }
      if (!cfg.apiKey) throw new Error('尚未配置 API Key，无法生成图片。请到「设置 → 图像生成」填写')
      const body = {
        model: cfg.model || 'sensenova-u1.6-lite',
        prompt: p,
        n: 1,
        size: /^\d+x\d+$/.test(String(size || '')) ? size : '1024x1024',
        output_format: 'png',
        response_format: 'url',
      }
      // 经本地代理转发（任意 method + 原样 body/headers），规避浏览器 CORS
      const url = '/proxy?target=' + encodeURIComponent((cfg.baseUrl || 'https://token.sensenova.cn/v1').replace(/\/+$/, '') + '/images/generations')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        throw new Error('图像生成失败 HTTP ' + res.status + (t ? '：' + t.slice(0, 300) : ''))
      }
      const r = await res.json()
      const item = (r.data || [])[0] || {}
      if (item.url) {
        return `图片已生成：\n![生成图片](${item.url})\n图片地址：${item.url}\n请在回复中原样使用 ![生成图片](${item.url}) 语法展示图片，并用一两句话描述画面。`
      }
      if (item.b64_json) {
        // base64 数据量太大不能塞进对话，告知模型生成成功即可（界面工具卡里已有提示）
        return '图片已生成（base64 格式，数据过大不便在对话中直接展示）。请告知用户图片已生成成功。'
      }
      throw new Error('接口未返回图片数据：' + JSON.stringify(r).slice(0, 300))
    },
  },
  {
    name: 'uuid_generate',
    parallel: true,
    description: '生成若干个随机 UUID',
    parameters: {
      type: 'object',
      properties: { count: { type: 'number', description: '数量，默认 1，最多 10' } },
    },
    run: async ({ count }) => {
      const n = Math.min(Math.max(Number(count) || 1, 1), 10)
      const out = []
      for (let i = 0; i < n; i++) {
        out.push(crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
        }))
      }
      return out.join('\n')
    },
  },
]

// ---------- 自定义 HTTP 工具：设置页配置（名称/描述/方法/URL模板/参数/Header/Body模板），动态注册为 Agent 可调用工具 ----------

/** 模板替换：{{参数名}} → 实参（缺失时保留原样，便于模型从报错里看到参数名） */
function fillTpl(tpl, args) {
  return String(tpl || '').replace(/\{\{(\w+)\}\}/g, (raw, k) => (args && args[k] != null ? String(args[k]) : raw))
}
/** URL 模板替换：参数值做 encodeURIComponent（防 & 等字符破坏 query 结构） */
function fillUrl(tpl, args) {
  return String(tpl || '').replace(/\{\{(\w+)\}\}/g, (raw, k) => (args && args[k] != null ? encodeURIComponent(String(args[k])) : raw))
}
function buildHttpRunner(t) {
  return async (args) => {
    const method = (t.method || 'GET').toUpperCase()
    const headers = {}
    for (const line of String(t.headers || '').split('\n')) {
      const i = line.indexOf(':')
      if (i > 0 && line.slice(0, i).trim()) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim()
    }
    let res
    if (method === 'GET' || method === 'DELETE' || method === 'HEAD') {
      res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent(fillUrl(t.url, args)), { method, headers }, 30000)
    } else {
      const body = fillTpl(t.body, args)
      if (body && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
      res = await fetchWithTimeout('/proxy?target=' + encodeURIComponent(fillUrl(t.url, args)), { method, headers, body }, 30000)
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error('请求失败 HTTP ' + res.status + (txt ? '：' + txt.slice(0, 200) : ''))
    }
    const text = await decodeRes(res)
    if (!text) throw new Error('接口返回空内容')
    return text.slice(0, 4000) + (text.length > 4000 ? '\n…(内容已截断)' : '')
  }
}

/** 设置页的自定义工具列表 → OpenAI function 形态的工具定义（与 builtinTools 同构，可无缝并入 tools 数组） */
export function buildHttpTools(list) {
  return (list || [])
    .filter((t) => t && t.name && t.url)
    .map((t) => {
      // 参数定义：每行 "名称|说明|必填"
      const params = String(t.params || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((line) => {
          const parts = line.split('|').map((x) => (x || '').trim())
          return { name: parts[0], desc: parts[1] || '', required: /必填|required|^y(es)?$/i.test(parts[2] || '') }
        })
        .filter((p) => p.name)
      const properties = {}
      const required = []
      for (const p of params) {
        properties[p.name] = { type: 'string', description: p.desc }
        if (p.required) required.push(p.name)
      }
      return {
        name: 'http_' + String(t.name).trim().replace(/\W+/g, '_'),
        // GET/HEAD 无副作用，可与其他只读工具并行执行
        parallel: /^(GET|HEAD)$/i.test(String(t.method || 'GET')),
        description:
          String(t.desc || t.name).trim() +
          (params.length ? '。参数：' + params.map((p) => p.name + (p.required ? '（必填）' : '')).join('、') : ''),
        parameters: { type: 'object', properties, required },
        run: buildHttpRunner(t),
      }
    })
}

export async function executeTool(name, args, extraTools) {
  const tool = (extraTools || []).find((t) => t.name === name) || builtinTools.find((t) => t.name === name)
  if (!tool) throw new Error(`未知工具：${name}`)
  return await tool.run(args || {})
}
