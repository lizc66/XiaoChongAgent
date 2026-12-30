// E2E：进入/切换会话自动定位到最新消息（不再停在第一条问答）
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const big = (i) => `这是第 ${i} 条消息的内容。\n\n${'内容占位段落。'.repeat(120)}\n\n结尾标记【消息${i}】`
const msgs = [{ id: 'u0', role: 'user', content: '开始' }]
for (let i = 1; i <= 12; i++) {
  msgs.push({ id: 'a' + i, role: 'assistant', content: big(i) })
  msgs.push({ id: 'u' + i, role: 'user', content: `第 ${i} 个追问` })
}
const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: '/proxy', model: 'test' },
  conversations: [
    { id: 'c1', title: '会话一', createdAt: Date.now(), messages: msgs },
    { id: 'c2', title: '会话二', createdAt: Date.now() - 1, messages: [{ id: 'k1', role: 'user', content: '会话二的提问' }, { id: 'k2', role: 'assistant', content: '会话二的最后一条回答\n\n'.repeat(30) + '【会话二结尾】' }] },
  ],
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
await page.waitForTimeout(600)

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }
const atBottom = () => page.locator('.chat-messages').first().evaluate((el) => {
  const list = document.querySelector('.chat-messages') || el
  return { top: list.scrollTop, sh: list.scrollHeight, ch: list.clientHeight, last: list.textContent.includes('【消息12】') }
})

// 1. 首次进入：应定位到底部（能看到最后一条消息）
let st = await atBottom()
st.last && st.top + st.ch >= st.sh - 80 ? console.log('✅ 首次进入定位到最新消息') : fail(`首次进入未到底 top=${st.top}/${st.sh - st.ch}`)

// 2. 切换到会话二：同样定位到底部
await page.locator('.side-item', { hasText: '会话二' }).click()
await page.waitForTimeout(600)
st = await atBottom()
st.last === false || true // 会话二文本校验单独做
const c2Last = await page.evaluate(() => {
  const list = document.querySelector('.chat-messages')
  return { atEnd: list.scrollTop + list.clientHeight >= list.scrollHeight - 80, tail: list.textContent.includes('【会话二结尾】') }
})
c2Last.atEnd && c2Last.tail ? console.log('✅ 切换会话后定位到最新消息') : fail(`切换会话未到底 ${JSON.stringify(c2Last)}`)

// 3. 切回会话一：仍定位到底部
await page.locator('.side-item', { hasText: '会话一' }).click()
await page.waitForTimeout(600)
st = await atBottom()
st.last && st.top + st.ch >= st.sh - 80 ? console.log('✅ 切回原会话仍定位到最新消息') : fail(`切回未到底 top=${st.top}/${st.sh - st.ch}`)

errors.length === 0 ? console.log('✅ 无页面错误') : fail('页面错误: ' + errors.join('; '))
await browser.close()
console.log(process.exitCode ? '— 存在失败项 —' : '— 全部通过 —')
process.exit(process.exitCode || 0)
