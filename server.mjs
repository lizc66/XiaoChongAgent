// 生产运行入口：静态托管 dist/ + 本地 CORS 代理(/proxy) + 本机能力 API(/local/*)
// 用法：npm run build && npm run start  →  http://localhost:3000
// 打包产物是纯静态文件，任何不带服务端逻辑的静态服务器都跑不了 /proxy 与 /local/*；
// 本文件补齐这部分，使打包版与 dev 版行为一致。
import http from 'node:http'
import fs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleProxy, handleLocalApi, handleShare, PREVIEW_TYPES } from './server/handlers.mjs'

const ROOT = nodePath.dirname(fileURLToPath(import.meta.url))
const DIST = nodePath.join(ROOT, 'dist')
const PORT = Number(process.env.PORT) || 3002
// 0.0.0.0：局域网分享（/share 产物发布）需要其它设备可访问；/local/exec、/local/fs 已有回环校验保护
const HOST = '0.0.0.0'

if (!fs.existsSync(nodePath.join(DIST, 'index.html'))) {
  console.error('未找到 dist/index.html，请先执行 npm run build')
  process.exit(1)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  try {
    // 1) 本地服务端能力：CORS 代理 + 产物分享 + 本机 API（与 dev/preview 完全同一套逻辑）
    if (handleProxy(req, res, url)) return
    if (handleShare(req, res, url)) return
    if (await handleLocalApi(req, res, url)) return

    // 2) 静态资源：按路径在 dist 内查找（防目录穿越），SPA 兜底回 index.html
    let rel = decodeURIComponent(url.pathname)
    if (rel.endsWith('/')) rel += 'index.html'
    let abs = nodePath.join(DIST, rel)
    if (!nodePath.resolve(abs).startsWith(nodePath.resolve(DIST))) {
      res.statusCode = 403
      res.end('forbidden')
      return
    }
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      abs = nodePath.join(DIST, 'index.html') // SPA 路由兜底
    }
    const type = PREVIEW_TYPES[nodePath.extname(abs).toLowerCase()] || 'application/octet-stream'
    res.setHeader('Content-Type', type)
    fs.createReadStream(abs).pipe(res)
  } catch (e) {
    if (!res.headersSent) {
      res.statusCode = 500
      res.end('server error: ' + e.message)
    }
  }
})

server.listen(PORT, HOST, () => {
  console.log(`AI 工作台(生产版)已启动: http://${HOST}:${PORT}`)
  console.log('  - /proxy    本地 CORS 代理（SSE 流式可用）')
  console.log('  - /local/*  本机能力 API（exec/fs/preview）')
})
