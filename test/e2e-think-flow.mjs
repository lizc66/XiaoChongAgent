// E2E：豆包式「已思考（用时 N 秒）」时间线块——思考文本与工具动作按轮穿插
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const mkCall = (id, name, args, result, status, ms) => ({ id, name, args, result, status, ms })
const rounds = [
  { calls: [mkCall('w1', 'web_fetch', { url: 'https://www.sz.gov.cn/cn/tjsj' }, '工具执行输出：抓取失败，HTTP 502', 'error', 230)] },
  { calls: [mkCall('w2', 'web_fetch', { url: 'https://baike.baidu.com/item/shenzhen' }, '工具执行输出：深圳，简称深…', 'done', 800)] },
]
const pastReasonings = [
  { text: '用户想了解深圳的好玩推荐。\n方案：先抓政府旅游页面与百科交叉验证。', ms: 1300 },
  { text: '百科结果回来了，信息比较丰富。\n结论：素材足够，开始组织回答。', ms: 900 },
]
const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: '/proxy', model: 'sensenova-6.9-flash', deepThink: true },
  conversations: [{
    id: 'c1', title: '已思考时间线测试', createdAt: Date.now(),
    messages: [
      { id: 'u1', role: 'user', content: '深圳好玩的推荐？' },
      {
        id: 'a1', role: 'assistant',
        content: '深圳好玩的地方很多，既有滨海城市的松弛感，也有现代活力。',
        reasoning: '综合以上资料，我将按山海、都市、美食分类组织回答。',
        lastThinkMs: 600, pastReasonings, toolCallRounds: rounds, toolCalls: [...rounds[0].calls, ...rounds[1].calls],
        deepThink: true,
      },
    ],
  }],
  workflows: [],
  skills: [],
}

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({ executablePath: exe, headless: true })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }

// 1. 时间线块存在且默认折叠，头部含总用时
const tf = page.locator('.think-flow')
const n = await tf.count()
n === 1 ? console.log('✅ 时间线块唯一') : fail(`时间线块数量=${n}`)
const label = await tf.locator('.think-label').textContent()
const labelOk = /已思考（用时 \d+\.\d+s）/.test(label)
labelOk ? console.log('✅ 头部文案：', label.trim()) : fail('头部文案异常：' + label)
const isOpen = await tf.evaluate((el) => el.open)
!isOpen ? console.log('✅ 完成后默认折叠') : fail('完成后仍展开')

// 2. 展开后穿插顺序：think → tool → 分隔 → think → tool → 分隔 → think
await tf.locator('summary').click()
const seq = await tf.locator('.think-body > *').evaluateAll((els) => els.map((e) => e.classList.contains('think-para') ? 'think' : e.classList.contains('think-round') ? 'round' : 'tool'))
const expect = ['think', 'tool', 'round', 'think', 'tool', 'round', 'think']
JSON.stringify(seq) === JSON.stringify(expect) ? console.log('✅ 穿插顺序：' + seq.join('→')) : fail('顺序异常：' + JSON.stringify(seq))
const roundLabels = await tf.locator('.think-round').allTextContents()
roundLabels.join() === '第 2 轮,第 3 轮' ? console.log('✅ 轮次分隔标签：', roundLabels.join('、')) : fail('轮次标签异常：' + JSON.stringify(roundLabels))

// 2b. 折叠头部摘要：轮次/动作/工具耗时
const meta = await tf.locator('.think-meta').textContent()
const metaOk = /3 轮/.test(meta) && /2 个动作/.test(meta) && /含工具 1\.0s/.test(meta)
metaOk ? console.log('✅ 头部摘要：', meta.trim()) : fail('摘要异常：' + meta)

// 2c. 关键行加粗：思考文本含"方案/结论"关键词的行应有 key 类
const keyLines = await tf.locator('.think-line.key').count()
keyLines >= 1 ? console.log(`✅ 关键行加粗（${keyLines} 行）`) : fail('无关键行加粗')

// 3. 失败抓取行带红色失败标
const errLine = tf.locator('.think-tool.error')
const errCount = await errLine.count()
errCount === 1 ? console.log('✅ 失败抓取行标红') : fail(`失败行数量=${errCount}`)

// 4. 深度思考消息不再重复显示 flow-steps
const fs = await page.locator('.flow-steps').count()
fs === 0 ? console.log('✅ 工具步骤流已收敛进时间线') : fail(`flow-steps 数量=${fs}`)

// 5. 每段思考文本完整可见
const paras = await tf.locator('.think-para').allTextContents()
paras.length === 3 && paras[2].includes('综合以上资料') ? console.log('✅ 三段思考齐全（含最后一轮）') : fail('思考段异常：' + JSON.stringify(paras.map((p) => p.slice(0, 12))))

// 6. 旧数据降级：pastReasonings 与轮次长度不一致时不穿插
const seed2 = JSON.parse(JSON.stringify(seed))
seed2.conversations[0].messages[1].pastReasonings = [{ text: '旧版只有一条思考', ms: 500 }]
seed2.conversations[0].messages[1].toolCallRounds = rounds
const page2 = await browser.newPage()
await page2.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed2)
await page2.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
await page2.locator('.think-flow summary').click()
const seq2 = await page2.locator('.think-flow .think-body > *').evaluateAll((els) => els.map((e) => e.classList.contains('think-para') ? 'think' : 'tool'))
const firstThink = seq2.indexOf('think'), lastThink = seq2.lastIndexOf('think'), firstTool = seq2.indexOf('tool')
firstThink === 0 && lastThink < firstTool ? console.log('✅ 旧数据降级平铺：思考在前工具在后') : fail('旧数据顺序异常：' + JSON.stringify(seq2))

errors.length === 0 ? console.log('✅ 无 pageerror') : fail('页面错误：' + errors.join('; '))
console.log('\n全部通过 ✔')
await browser.close()
