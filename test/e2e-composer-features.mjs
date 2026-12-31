// E2E：输入区增强功能——引用消息 / ↑ 调出上一条 / Esc 渐进取消 / 上下文用量 / 模型快捷切换 / 自定义快捷指令 / 拖拽附加
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const seed = {
  activeView: 'chat',
  activeConversationId: 'c1',
  settings: {
    apiKey: 'test',
    baseUrl: '/proxy',
    model: 'sensenova-6.9-flash',
    modelHistory: ['sensenova decision'], // 已废弃字段：应被 load() 清除，其中的模型不得出现在下拉
    customCommands: [{ cmd: '/周报', tpl: '请把以下内容整理成一份周报：' }],
  },
  conversations: [
    {
      id: 'c1',
      title: '会话',
      createdAt: Date.now(),
      messages: [
        { id: 'm1', role: 'user', content: '帮我写个爬虫脚本' },
        { id: 'm2', role: 'assistant', content: '好的，这是爬虫脚本：\n```python\nprint(1)\n```' },
      ],
    },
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
await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }
const ta = page.locator('.composer textarea')

// 1. 会话上下文用量指示可见
const ctx = await page.locator('.composer-right .composer-count').first().textContent()
ctx && ctx.includes('token') ? console.log('✅ 上下文用量指示：' + ctx.trim()) : fail('上下文用量指示未显示: ' + ctx)

// 2. 模型芯片显示当前模型，点开弹层可切换
const chip = page.locator('.model-chip')
const chipText = await chip.textContent()
chipText.includes('sensenova') ? console.log('✅ 模型芯片显示当前模型') : fail('模型芯片内容异常: ' + chipText)
await chip.click()
// 弹层打开即聚焦输入框，且预设列表包含多个可选模型
const focused = await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('model-pop-input'))
focused ? console.log('✅ 弹层打开自动聚焦输入框') : fail('输入框未自动聚焦')
const presetCount = await page.locator('.model-pop .pop-item').count()
presetCount >= 10 ? console.log('✅ 预设模型列表有 ' + presetCount + ' 项') : fail('预设模型列表过少: ' + presetCount)
// 已从清单删除/只存在于废弃历史里的模型不得出现在下拉
const ghost = await page.locator('.model-pop .pop-item', { hasText: 'sensenova decision' }).count()
ghost === 0 ? console.log('✅ 废弃历史中的模型不再出现在下拉') : fail('已删除模型仍出现在下拉')
await page.locator('.model-pop input').fill('glm-4-flash')
await page.locator('.model-pop input').press('Enter')
const chip2 = await chip.textContent()
chip2.includes('glm-4-flash') ? console.log('✅ 输入模型名 Enter 后芯片切换') : fail('切换后芯片未更新: ' + chip2)
// 再打开验证当前项有 ✓ 标记，然后恢复默认
await chip.click()
const curMark = await page.locator('.model-pop .pop-item.cur').count()
curMark >= 1 ? console.log('✅ 当前生效模型有 ✓ 标记') : fail('无当前项标记')
await page.locator('.model-pop .pop-item').first().click()

// 3. 引用按钮：hover 消息出现，点击后草稿出现引用块
const quoteBtn = page.locator('.msg-actions .msg-action').first()
const qn = await page.locator('.msg-actions .msg-action', { hasText: '引用' }).count()
qn >= 1 ? console.log('✅ 消息操作条含引用按钮（' + qn + ' 条消息各有操作条）') : fail('引用按钮未渲染')
await page.locator('.msg').nth(1).hover()
await page.locator('.msg').nth(1).locator('.msg-action', { hasText: '引用' }).click()
const draft1 = await ta.inputValue()
draft1.includes('引用 AI') ? console.log('✅ 引用后草稿出现引用块') : fail('引用块未进入草稿: ' + draft1)

// 4. Esc 第一击清空草稿
await ta.click()
await page.keyboard.press('Escape')
const draft2 = await ta.inputValue()
draft2 === '' ? console.log('✅ Esc 清空草稿') : fail('Esc 未清空草稿: ' + draft2)

// 5. ↑ 调出上一条用户消息（草稿为空时）
await ta.click()
await page.keyboard.press('ArrowUp')
const draft3 = await ta.inputValue()
draft3 === '帮我写个爬虫脚本' ? console.log('✅ ↑ 调出上一条用户消息') : fail('↑ 未取回上一条: ' + draft3)
await page.keyboard.press('Escape')

// 6. 自定义快捷指令：输入 /周报 过滤出目标指令并应用
await ta.fill('/周报')
const slashText = await page.locator('.slash-menu').textContent()
slashText.includes('/周报') ? console.log('✅ 自定义快捷指令出现在 slash 菜单') : fail('自定义指令未出现: ' + slashText)
await page.keyboard.press('Enter')
const draft4 = await ta.inputValue()
draft4.startsWith('请把以下内容整理成一份周报') ? console.log('✅ 应用自定义指令模板') : fail('模板未应用: ' + draft4)

// 7. 拖拽：注入 DataTransfer drop 事件验证附件进入预览条
await page.evaluate(() => {
  const box = document.querySelector('.composer-box')
  const dt = new DataTransfer()
  dt.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }))
  box.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
})
await page.waitForTimeout(300)
const fileChips = await page.locator('.composer-file').count()
fileChips === 1 ? console.log('✅ 拖拽文本文件进入附件预览条') : fail('拖拽附件失败，chips=' + fileChips)

// 8. 设置页：自定义快捷指令编辑卡可见，可添加一条
await page.locator('.rail-btn[title="设置"]').click()
await page.waitForTimeout(400)
const cmdCard = page.locator('.set-card', { hasText: '自定义快捷指令' })
;(await cmdCard.count()) === 1 ? console.log('✅ 设置页出现快捷指令编辑卡') : fail('设置页编辑卡缺失')
await cmdCard.locator('.cmd-add').click()
const rows = await page.locator('.set-card', { hasText: '自定义快捷指令' }).locator('.cmd-row').count()
rows === 2 ? console.log('✅ 点击添加出现编辑行（原有 1 条 + 新增 1 条）') : fail('添加行失败 rows=' + rows)
// 敏感确认开关可见
const riskyRow = await page.locator('.agent-row', { hasText: '发送前确认敏感操作' }).count()
riskyRow === 1 ? console.log('✅ 发送前敏感确认开关存在') : fail('敏感确认开关缺失')
// 模型清单配置卡：默认 10 项预设（三列：模型名/地址/Key）+ 可添加
const presetCard = page.locator('.set-card', { hasText: '模型清单' })
;(await presetCard.count()) >= 1 ? console.log('✅ 设置页出现模型清单配置卡') : fail('模型清单卡缺失')
const presetRows = await presetCard.locator('.preset-row').count()
presetRows >= 10 ? console.log('✅ 模型清单默认 ' + presetRows + ' 项') : fail('模型清单行数异常: ' + presetRows)
// 给清单里 deepseek-chat 配独立地址 → 输入区菜单该项出现「独立」标记
const dsRow = presetCard.locator('.preset-row').filter({ hasText: '' }).nth(6)
await dsRow.locator('input').first().fill('deepseek-chat')
await dsRow.locator('input').nth(1).fill('https://api.deepseek.com/v1')
await dsRow.locator('input').nth(2).fill('sk-ds-test')
await page.locator('.rail-btn[title="对话"]').click()
await page.waitForTimeout(400)
await page.locator('.model-chip').click()
await page.waitForTimeout(200)
const provTag = await page.locator('.model-pop .pop-item', { hasText: 'deepseek-chat' }).locator('.prov-tag').count()
provTag === 1 ? console.log('✅ 配了独立地址/Key 的模型在菜单中标注「独立」') : fail('独立标记缺失')
// 点击该项切换 → 芯片显示 deepseek-chat 且带独立地址提示
await page.locator('.model-pop .pop-item', { hasText: 'deepseek-chat' }).click()
const chip3 = await page.locator('.model-chip').textContent()
chip3.includes('deepseek-chat') ? console.log('✅ 点击清单项切换到独立配置模型') : fail('切换失败: ' + chip3)
await page.locator('.model-chip').click()
await page.locator('.model-pop .pop-item').first().click() // 恢复默认
await page.waitForTimeout(400)
// 模型清单可添加新行
await page.locator('.rail-btn[title="设置"]').click()
await page.waitForTimeout(400)
const presetCard2 = page.locator('.set-card', { hasText: '模型清单' })
await presetCard2.locator('.cmd-add').click()
const afterAdd = await presetCard2.locator('.preset-row').count()
afterAdd === presetRows + 1 ? console.log('✅ 模型清单可添加新行') : fail('模型清单添加失败: ' + afterAdd)

// 9. 模型切换后请求与系统提示词同步：拦截 /proxy，验证 body.model 与 system 内容都跟随切换
await page.locator('.rail-btn[title="对话"]').click()
await page.waitForTimeout(400)
let captured = null
await page.route('**/proxy**', async (route) => {
  const req = route.request()
  if (req.method() === 'POST') {
    try {
      const body = JSON.parse(req.postData())
      // 聊天请求带 system 消息；回复结束后还有静默的「追问建议」请求（无 system、用全局模型），要排除
      if ((body.messages || []).some((m) => m.role === 'system')) captured = body
    } catch {}
  }
  await route.fulfill({
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    body: 'data: {"choices":[{"delta":{"content":"好的"}}]}\n\ndata: [DONE]\n\n',
  })
})
await page.locator('.model-chip').click()
await page.locator('.model-pop input').fill('deepseek-flash')
await page.locator('.model-pop input').press('Enter')
await ta.fill('测试模型身份注入')
await ta.press('Enter')
await page.waitForTimeout(1500)
if (captured) {
  captured.model === 'deepseek-flash' ? console.log('✅ 请求体 model 为切换后的模型') : fail('请求 model 异常: ' + captured.model)
  const sysMsg = (captured.messages || []).find((m) => m.role === 'system')
  sysMsg && sysMsg.content.includes('deepseek-flash') ? console.log('✅ 系统提示词的底层模型跟随切换') : fail('系统提示词未跟随切换模型: ' + (sysMsg ? sysMsg.content.slice(0, 120) : '无 system 消息'))
} else {
  fail('未捕获到 /proxy 请求')
}
await page.unroute('**/proxy**')

if (errors.length) fail('页面错误: ' + errors.join(' | '))
else console.log('✅ 无页面错误')
await browser.close()
if (!process.exitCode) console.log('— 全部通过 —')
