import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { handleProxy, handleLocalApi, handleShare } from './server/handlers.mjs'

// 本地服务端能力（/proxy CORS 代理、/local/* 本机 API、/share 产物分享）以共享中间件实现（server/handlers.mjs），
// 同时挂到 dev server 与 preview server：npm run dev 和 vite preview 行为完全一致。
function localServerPlugin() {
  const middleware = async (req, res, next) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (handleProxy(req, res, url)) return
      if (handleShare(req, res, url)) return
      if (await handleLocalApi(req, res, url)) return
    } catch (e) {
      // 兜底：中间件自身的异常不再外抛（外抛会让 vite 错误中间件往已结束的响应写错误页，连锁崩溃）
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 500
        res.end('local server error: ' + (e && e.message))
      } else if (!res.writableEnded) {
        res.destroy()
      }
      return
    }
    next()
  }
  return {
    name: 'local-server',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig({
  plugins: [vue(), localServerPlugin()],
  server: {
    // 0.0.0.0：局域网分享（/share 产物发布）需要手机/同事能访问；
    // 高权限 /local/exec、/local/fs 已在 handlers.mjs 加回环地址校验，不随绑定暴露
    host: '0.0.0.0',
    port: 5180,
    // AI 生成产物目录不参与模块监听：否则生成官网时每次 write_file 都触发整页 reload，
    // 掐断正在进行的 SSE 对话（表现为"生成一半就停止"）
    watch: {
      ignored: ['**/AIFiles/**'],
    },
    // 本应用全程同源，代理响应自带 access-control-allow-origin；Vite 内置 cors 中间件
    // 在「生成产物写盘 → 强制 reload → 浏览器掐断 SSE」竞态下会对已发送响应二次写头导致崩溃，关闭它
    cors: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 5181,
    watch: {
      ignored: ['**/AIFiles/**'],
    },
    cors: false,
  },
})
