// E2E：①思考时间线生成中自动跟随滚动 ②write_file 代码卡片流式打字机（边生成边显示）
// 方式：本地 mock SSE 上游（分片慢速输出），浏览器真实走 chatStream 全链路
import { chromium } from 'playwright-core'
import http from 'http'
import os from 'os'
import path from 'path'
import fs from 'fs'

const FULL_HTML = '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>Stream Card Test</title>\n<style>\nbody { background: #05050e; color: #e8e8f0; }\n</style>\n</head>\n<body>\n<h1>流式卡片测试页</h1>\n<p>这段内容应当边生成边出现在代码卡片里。</p>\n</body>\n</html>'
const WRITE_ARGS = JSON.stringify({ path: 'AIFiles/web/e2e-stream-card/index.html', content: FULL_HTML })
const ARG_FRAGS = 8
const fragLen = Math.ceil(WRITE_ARGS.length / ARG_FRAGS)
const argFrags = []
for (let i = 0; i < WRITE_ARGS.length; i += fragLen) argFrags.push(WRITE_ARGS.slice(i, i + fragLen))

let reqCount = 0
let firstArgsAt = 0
let lastArgsAt = 0
const srv = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', '*')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  reqCount++
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const sse = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n')
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  ;(async () => {
    if (reqCount === 1) {
      // 思考：12 个长分片，每片间隔 120ms —— 总量远超 260px 限高，足以断言自动跟随滚动
      for (let i = 0; i < 12; i++) {
        sse({ choices: [{ delta: { reasoning_content: `第${i + 1}步：分析需求并规划页面结构与样式方案。需要确定整体配色走深色科技风还是浅色简约风，决定采用 CSS 变量统一管理主题色板，包含背景、表面、边框与强调色四个层级，同时规划导航栏、英雄区、特性卡片区与页脚的布局骨架，并考虑响应式断点与小屏适配策略，确保各区块间距节奏一致。` } }] })
        await sleep(120)
      }
      // 工具调用：先报 id+name，再分 8 片慢速吐参数 —— 窗口足够断言卡片边生成边长
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_w1', function: { name: 'write_file', arguments: '' } }] } }] })
      for (let i = 0; i < argFrags.length; i++) {
        if (i === 0) firstArgsAt = Date.now()
        lastArgsAt = Date.now()
        sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: argFrags[i] } }] } }] })
        await sleep(220)
      }
      sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      res.end('data: [DONE]\n\n')
    } else {
      for (const seg of ['页面已生成完成。', '这是一段', '最终回答，', '共四小段。']) {
        sse({ choices: [{ delta: { content: seg } }] })
        await sleep(100)
      }
      res.end('data: [DONE]\n\n')
    }
  })()
})
await new Promise((r) => srv.listen(9911, '127.0.0.1', r))
console.log('mock SSE 上游: 127.0.0.1:9911')

const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: 'http://127.0.0.1:9911/v1', model: 'test-model', enableTools: true, deepThink: true },
  conversations: [{ id: 'c1', title: '流式卡片测试', createdAt: Date.now(), messages: [{ id: 'u0', role: 'user', content: '你好' }, { id: 'a0', role: 'assistant', content: '你好！请吩咐。' }] }],
  workflows: [],
  skills: [],
}

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({ executablePath: exe, headless: true })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle' })

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }

// 发送触发流式
await page.locator('textarea').fill('生成一个好看的科技官网')
await page.locator('textarea').press('Enter')

// 流式期间轮询采样
let sawStreamingCard = false
let grewBetweenPolls = false
let sawGenHint = false
let stickOk = false
let prevLen = -1
const t0 = Date.now()
while (Date.now() - t0 < 12000) {
  const card = page.locator('.tool-record.streaming .doubao-code-body')
  if (await card.count()) {
    sawStreamingCard = true
    const txt = await card.first().textContent()
    if (prevLen >= 0 && txt.length > prevLen) grewBetweenPolls = true
    prevLen = txt.length
  }
  if (await page.locator('.code-gen-hint').count()) sawGenHint = true
  const box = page.locator('.think-flow.thinking .think-body')
  if (await box.count()) {
    const st = await box.first().evaluate((el) => ({ top: el.scrollTop, sh: el.scrollHeight, ch: el.clientHeight }))
    if (st.sh > st.ch && st.top + st.ch >= st.sh - 50) stickOk = true
  }
  if (sawStreamingCard && grewBetweenPolls && sawGenHint && stickOk) break
  await page.waitForTimeout(80)
}
sawStreamingCard ? console.log('✅ 流式期间出现代码卡片（status=streaming）') : fail('流式期间没出现代码卡片')
grewBetweenPolls ? console.log('✅ 卡片内容随流式增长（打字机）:', prevLen, 'chars@last-poll') : fail('卡片内容没有随流式增长')
sawGenHint ? console.log('✅ 卡片头部显示「生成中」提示') : fail('没看到生成中提示')
stickOk ? console.log('✅ 思考时间线生成中自动跟随滚动到底部') : fail('思考时间线未自动跟随滚动')

// 等最终回答完成
await page.waitForSelector('.msg-content', { timeout: 15000 })
await page.waitForFunction(() => !document.querySelector('.tool-record.streaming'), null, { timeout: 15000 })
console.log('✅ 流式结束后卡片转正常态（无 streaming 记录）')

const codeHtml = await page.locator('.tool-record:not(.streaming) .doubao-code-body code').first().innerHTML()
;/<span/.test(codeHtml) ? console.log('✅ 完成后代码切换为语法高亮') : fail('完成后没有语法高亮')
const hintText = await page.locator('.code-gen-hint').count()
hintText === 0 ? console.log('✅ 完成后「生成中」提示消失') : fail('完成后生成中提示仍在')
const bodyText = await page.locator('.doubao-code-body').first().textContent()
bodyText.trim() === FULL_HTML.trim() ? console.log('✅ 卡片最终内容完整无缺') : fail('卡片最终内容与写入内容不一致')

// 思考时间线：轮次归档正常
const tfCount = await page.locator('.think-flow').count()
tfCount >= 1 ? console.log('✅ 思考时间线块存在') : fail('没有思考时间线块')

srv.close()
// 清理测试写入的文件
const outDir = 'C:/Users/李志崇/Desktop/豆包/AIFiles/web/e2e-stream-card'
fs.rmSync(outDir, { recursive: true, force: true })

errors.length === 0 ? console.log('✅ 无页面错误') : fail('页面错误: ' + errors.join('; '))
await browser.close()
console.log(process.exitCode ? '— 存在失败项 —' : '— 全部通过 —')
process.exit(process.exitCode || 0)
