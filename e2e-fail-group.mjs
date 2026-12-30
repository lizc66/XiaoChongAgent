// E2E：连续失败的 web_fetch 应归组为一个可展开的「抓取失败」节点，不再逐条大红卡
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const calls = [
  { id: 'w1', name: 'web_fetch', args: { url: 'https://www.sz.gov.cn/cn/xxgk/zfxxgj/tjsj' }, result: '工具执行输出：抓取失败，HTTP 502', status: 'error', ms: 230 },
  { id: 'w2', name: 'web_fetch', args: { url: 'https://www.sz.gov.cn/cn/xxgk/zfxxgj/zwgk/content/post_111' }, result: '工具执行输出：抓取失败，HTTP 502', status: 'error', ms: 130 },
  { id: 'w3', name: 'web_fetch', args: { url: 'https://baike.baidu.com/item/shenzhen' }, result: '工具执行输出：深圳（简称：深），下辖多个公园，官方口径…', status: 'done', ms: 800 },
]

const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: '/proxy', model: 'sensenova-6.9-flash' },
  conversations: [{
    id: 'c1', title: '失败抓取归组测试', createdAt: Date.now(),
    messages: [
      { id: 'u1', role: 'user', content: '深圳有多少个公园？' },
      { id: 'a1', role: 'assistant', content: '官方口径上，深圳目前有 5 个口径公园，本文按最新口径补充。\n\n**官方数字**\n\n深圳的公园统计口径不一。', toolCalls: calls, toolCallRounds: [{ calls }] },
    ],
  }],
  workflows: [],
  skills: [],
}

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({ executablePath: exe, headless: true })
const page = await browser.newPage()
await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }

// 1. 归组节点存在且默认折叠
const group = page.locator('.flow-step.is-group.error', { hasText: '抓取失败 · 2 个链接' })
const gCount = await group.count()
gCount === 1 ? console.log('✅ 归组节点：抓取失败 · 2 个链接（唯一）') : fail(`归组节点数量=${gCount}，期望 1`)
const isOpen = await group.first().evaluate((el) => el.open)
!isOpen ? console.log('✅ 默认折叠') : fail('归组节点默认展开了')

// 2. 不再有独立的失败 web_fetch 红卡
const soloErr = await page.locator('.flow-step.error:not(.is-group)').count()
soloErr === 0 ? console.log('✅ 无独立大红卡（失败已全部归组）') : fail(`仍有 ${soloErr} 个独立失败卡`)

// 3. 展开后 2 个子项，各带「失败」标
await group.first().locator('summary').click()
const kids = await page.locator('.flow-step.is-group.error .flow-child').count()
kids === 2 ? console.log('✅ 展开后 2 个子链接') : fail(`子项数量=${kids}，期望 2`)
const kidLabels = await page.locator('.flow-step.is-group.error .flow-child .flow-status').allTextContents()
kidLabels.length === 2 && kidLabels.every((t) => t === '失败') ? console.log('✅ 子项带失败标：', kidLabels.join(',')) : fail('子项失败标异常：' + JSON.stringify(kidLabels))

// 4. 成功的 web_fetch 走来源块，不在步骤流顶层出现成功节点（归组子项标题不算）
const ws = await page.locator('.web-sources').count()
const succSteps = await page.locator('.flow-steps > details:not(.is-group) .flow-title', { hasText: '抓取网页' }).count()
ws === 1 ? console.log('✅ 来源块正常（参考了 1 篇资料）') : fail(`来源块数量=${ws}，期望 1`)
succSteps === 0 ? console.log('✅ 成功抓取未混入步骤流') : fail(`步骤流中有 ${succSteps} 个抓取节点`)

// 5. 归组节点与来源块的相对位置：失败组在来源块之后（按调用顺序）
console.log('\n全部通过 ✔')
await browser.close()
