// E2E：操作流模板库——空状态模板网格 + 一键套用 + 编辑器内模板库弹窗
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const seed = {
  activeView: 'workflow',
  activeConversationId: 'c1',
  settings: { apiKey: 'test', baseUrl: '/proxy', model: 'sensenova-6.9-flash' },
  conversations: [{ id: 'c1', title: '会话', createdAt: Date.now(), messages: [] }],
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

// 1. 空状态显示模板网格，7 个模板卡片
const cards = page.locator('.empty-state .tpl-card')
const n = await cards.count()
n === 7 ? console.log('✅ 空状态模板卡片 7 个') : fail('模板卡片数量=' + n)

// 2. 空白新建入口仍在
const blank = page.locator('.empty-state button', { hasText: '新建空白操作流' })
;(await blank.count()) === 1 ? console.log('✅ 空白新建入口保留') : fail('空白新建入口缺失')

// 3. 点击第一个模板（文章润色工作流）→ 直接进入编辑器，3 个步骤全部填好
await cards.first().click()
const header = page.locator('.flow-header input')
const name = await header.inputValue()
name === '文章润色工作流' ? console.log('✅ 套用模板名称：', name) : fail('名称异常：' + name)
const stepCount = await page.locator('.step-card').count()
stepCount === 3 ? console.log('✅ 步骤数 3') : fail('步骤数=' + stepCount)
const firstPrompt = await page.locator('.step-card textarea').first().inputValue()
firstPrompt.includes('{{输入}}') ? console.log('✅ 步骤提示词含 {{输入}} 变量') : fail('步骤提示词未引用输入变量')
const lastPrompt = await page.locator('.step-card textarea').last().inputValue()
lastPrompt.includes('{{上一步输出}}') ? console.log('✅ 末步引用 {{上一步输出}}') : fail('末步未引用上一步输出')
const inputPh = await page.locator('.field textarea').inputValue()
inputPh === '' ? console.log('✅ 运行输入为空待填') : fail('运行输入应默认为空')

// 4. 编辑器内「模板库」按钮 → 弹窗出现，点击另一个模板 → 新建独立流，不覆盖当前
await page.locator('.flow-header button', { hasText: '模板库' }).click()
const modal = page.locator('.tpl-modal')
;(await modal.count()) === 1 ? console.log('✅ 模板库弹窗打开') : fail('弹窗未出现')
const modalCards = await modal.locator('.tpl-card').count()
modalCards === 7 ? console.log('✅ 弹窗内 7 个模板') : fail('弹窗模板数=' + modalCards)
await modal.locator('.tpl-card', { hasText: '周报生成器' }).click()
const name2 = await page.locator('.flow-header input').inputValue()
name2 === '周报生成器' ? console.log('✅ 从弹窗新建：', name2) : fail('弹窗新建名称异常：' + name2)
const step2 = await page.locator('.step-card').count()
step2 === 3 ? console.log('✅ 周报流步骤数 3') : fail('周报流步骤数=' + step2)
const sidebar = await page.locator('.side-item').allTextContents()
sidebar.length === 2 && sidebar.some((t) => t.includes('文章润色工作流')) ? console.log('✅ 侧栏两个流并存，原流未被覆盖') : fail('侧栏异常：' + JSON.stringify(sidebar))

// 5. 回到第一个流仍然完整
await page.locator('.side-item', { hasText: '文章润色工作流' }).click()
const back = await page.locator('.step-card').count()
back === 3 ? console.log('✅ 切回原流步骤完整') : fail('切回后步骤数=' + back)

// 6. 无页面错误
errors.length === 0 ? console.log('✅ 无 pageerror') : fail('页面错误：' + errors.join('; '))

await browser.close()
