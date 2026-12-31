// 临时脚本：为 README 拍两张真实界面截图（对话视图 + 操作流视图）
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({ executablePath: exe, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })

const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: '/proxy', model: 'sensenova-6.9-flash', enableTools: true },
  conversations: [{
    id: 'c1', title: '做一个落地页', createdAt: Date.now(),
    messages: [
      { id: 'm1', role: 'user', content: '帮我写一个极简风格的产品落地页，生成到 AIFiles 下' },
      { id: 'm2', role: 'assistant', content: '', toolCalls: [
        { id: 't1', name: 'write_file', args: { path: 'C:/demo/AIFiles/web/landing.html', content: '<html>...</html>' }, result: '已写入 C:/demo/AIFiles/web/landing.html（2140 字节）', status: 'done', ms: 320 },
      ], content2: '落地页已经生成到 AIFiles/web/landing.html，包含首屏大标题、功能三列卡片和页脚。右侧面板可直接预览，也可以点「发布」生成局域网链接发给同事看。' },
    ],
  }],
  workflows: [],
  skills: [],
}
await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.screenshot({ path: 'docs/shot-chat.png' })

// 操作流视图
await page.evaluate(() => { localStorage.setItem('ai-workbench-data-v2', JSON.stringify({ ...seed, activeView: 'workflow' })) })
await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)
await page.screenshot({ path: 'docs/shot-workflow.png' })
await browser.close()
console.log('shots done')
