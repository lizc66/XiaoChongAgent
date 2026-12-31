// 共享服务端逻辑：本地 CORS 代理 + 本机能力 API
// 被 vite.config.js（dev / preview）与 server.mjs（生产静态服务器）共同复用，
// 保证「npm run dev」「vite preview」「node server.mjs」三种运行方式下 /proxy 与 /local/* 行为完全一致。
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import dns from 'node:dns/promises'
import net from 'node:net'
import { exec as childExec } from 'node:child_process'
import fs from 'node:fs'
import nodePath from 'node:path'
import iconv from 'iconv-lite'

/** SSRF 防护：判断 IP 是否属于内网/回环/链路本地/保留地址（代理不得访问这些目标） */
function isPrivateAddress(ip) {
  const family = net.isIP(ip)
  if (family === 4) {
    const p = ip.split('.').map(Number)
    const [a, b] = p
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64/10
    if (a === 169 && b === 254) return true // 链路本地
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 192 && b === 0 && (p[2] === 0 || p[2] === 2)) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a === 198 && b === 51 && p[2] === 100) return true
    if (a === 203 && b === 0 && p[2] === 113) return true
    return false
  }
  if (family === 6) {
    const s = ip.toLowerCase()
    if (s === '::' || s === '::1') return true
    if (s.startsWith('::ffff:')) return isPrivateAddress(s.slice(7)) // IPv4 映射
    if (s.startsWith('fc') || s.startsWith('fd')) return true // 唯一本地 fc00::/7
    if (/^fe[89ab]/.test(s)) return true // 链路本地 fe80::/10
    if (s.startsWith('ff')) return true // 组播
    if (s.startsWith('2001:db8')) return true // 文档
    return false
  }
  return true // 非法地址按私有处理
}

/** 解析目标主机并校验：域名解析出的所有地址都不能是私有地址（防 DNS 指向内网 / 直接写内网 IP） */
async function assertPublicTarget(t) {
  const host = t.hostname.replace(/^\[|\]$/g, '')
  if (!host) throw new Error('目标地址缺少主机名')
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error('禁止代理访问本机地址')
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('禁止代理访问内网/回环地址：' + host)
    return
  }
  let addrs = []
  try {
    addrs = await dns.lookup(host, { all: true })
  } catch (e) {
    throw new Error('域名解析失败：' + host)
  }
  if (!addrs.length) throw new Error('域名解析失败：' + host)
  for (const a of addrs) {
    if (isPrivateAddress(a.address)) throw new Error('目标域名解析到内网/回环地址，已拦截：' + host)
  }
}

// ---------- exec_command 命令安全策略 ----------
// 默认黑名单拦截破坏性命令；可在项目根目录放 exec-policy.json 覆盖（{ mode:'blocklist'|'allowlist', blocklist:[正则...], allowlist:[命令名...] }），
// 也可用环境变量 XIAOCHONG_EXEC_POLICY 传 JSON。allowlist 模式下每条命令（按 && / || / & / ; / | 分段）的首个命令名必须在白名单里。
const DEFAULT_EXEC_POLICY = {
  mode: 'blocklist',
  allowlist: ['dir', 'type', 'echo', 'cd', 'mkdir', 'copy', 'move', 'ren', 'del', 'findstr', 'where', 'git', 'npm', 'npx', 'node', 'python', 'python3', 'pip', 'set', 'chcp'],
  blocklist: [
    '\\bformat\\s+[a-z]:',
    '\\bdiskpart\\b',
    '\\bshutdown\\b',
    '\\brestart-computer\\b',
    '\\bmkfs\\b',
    '\\breg\\s+delete\\s+(hklm|hkcu)\\b',
    '\\bbcdedit\\b',
    '\\bvssadmin\\s+delete\\b',
    '\\bcipher\\s+/w\\b',
    '\\btaskkill\\b[^&|]*/f',
    '\\b(del|rd|rmdir)\\s+[^&|]*\\/s\\s+\\/q\\s+[a-z]:\\\\?(\\s|$)',
    '\\brm\\s+-[a-z]*r[a-z]*\\s+\\/(\\s|$)',
    '\\bicacls\\b[^&|]*/deny\\b',
  ],
}

function loadExecPolicy() {
  let p = { ...DEFAULT_EXEC_POLICY, allowlist: [...DEFAULT_EXEC_POLICY.allowlist], blocklist: [...DEFAULT_EXEC_POLICY.blocklist] }
  try {
    const file = nodePath.join(process.cwd(), 'exec-policy.json')
    if (fs.existsSync(file)) {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (j && typeof j === 'object') {
        if (j.mode === 'allowlist' || j.mode === 'blocklist') p.mode = j.mode
        if (Array.isArray(j.allowlist)) p.allowlist = j.allowlist.map(String)
        if (Array.isArray(j.blocklist)) p.blocklist = j.blocklist.map(String)
      }
    }
    if (process.env.XIAOCHONG_EXEC_POLICY) {
      const j = JSON.parse(process.env.XIAOCHONG_EXEC_POLICY)
      if (j && typeof j === 'object') {
        if (j.mode === 'allowlist' || j.mode === 'blocklist') p.mode = j.mode
        if (Array.isArray(j.allowlist)) p.allowlist = j.allowlist.map(String)
        if (Array.isArray(j.blocklist)) p.blocklist = j.blocklist.map(String)
      }
    }
  } catch {}
  return p
}

/** 返回拦截原因；空串表示放行 */
function checkExecPolicy(command) {
  const cmd = String(command || '')
  const p = loadExecPolicy()
  for (const re of p.blocklist) {
    try {
      if (new RegExp(re, 'i').test(cmd)) {
        return '命令命中安全黑名单（' + re + '），已被拦截。如确需执行，请在项目根目录配置 exec-policy.json 调整策略。'
      }
    } catch {}
  }
  if (p.mode === 'allowlist') {
    const segs = cmd.split(/&&|\|\||[&;|\n]/).map((s) => s.trim()).filter(Boolean)
    const allow = new Set(p.allowlist.map((x) => x.toLowerCase()))
    for (const seg of segs) {
      const first = seg.split(/\s+/)[0].replace(/^["']|["']$/g, '').toLowerCase()
      if (!allow.has(first)) {
        return '命令「' + first + '」不在 exec 白名单内（当前策略 mode=allowlist）。可在项目根目录 exec-policy.json 中把该命令加入 allowlist。'
      }
    }
  }
  return ''
}

/** 是否来自本机回环地址（/local/exec、/local/fs 是高权限接口，只允许本机调用） */
function isLocalReq(req) {
  const addr = req.socket.remoteAddress || ''
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

/** 本机 LAN IPv4（发布分享链接用）：跳过不可路由的链路本地地址（169.254.*），优先私网段；取不到返回空串 */
function lanIPv4() {
  const candidates = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family !== 'IPv4' || ni.internal) continue
      if (ni.address.startsWith('169.254.')) continue // 链路本地（未连网的 APIPA），扫不到
      candidates.push(ni.address)
    }
  }
  // 优先最常见的私网段：192.168 > 10. > 172.16-31
  return (
    candidates.find((a) => a.startsWith('192.168.')) ||
    candidates.find((a) => a.startsWith('10.')) ||
    candidates.find((a) => /^172\.(1[6-9]|2\d|3[01])\./.test(a)) ||
    candidates[0] ||
    ''
  )
}

/** 只读分享端点：GET /share/<encodeURIComponent(绝对路径)> → 以静态资源方式返回 AIFiles 内的文件。
 *  局域网可访问（发布链接给手机/同事打开），但严格限制在 AIFiles 输出目录内，且 /local/* 高权限接口已加回环校验。 */
export function handleShare(req, res, url) {
  if (url.pathname !== '/share' && !url.pathname.startsWith('/share/')) return false
  const enc = url.pathname.slice('/share/'.length)
  let abs
  try {
    abs = nodePath.resolve(decodeURIComponent(enc))
  } catch {
    res.statusCode = 400
    res.end('bad path')
    return true
  }
  const OUTPUT_ROOT = nodePath.resolve(nodePath.join(process.cwd(), 'AIFiles'))
  const rel = nodePath.relative(OUTPUT_ROOT, abs)
  if (!rel || rel.startsWith('..') || nodePath.isAbsolute(rel) || rel.split(nodePath.sep).includes('.history')) {
    res.statusCode = 403
    res.end('share 仅支持 AIFiles 目录内的文件')
    return true
  }
  servePreview(abs, res)
  return true
}

/** 局域网分享信息（仅本机可查）：返回 LAN IPv4 与当前端口，前端拼发布链接 */
export function handleLanInfo(req, res, url) {
  if (url.pathname !== '/local/laninfo') return false
  if (!isLocalReq(req)) {
    res.statusCode = 403
    res.end('forbidden')
    return true
  }
  const port = url.port || (req.headers.host || '').split(':')[1] || ''
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ ip: lanIPv4(), port }))
  return true
}

/** 本地 CORS 代理：/proxy?target=<完整地址>（可选 &ua=min 用极简 UA 绕 WAF） */
export function handleProxy(req, res, url) {
  if (url.pathname !== '/proxy') return false
  const target = url.searchParams.get('target')
  if (!target || !/^https?:\/\//.test(target)) {
    res.statusCode = 400
    res.end('missing or invalid target')
    return true
  }
  const chunks = []
  // 客户端中途断开（停止生成/关页面）时请求体读取会抛错，吞掉即可——响应随后会因 res 关闭而终结
  req.on('error', () => {})
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    // ua=min：部分站点 WAF 见"浏览器 UA 但无 Cookie"就发 403 挑战页，换成极简 UA 反而放行
    forward(req.method, target, req.headers, body, res, 0, url.searchParams.get('ua') === 'min').catch(() => {
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 502
        res.end('proxy error')
      }
    })
  })
  return true
}

async function forward(method, target, origHeaders, body, res, depth, uaMin) {
  let t
  try {
    t = new URL(target)
  } catch {
    res.statusCode = 400
    res.end('invalid target url')
    return
  }
  if (!/^https?:$/.test(t.protocol)) {
    res.statusCode = 400
    res.end('only http/https supported')
    return
  }
  if (depth > 5) {
    res.statusCode = 508
    res.end('too many redirects')
    return
  }
  // SSRF 防护：每一跳（含重定向目标）都校验，禁止访问本机/内网/保留地址
  try {
    await assertPublicTarget(t)
  } catch (e) {
    if (!res.headersSent && !res.writableEnded) {
      res.statusCode = 403
      res.end('proxy blocked: ' + e.message)
    }
    return
  }
  const mod = t.protocol === 'https:' ? https : http
  const headers = { ...origHeaders, host: t.host }
  delete headers.origin
  delete headers.referer
  delete headers['accept-encoding'] // 避免上游返回压缩体前端无法解压（fetch 会自动解，但流式转发更稳妥）
  // 清掉发给 localhost 的语义头（sec-fetch-* 暴露自动化特征、语义对目标站错乱），
  // 补上中文偏好，让目标站把它当普通浏览器访问，降低 502/403 概率
  for (const h of Object.keys(headers)) {
    if (/^sec-fetch-/.test(h)) delete headers[h]
  }
  headers['accept-language'] = 'zh-CN,zh;q=0.9,en;q=0.8'
  if (uaMin) headers['user-agent'] = 'curl/8.9.1'
  const preq = mod.request(
    t,
    // ecdhCurve 固定为 prime256v1：部分站点（如 sz.gov.cn）的 TLS 实现收到完整曲线清单会握手报错 bad ecpoint，
    // 固定单曲线即可正常协商（prime256v1 全站通用）
    { method, headers, ecdhCurve: 'prime256v1' },
    (pres) => {
      const status = pres.statusCode || 502
      // 上游响应流中途出错（如 SSE 传输中连接被重置）：必须自己消化 error 事件，
      // 否则 Node 会以 Unhandled 'error' event 抛出未捕获异常，把整个 dev/生产进程打崩
      pres.on('error', () => {
        if (!res.writableEnded) res.destroy() // 客户端感知到流中断（前端表现为一次可重试的失败），但服务端进程存活
      })
      // 服务端跟随重定向
      if ([301, 302, 303, 307, 308].includes(status) && pres.headers.location) {
        pres.resume() // 丢弃当前响应体
        let loc
        try {
          loc = new URL(pres.headers.location, t).toString()
        } catch {
          pres.destroy()
          if (!res.headersSent) {
            res.statusCode = 502
            res.end('bad redirect location')
          }
          return
        }
        let nextMethod = method
        let nextBody = body
        if (status === 303 || (status === 301 && method === 'POST') || (status === 302 && method === 'POST')) {
          nextMethod = 'GET'
          nextBody = Buffer.alloc(0)
        }
        delete headers['content-length']
        forward(nextMethod, loc, headers, nextBody, res, depth + 1, uaMin)
        return
      }
      // 双写保护：响应头已发出（或响应已结束）就不再 writeHead，避免 "Cannot set headers after sent"
      if (res.headersSent || res.writableEnded) {
        pres.destroy()
        return
      }
      const h = { ...pres.headers }
      // 外链预览：右侧面板的 iframe 经 /proxy 加载外部页面，
      // 上游的 X-Frame-Options / CSP 会阻止嵌入，本地预览场景直接剥掉
      delete h['x-frame-options']
      delete h['content-security-policy']
      delete h['content-length'] // 可能因大小限制被截断，避免长度声明与实际不符
      h['access-control-allow-origin'] = '*'
      res.writeHead(status, h)
      // 响应体大小上限：SSE 流式响应不限制（对话模型需要长连接）；其余响应超过上限直接中断
      const isStream = /text\/event-stream/i.test(String(pres.headers['content-type'] || ''))
      if (!isStream) {
        let bytes = 0
        pres.on('data', (chunk) => {
          bytes += chunk.length
          if (bytes > MAX_PROXY_BYTES) {
            pres.destroy()
            if (!res.writableEnded) {
              res.destroy(new Error('响应体超过大小上限'))
            }
          }
        })
      }
      pres.pipe(res) // 流式转发
    }
  )
  // 上游空闲超时：长时间无数据（含连接挂起）则中断，避免请求永久占用连接
  preq.setTimeout(UPSTREAM_IDLE_TIMEOUT, () => preq.destroy(new Error('上游响应超时（' + UPSTREAM_IDLE_TIMEOUT / 1000 + 's）')))
  preq.on('error', (e) => {
    if (res.writableEnded) return
    if (!res.headersSent) {
      res.statusCode = 502
      res.end('proxy error: ' + e.message)
    } else {
      res.destroy()
    }
  })
  // 客户端提前断开（用户停止生成/关闭页面）：及时销毁上游请求，释放连接
  res.on('close', () => {
    if (!res.writableEnded) preq.destroy()
  })
  if (body && body.length) preq.write(body)
  preq.end()
}

const UPSTREAM_IDLE_TIMEOUT = 90 * 1000 // 上游空闲超时（毫秒）
const MAX_PROXY_BYTES = 50 * 1024 * 1024 // 非流式响应体上限 50MB

// 预览接口支持的文件类型（按扩展名映射 Content-Type，相对路径的 css/js/图片也能加载）
export const PREVIEW_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  // 文本类源文件：前端源码视图 / Markdown 文档视图按文本 fetch 渲染
  '.md': 'text/plain; charset=utf-8',
  '.markdown': 'text/plain; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.jsx': 'text/plain; charset=utf-8',
  '.vue': 'text/plain; charset=utf-8',
  '.java': 'text/plain; charset=utf-8',
  '.go': 'text/plain; charset=utf-8',
  '.c': 'text/plain; charset=utf-8',
  '.cpp': 'text/plain; charset=utf-8',
  '.h': 'text/plain; charset=utf-8',
  '.rs': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.bat': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.ini': 'text/plain; charset=utf-8',
  '.xml': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

export function servePreview(abs, res) {
  try {
    const stat = fs.statSync(abs)
    if (!stat.isFile()) {
      res.statusCode = 400
      res.end('not a file')
      return
    }
    if (stat.size > 50 * 1024 * 1024) {
      res.statusCode = 413
      res.end('file too large')
      return
    }
    const type = PREVIEW_TYPES[nodePath.extname(abs).toLowerCase()]
    if (!type) {
      res.statusCode = 415
      res.end('unsupported file type')
      return
    }
    res.setHeader('Content-Type', type)
    fs.createReadStream(abs).pipe(res)
  } catch (e) {
    res.statusCode = 404
    res.end('not found: ' + e.message)
  }
}

/** 本机能力 API（仅 localhost，非回环请求一律 403——发布分享后 /share 对局域网开放，exec/fs 必须锁死）：
 *  GET  /local/preview/<绝对路径> → 以静态资源方式返回文件（供 iframe 预览 AI 生成的 HTML）
 *  GET  /local/laninfo → { ip, port } 局域网分享信息
 *  POST /local/exec {command, cwd} → 执行 shell 命令
 *  POST /local/fs  {op: list|read|write|restore|history, path, content, backup} → 文件操作 */
export async function handleLocalApi(req, res, url) {
  // 文件预览：GET 请求，无需解析 body。路径形如 /local/preview/C:/dir/file.html
  if (url.pathname.startsWith('/local/preview/')) {
    servePreview(decodeURIComponent(url.pathname.slice('/local/preview/'.length)), res)
    return true
  }
  if (handleLanInfo(req, res, url)) return true
  if (url.pathname !== '/local/exec' && url.pathname !== '/local/fs') return false
  if (!isLocalReq(req)) {
    res.statusCode = 403
    res.end('forbidden：本机能力接口仅允许本机调用')
    return true
  }
  const chunks = []
  for await (const c of req) chunks.push(c)
  let data = {}
  try {
    data = JSON.parse(Buffer.concat(chunks).toString() || '{}')
  } catch {}
  const json = (obj) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(obj))
  }
  try {
    if (url.pathname === '/local/exec') {
      const { command, cwd } = data
      if (!command) return json({ error: 'missing command' })
      const blocked = checkExecPolicy(command)
      if (blocked) {
        json({ error: blocked })
        return true
      }
      childExec(
        // 先切到 UTF-8 代码页，绝大多数命令（dir/type 等）输出即为 UTF-8
        'chcp 65001 >nul & ' + command,
        {
          cwd: cwd || process.cwd(),
          timeout: 120000,
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
          encoding: 'buffer', // 拿原始 Buffer，自己按编码解码
        },
        (err, stdout, stderr) => {
          // 解码：先按 UTF-8；若出现替换符（说明程序无视代码页仍输出 GBK），按 GBK 重解
          const decode = (buf) => {
            if (!buf || !buf.length) return ''
            const utf8 = buf.toString('utf8')
            return utf8.includes('\uFFFD') ? iconv.decode(buf, 'gbk') : utf8
          }
          const ranOk = err && typeof err.code === 'number'
          json({
            code: err ? (typeof err.code === 'number' ? err.code : -1) : 0,
            stdout: decode(stdout),
            stderr: decode(stderr),
            message: ranOk ? '' : String((err && err.message) || ''),
          })
        }
      )
      return true
    }
    // /local/fs
    const { op, path: p, content } = data
    if (!p) return json({ error: 'missing path' })
    // 固定输出目录：AI 生成的产出文件统一放这里（分类子目录，英文命名），防止误写覆盖应用骨架文件（如 index.html）
    const PROJECT_ROOT = process.cwd()
    const OUTPUT_ROOT = nodePath.join(PROJECT_ROOT, 'AIFiles')
    // 相对路径统一按"相对 AIFiles 目录"解析，与工具描述语义一致
    const abs = nodePath.isAbsolute(p) ? nodePath.resolve(p) : nodePath.join(OUTPUT_ROOT, p)
    if (op === 'list') {
      const items = fs.readdirSync(abs, { withFileTypes: true })
        .filter((d) => d.name !== '.history') // 时光机备份目录不进普通列表（回滚走 history op）
        .map((d) => {
          let size
          if (!d.isDirectory()) {
            try {
              size = fs.statSync(nodePath.join(abs, d.name)).size
            } catch {}
          }
          return { name: d.name, dir: d.isDirectory(), size }
        })
      return json({ items })
    }
    if (op === 'read') {
      const stat = fs.statSync(abs)
      if (stat.size > 2 * 1024 * 1024) return json({ error: '文件超过 2MB，请用 exec_command 配合命令分段读取' })
      return json({ content: fs.readFileSync(abs, 'utf8'), size: stat.size })
    }
    if (op === 'write') {
      // 写入保护：项目目录内只允许写固定输出目录 AIFiles\，其余（index.html、src\ 等应用骨架）一律拒绝并引导纠偏
      const rel = nodePath.relative(PROJECT_ROOT, abs)
      const insideProject = rel && !rel.startsWith('..') && !nodePath.isAbsolute(rel)
      const insideOutput = !nodePath.relative(OUTPUT_ROOT, abs).startsWith('..')
      if (insideProject && !insideOutput) {
        return json({
          error:
            '写入被拒绝：应用项目目录内只允许写入固定输出目录 AIFiles\\（按类别分子目录：web\\、docs\\、data\\、scripts\\、images\\、misc\\，子目录与文件名一律用英文，不用中文），以防覆盖应用自身的骨架文件。请把路径改为 ' +
            OUTPUT_ROOT +
            '\\<category>\\<english-name> 后重试；若用户明确要求写到项目目录内的其他位置，请先向用户确认。',
        })
      }
      // 时光机：文件已存在时先把旧内容备份到 AIFiles\.history\<相对路径>.<时间戳>.bak（每个文件最多留 10 份）
      let backup = ''
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const relOut = nodePath.relative(OUTPUT_ROOT, abs)
        const stamp = new Date().toISOString().replace(/[:T]/g, '').replace(/-/g, '').slice(0, 14)
        const bakAbs = nodePath.join(OUTPUT_ROOT, '.history', relOut + `.${stamp}.bak`)
        fs.mkdirSync(nodePath.dirname(bakAbs), { recursive: true })
        fs.copyFileSync(abs, bakAbs)
        backup = nodePath.relative(OUTPUT_ROOT, bakAbs).split(nodePath.sep).join('/')
        // 清理：只保留同源文件的最近 10 份
        const siblings = fs.readdirSync(nodePath.dirname(bakAbs)).filter((f) => f.startsWith(nodePath.basename(abs) + '.'))
        if (siblings.length > 10) {
          for (const f of siblings.slice(0, siblings.length - 10)) {
            try { fs.unlinkSync(nodePath.join(nodePath.dirname(bakAbs), f)) } catch {}
          }
        }
      }
      fs.mkdirSync(nodePath.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, content ?? '', 'utf8')
      const out = { ok: true, bytes: Buffer.byteLength(content ?? '', 'utf8') }
      if (backup) out.backup = backup
      return json(out)
    }
    if (op === 'restore') {
      // 回滚：把 .history 里的备份拷回原路径（原内容覆盖恢复）
      const { backup } = data
      if (!backup) return json({ error: 'missing backup' })
      const bakAbs = nodePath.resolve(nodePath.join(OUTPUT_ROOT, backup))
      // 严格限制备份路径必须在 AIFiles\.history 内，防止借 restore 读/写任意文件
      const relBak = nodePath.relative(nodePath.resolve(nodePath.join(OUTPUT_ROOT, '.history')), bakAbs)
      if (!relBak || relBak.startsWith('..') || nodePath.isAbsolute(relBak)) {
        return json({ error: '非法备份路径' })
      }
      if (!fs.existsSync(bakAbs)) return json({ error: '备份不存在：' + backup })
      fs.mkdirSync(nodePath.dirname(abs), { recursive: true })
      fs.copyFileSync(bakAbs, abs)
      return json({ ok: true, restored: backup, bytes: fs.statSync(abs).size })
    }
    if (op === 'history') {
      // 列出某文件的全部时光机备份（新→旧）
      const relOut = nodePath.relative(OUTPUT_ROOT, abs)
      const dir = nodePath.join(OUTPUT_ROOT, '.history', nodePath.dirname(relOut))
      if (!fs.existsSync(dir)) return json({ items: [] })
      const prefix = nodePath.basename(abs) + '.'
      const items = fs.readdirSync(dir)
        .filter((f) => f.startsWith(prefix) && f.endsWith('.bak'))
        .sort()
        .reverse()
        .map((f) => nodePath.relative(OUTPUT_ROOT, nodePath.join(dir, f)).split(nodePath.sep).join('/'))
      return json({ items })
    }
    return json({ error: 'unknown op: ' + op })
  } catch (e) {
    json({ error: e.message })
    return true
  }
}
