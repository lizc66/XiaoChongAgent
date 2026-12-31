// E2E：语音输入（录音 → 云端识别 → 文本进输入框）
// 用 Chrome fake media device 模拟麦克风，拦截 /proxy 上传请求返回固定识别结果
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const mkSeed = (sttApiKey) => ({
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: {
    apiKey: 'test',
    baseUrl: '/proxy',
    model: 'sensenova-6.9-flash',
    sttBaseUrl: 'https://api.siliconflow.cn/v1',
    sttApiKey,
    sttModel: 'FunAudioLLM/SenseVoiceSmall',
  },
  conversations: [{ id: 'c1', title: '会话', createdAt: Date.now(), messages: [] }],
  workflows: [],
  skills: [],
})

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], // 免授权弹窗 + 假麦克风
})
const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }

// ---------- 场景 1：已配置 Key → 录音 → 识别文本追加进输入框 ----------
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
let uploadSeen = false
await page.route('**/proxy*', (route) => {
  const req = route.request()
  if (req.method() === 'POST' && req.url().includes('audio')) {
    uploadSeen = true
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '你好，这是识别结果' }) })
  }
  return route.fallback()
})
await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), mkSeed('sk-test'))
await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })

await page.locator('.composer-plus').click()
await page.locator('.pop-item', { hasText: '语音输入' }).click()
await page.waitForTimeout(600)
const recLabel = await page.locator('.pop-item', { hasText: '停止并识别' }).textContent().catch(() => '')
recLabel.includes('停止并识别') ? console.log('✅ 录音中状态（' + recLabel.trim() + '）') : fail('录音状态未出现: ' + recLabel)

await page.locator('.pop-item', { hasText: '停止并识别' }).click()
await page.waitForTimeout(1200)
const draft = await page.locator('.composer textarea').inputValue()
draft.includes('你好，这是识别结果') ? console.log('✅ 识别文本已注入输入框') : fail('识别文本未进输入框: ' + draft)
uploadSeen ? console.log('✅ 录音已上传到识别端点（经 /proxy）') : fail('未观测到识别上传请求')

// ---------- 场景 2：未配置 Key → 明确提示 ----------
const page2 = await browser.newPage()
await page2.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), mkSeed(''))
await page2.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
await page2.locator('.composer-plus').click()
await page2.locator('.pop-item', { hasText: '语音输入' }).click()
await page2.waitForTimeout(600)
await page2.locator('.pop-item', { hasText: '停止并识别' }).click()
await page2.waitForTimeout(1000)
const toastText = await page2.locator('.toast, [class*="toast"]').allTextContents().catch(() => [])
toastText.some((t) => t.includes('API Key')) ? console.log('✅ 未配置 Key 时提示配置语音识别') : fail('未配置 Key 无提示: ' + JSON.stringify(toastText))

errors.length === 0 ? console.log('✅ 无页面错误') : fail('页面错误：' + errors.join('; '))
await browser.close()
if (!process.exitCode) console.log('— 全部通过 —')
