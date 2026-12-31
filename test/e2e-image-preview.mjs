// E2E：图片文件预览——点消息里的 PNG 路径应渲染 <img>，不再是二进制乱码文本
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const PNG_PATH = 'C:/Users/李志崇/Desktop/豆包/AIFiles/images/e2e-preview.png'
const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: '/proxy', model: 'test' },
  conversations: [{
    id: 'c1', title: '图片预览测试', createdAt: Date.now(),
    messages: [
      { id: 'u1', role: 'user', content: '生成一张图片' },
      { id: 'a1', role: 'assistant', content: `图片已生成：\n\n\`${PNG_PATH}\`\n\n尺寸 80×60。`, deepThink: false },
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
await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle' })

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }

// 点击消息里的图片路径 file-link
await page.locator('.file-link').first().click()
await page.waitForSelector('.web-preview-image img', { timeout: 8000 }).then(() => console.log('✅ 预览面板渲染 <img>（非文本乱码）')).catch(() => fail('没有出现图片预览'))

const ok = await page.locator('.web-preview-image img').first().evaluate((img) => img.complete && img.naturalWidth > 0)
ok ? console.log('✅ 图片真实加载成功（naturalWidth > 0）') : fail('图片未成功加载')

const panel = page.locator('.web-preview-image').first()
const visible = await panel.evaluate((el) => el.clientWidth > 100 && el.clientHeight > 100)
visible ? console.log('✅ 图片预览区域有实际尺寸（棋盘格容器）') : fail('预览区域尺寸异常')

// 源码模式按钮不应出现在图片预览上
const toggle = await page.locator('.web-preview-actions .msg-action').allTextContents()
toggle.some((t) => t.includes('源码')) ? fail('图片预览不应提供源码切换按钮') : console.log('✅ 无源码切换按钮（二进制文件不提供源码视图）')

errors.length === 0 ? console.log('✅ 无页面错误') : fail('页面错误: ' + errors.join('; '))
await browser.close()
console.log(process.exitCode ? '— 存在失败项 —' : '— 全部通过 —')
process.exit(process.exitCode || 0)
