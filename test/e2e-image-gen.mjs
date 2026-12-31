// E2E：generate_image 文生图工具——模型发起调用 → 拦截 /proxy 生图请求 → 回复带图片 markdown → 正文渲染 <img>
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: {
    apiKey: 'test-key',
    baseUrl: '/proxy',
    model: 'test-model',
    enableTools: true,
    imgBaseUrl: 'https://token.sensenova.cn/v1',
    imgModel: 'sensenova-u1.6-lite',
  },
  conversations: [{ id: 'c1', title: '会话', createdAt: Date.now(), messages: [] }],
  workflows: [],
  skills: [],
}

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({ executablePath: exe, headless: true })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)

// 拦截 /proxy：聊天请求按轮次返回（第 1 轮=工具调用，第 2 轮=带图片 markdown 的正文）；生图请求返回图片 URL
let chatRound = 0
let imgReq = null
await page.route('**/proxy**', async (route) => {
  const req = route.request()
  if (req.method() !== 'POST') return route.fulfill({ status: 404, body: 'not found' })
  let body = {}
  try { body = JSON.parse(req.postData()) } catch {}
  // 生图请求：body 带 prompt 字段（聊天请求带 messages）
  if (body.prompt && !body.messages) {
    imgReq = {
      model: body.model,
      size: body.size,
      auth: req.headers()['authorization'] || '',
      target: req.url(),
    }
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ created: 1, data: [{ url: 'http://localhost:5180/fake-cat.png' }] }),
    })
  }
  // 聊天请求：SSE
  chatRound++
  const sse = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n'
  let text = ''
  if (chatRound === 1) {
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body:
        sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'generate_image', arguments: '' } }] } }] }) +
        sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"prompt": "一只橘猫坐在窗边，手绘插画风格"}' } }] } }] }) +
        sse({ choices: [{ delta: {} }] }) +
        'data: [DONE]\n\n',
    })
  }
  text = '图片画好啦：\n\n![生成图片](http://localhost:5180/fake-cat.png)\n\n一只橘猫坐在窗边，手绘插画风格。'
  return route.fulfill({
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    body: sse({ choices: [{ delta: { content: text } }] }) + 'data: [DONE]\n\n',
  })
})

await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
const ta = page.locator('.composer textarea')
await ta.fill('画一张橘猫坐在窗边')
await ta.press('Enter')

// 等两轮对话结束 + 图片加载失败也要等到 <img> 元素出现（fake URL 404 无所谓，只验证渲染链路）
await page.waitForSelector('.msg .md-img', { timeout: 15000 })
const imgCount = await page.locator('.msg .md-img').count()
imgCount >= 1 ? console.log('✅ 回复正文渲染出内联图片') : fail('正文未渲染图片')
const src = await page.locator('.msg .md-img').first().getAttribute('src')
src === 'http://localhost:5180/fake-cat.png' ? console.log('✅ 图片 src 来自生图接口返回的 URL') : fail('图片 src 异常: ' + src)

// 生图请求走 /proxy 且带鉴权与默认参数
if (imgReq) {
  imgReq.target.includes('/proxy?target=') && decodeURIComponent(imgReq.target).includes('token.sensenova.cn/v1/images/generations')
    ? console.log('✅ 生图请求经 /proxy 转发到 SenseNova 端点')
    : fail('生图请求地址异常: ' + imgReq.target)
  imgReq.auth === 'Bearer test-key' ? console.log('✅ 生图请求携带 Bearer Key（回退对话 Key）') : fail('生图请求未带鉴权: ' + imgReq.auth)
  imgReq.model === 'sensenova-u1.6-lite' ? console.log('✅ 生图请求使用配置的模型') : fail('生图模型异常: ' + imgReq.model)
  imgReq.size === '1024x1024' ? console.log('✅ 未传 size 时默认 1024x1024') : fail('默认尺寸异常: ' + imgReq.size)
} else {
  fail('未捕获到生图请求')
}

// 工具节点出现（无思考文本时走 .flow-steps 步骤流，有思考时走 .tl 时间线，两处共用 FLOW_META）
const tl = await page.locator('.flow-steps, .tl').filter({ hasText: '生成图片' }).count()
tl >= 1 ? console.log('✅ 执行流程出现「生成图片」工具节点') : fail('执行流程缺少生图节点')

if (errors.length) fail('页面错误: ' + errors.join(' | '))
else console.log('✅ 无页面错误')
await browser.close()
if (!process.exitCode) console.log('— 全部通过 —')
