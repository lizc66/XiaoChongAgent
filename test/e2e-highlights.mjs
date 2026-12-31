// E2E：四大亮点——write_file 时光机回滚 / 自定义 HTTP 工具 / 操作流定时 / 产出物一键发布
import { chromium } from 'playwright-core'
import os from 'os'
import path from 'path'

const fail = (msg) => { console.error('❌ ' + msg); process.exitCode = 1 }
const ok = (msg) => console.log('✅ ' + msg)

const exe = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe')
const browser = await chromium.launch({ executablePath: exe, headless: true })
const stamp = Date.now()

// ============ Part 1：时光机服务端逻辑（写入自动备份 / history / restore / 路径防御） ============
{
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('http://localhost:5180/', { waitUntil: 'domcontentloaded' })
  const fsCall = (body) => page.evaluate(async (b) => {
    const res = await fetch('/local/fs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
    return res.json()
  }, body)

  const fpath = `misc/undo-${stamp}.txt` // 相对路径 → AIFiles 内
  await fsCall({ op: 'write', path: fpath, content: '第一版内容' }) // 新建：无备份
  const w2 = await fsCall({ op: 'write', path: fpath, content: '第二版内容' })
  w2.backup ? ok('覆盖写入自动生成时光机备份') : fail('覆盖写入未返回备份: ' + JSON.stringify(w2))
  const hist = await fsCall({ op: 'history', path: fpath })
  hist.items && hist.items.length === 1 ? ok('history 列出备份（新→旧）') : fail('history 异常: ' + JSON.stringify(hist))
  const rs = await fsCall({ op: 'restore', path: fpath, backup: w2.backup })
  const read = await fsCall({ op: 'read', path: fpath })
  rs.ok && read.content === '第一版内容' ? ok('restore 回滚成功：文件回到第一版内容') : fail('回滚后内容异常: ' + JSON.stringify(read))
  const bad = await fsCall({ op: 'restore', path: fpath, backup: '../settings.json' })
  bad.error ? ok('非法备份路径（越出 .history）被拒绝') : fail('路径防御失效: ' + JSON.stringify(bad))

  // 生成 Part 2 需要的备份（当前磁盘 = 第一版，再写第三版 → 备份指向第一版）
  const w3 = await fsCall({ op: 'write', path: fpath, content: '第三版内容' })
  globalThis.__undoBackup = w3.backup
  globalThis.__undoPath = fpath
  // Part 2 用的发布文件
  await fsCall({ op: 'write', path: `web/share-${stamp}.html`, content: '<!doctype html><html><body><h1>分享测试页</h1></body></html>' })
  globalThis.__sharePath = `web/share-${stamp}.html`
  errors.length ? fail('页面错误: ' + errors.join('|')) : ok('Part1 无页面错误')
  await ctx.close()
}

// ============ Part 2：撤销按钮 + 发布弹层（seed 一条带工具记录的对话） ============
{
  const absUndo = 'C:\\Users\\李志崇\\Desktop\\XiaoChongAgent\\AIFiles\\' + globalThis.__undoPath.replace(/\//g, '\\')
  const absShare = 'C:\\Users\\李志崇\\Desktop\\XiaoChongAgent\\AIFiles\\web\\share-' + stamp + '.html'
  const seed = {
    activeView: 'chat',
    activeConversationId: 'c1',
    settings: { apiKey: 'test', baseUrl: '/proxy', model: 'test-model', enableTools: true },
    conversations: [
      {
        id: 'c1', title: '会话', createdAt: Date.now(),
        messages: [
          { id: 'u1', role: 'user', content: '改一下文件' },
          {
            id: 'a1', role: 'assistant', content: '已完成修改。',
            toolCallRounds: [{
              calls: [
                { id: 'tc1', idx: 0, name: 'write_file', args: { path: absUndo, content: '第三版内容' }, status: 'done', result: `已写入 ${absUndo}（5 字节，修改 +1 -1）\n[backup]${globalThis.__undoBackup}` },
                { id: 'tc2', idx: 1, name: 'write_file', args: { path: absShare, content: '<!doctype html><html><body><h1>分享测试页</h1></body></html>' }, status: 'done', result: `已写入 ${absShare}（新建）` },
              ],
            }],
          },
        ],
      },
    ],
    workflows: [],
    skills: [],
  }
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
  await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })

  // 撤销按钮出现（仅含 [backup] 的那张卡），点击后磁盘内容回滚
  const undoBtns = page.locator('.undo-btn')
  const undoN = await undoBtns.count()
  undoN === 1 ? ok('仅被覆盖写入的卡片出现「撤销」按钮（新建卡没有）') : fail('撤销按钮数量异常: ' + undoN)
  await undoBtns.first().click()
  await page.waitForSelector('.toast', { timeout: 5000 }).catch(() => {})
  const toastText = await page.evaluate(() => document.body.innerText)
  toastText.includes('已回滚') ? ok('撤销操作有 toast 回执') : fail('撤销 toast 未出现')
  const check = await page.evaluate(async (p) => {
    const res = await fetch('/local/fs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'read', path: p }) })
    return res.json()
  }, globalThis.__undoPath)
  check.content === '第一版内容' ? ok('点击撤销后磁盘文件回滚到第一版') : fail('撤销后内容异常: ' + check.content)

  // 发布弹层：链接 + 二维码 + share 端点可用
  await page.locator('.doubao-code-btn', { hasText: '🔗 发布' }).first().click()
  await page.waitForSelector('.share-pop', { timeout: 5000 })
  await page.waitForFunction(() => {
    const el = document.querySelector('.share-url')
    return el && el.textContent.includes('/share/')
  }, { timeout: 8000 }).catch(() => {})
  const shareUrl = await page.locator('.share-url').textContent().catch(() => '')
  shareUrl.includes('/share/') && shareUrl.startsWith('http://')
    ? ok('分享链接已生成：' + shareUrl.trim().slice(0, 60) + '…')
    : fail('分享链接异常: ' + shareUrl)
  const qr = await page.locator('.share-qr').count()
  qr === 1 ? ok('二维码已生成') : fail('二维码缺失')
  // /share 端点内容验证（同源，不依赖真实网卡连通性）
  const fetched = await page.evaluate(async (p) => {
    const res = await fetch('/share/' + encodeURIComponent(p))
    return { status: res.status, text: await res.text() }
  }, 'C:\\Users\\李志崇\\Desktop\\XiaoChongAgent\\AIFiles\\web\\share-' + stamp + '.html')
  fetched.status === 200 && fetched.text.includes('分享测试页')
    ? ok('/share 端点返回文件内容（同源验证）')
    : fail('/share 端点异常: ' + fetched.status + ' ' + fetched.text.slice(0, 80))
  // 防越权：.history 不允许分享
  const blocked = await page.evaluate(async (b) => {
    const res = await fetch('/share/' + encodeURIComponent(b))
    return res.status
  }, 'C:\\Users\\李志崇\\Desktop\\XiaoChongAgent\\AIFiles\\.history\\x.bak')
  blocked === 403 ? ok('.history 目录禁止分享（防越权）') : fail('.history 未封锁: ' + blocked)
  errors.length ? fail('页面错误: ' + errors.join('|')) : ok('Part2 无页面错误')
  await ctx.close()
}

// ============ Part 3：自定义 HTTP 工具（对话自动调用 + URL 参数编码 + /proxy 转发） ============
{
  const seed = {
    activeView: 'chat',
    activeConversationId: 'c1',
    settings: {
      apiKey: 'test', baseUrl: '/proxy', model: 'test-model', enableTools: true,
      httpTools: [{ name: 'weather', desc: '查询指定城市的实时天气', method: 'GET', url: 'https://api.example.com/w?city={{city}}&key=abc', params: 'city|城市中文名|必填', headers: '', body: '' }],
    },
    conversations: [{ id: 'c1', title: '会话', createdAt: Date.now(), messages: [] }],
    workflows: [],
    skills: [],
  }
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  let chatRound = 0
  let toolReq = null
  await page.route('**/proxy**', async (route) => {
    const req = route.request()
    const url = req.url()
    if (decodeURIComponent(url).includes('api.example.com')) {
      toolReq = { url: decodeURIComponent(url), auth: req.headers()['authorization'] || '' }
      return route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current: { temperature: '25' } }) })
    }
    if (req.method() !== 'POST') return route.fulfill({ status: 404, body: 'nf' })
    let body = {}
    try { body = JSON.parse(req.postData()) } catch {}
    chatRound++
    const sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n'
    if (chatRound === 1) {
      return route.fulfill({
        status: 200, headers: { 'content-type': 'text/event-stream' },
        body:
          sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'http_weather', arguments: '' } }] } }] }) +
          sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"city": "北京"}' } }] } }] }) +
          'data: [DONE]\n\n',
      })
    }
    return route.fulfill({
      status: 200, headers: { 'content-type': 'text/event-stream' },
      body: sse({ choices: [{ delta: { content: '北京当前气温 25℃。' } }] }) + 'data: [DONE]\n\n',
    })
  })
  await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
  await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
  const ta = page.locator('.composer textarea')
  await ta.fill('北京天气怎么样')
  await ta.press('Enter')
  await page.waitForFunction(() => document.body.innerText.includes('北京当前气温 25'), { timeout: 30000 }).catch(() => {})
  const final = await page.evaluate(() => document.body.innerText)
  final.includes('北京当前气温 25℃') ? ok('自定义工具调用链路完成：模型基于工具返回作答') : fail('自定义工具链路未走通，chatRound=' + chatRound + '，正文片段=' + JSON.stringify(final.slice(0, 260)))
  toolReq && toolReq.url.includes('city=%E5%8C%97%E4%BA%AC')
    ? ok('URL 模板参数已编码替换（北京 → %E5%8C%97%E4%BA%AC）')
    : fail('自定义工具请求异常: ' + (toolReq && toolReq.url))
  // 设置页出现自定义工具卡
  await page.locator('.rail-btn[title="设置"]').click()
  await page.waitForTimeout(400)
  const card = await page.locator('.set-card', { hasText: '自定义 HTTP 工具' }).count()
  card === 1 ? ok('设置页出现自定义工具配置卡') : fail('设置页工具卡缺失')
  errors.length ? fail('页面错误: ' + errors.join('|')) : ok('Part3 无页面错误')
  await ctx.close()
}

// ============ Part 4：操作流定时触发（seed 时间=1 分钟后，等待调度器扫描） ============
{
  const t = new Date(Date.now() + 65000)
  const hh = String(t.getHours()).padStart(2, '0')
  const mm = String(t.getMinutes()).padStart(2, '0')
  const seed = {
    activeView: 'workflow',
    activeWorkflowId: 'wf1',
    settings: { apiKey: 'test', baseUrl: '/proxy', model: 'test-model' },
    conversations: [],
    workflows: [{
      id: 'wf1', name: '定时日报', input: '科技',
      steps: [{ id: 's1', name: '抓取', prompt: '生成{{输入}}领域一句话日报' }],
      schedule: { enabled: true, time: `${hh}:${mm}` },
    }],
    skills: [],
  }
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text()) })
  let chatCalled = false
  await page.route('**/proxy/chat/completions**', async (route) => {
    chatCalled = true
    console.log('[e2e] chat request captured')
    const sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n'
    return route.fulfill({
      status: 200, headers: { 'content-type': 'text/event-stream' },
      body: sse({ choices: [{ delta: { content: '科技日报：AI 应用继续爆发。' } }] }) + 'data: [DONE]\n\n',
    })
  })
  await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
  await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
  console.log('[e2e] seed time =', `${hh}:${mm}`, '| now =', new Date().toTimeString().slice(0, 8))
  // 中途 dump 一次调度器可读的状态
  setTimeout(async () => {
    const mid = await page.evaluate(() => {
      const d = JSON.parse(localStorage.getItem('ai-workbench-data-v2') || '{}')
      return { wf: (d.workflows || [])[0] && { schedule: d.workflows[0].schedule, lastRunAt: d.workflows[0].lastRunAt }, now: new Date().toTimeString().slice(0, 8) }
    }).catch(() => null)
    if (mid) console.log('[e2e] mid-state:', JSON.stringify(mid))
  }, 45000)
  await page.addInitScript((d) => localStorage.setItem('ai-workbench-data-v2', JSON.stringify(d)), seed)
  await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' })
  // 定时配置条可见
  const sched = await page.locator('.wf-schedule').count()
  sched === 1 ? ok('操作流页出现定时运行配置条') : fail('定时配置条缺失')
  // 等待调度器触发（扫描间隔 20s；注意 waitForFunction 的 options 必须是第三个参数）
  await page.waitForFunction(() => {
    const d = JSON.parse(localStorage.getItem('ai-workbench-data-v2') || '{}')
    const wf = (d.workflows || [])[0]
    return wf && !!wf.lastRunAt
  }, null, { timeout: 100000 }).catch(() => {})
  const state = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ai-workbench-data-v2') || '{}')
    return (d.workflows || [])[0] || {}
  })
  state.lastRunAt && chatCalled ? ok('定时触发成功：调度器自动运行了操作流') : fail('定时未触发（chatCalled=' + chatCalled + ' lastRunAt=' + state.lastRunAt + '）')
  state.lastRunOk ? ok('定时运行结果记录为成功') : fail('定时运行结果异常')
  const lastTxt = await page.evaluate(() => document.body.innerText)
  lastTxt.includes('上次自动运行') ? ok('UI 显示「上次自动运行」回执') : fail('UI 未显示自动运行回执')
  errors.length ? fail('页面错误: ' + errors.join('|')) : ok('Part4 无页面错误')
  await ctx.close()
}

await browser.close()
if (!process.exitCode) console.log('— 全部通过 —')
