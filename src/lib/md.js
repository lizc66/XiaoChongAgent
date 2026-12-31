// 迷你 Markdown 渲染器（安全转义后渲染常用语法）
function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function inline(s) {
  return s
    // Markdown 图片 ![alt](https://…) → 内联 <img>（点击新标签打开原图）。须在链接规则前执行，否则被 []() 吞掉。
    // 文本已 esc 转义，URL 里的 & 是 &amp; 实体，浏览器解析属性时会还原
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+|data:image\/[^)\s]+)\)/g, '<span class="md-img-box"><a class="md-img-wrap" href="$2" data-img="$2" title="点击预览大图"><img class="md-img" src="$2" alt="$1" loading="lazy" /></a><button class="md-img-dl" type="button" data-act="img-download" data-url="$2" title="下载图片"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg><span>下载</span></button></span>')
    // Markdown 链接 [来源名](https://…)：新标签打开（在转义后的文本上运行，href 已安全）
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a class="ext-link" href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/`([^`]+)`/g, (all, code) => {
      // 形如 Windows 绝对文件路径（盘符开头 + 扩展名结尾）的行内代码 → 可点击查看源码
      // 点击行为由消息区事件委托（onMdClick）处理，这里只负责渲染
      if (/^[a-zA-Z]:[\\/][^`]+\.[a-zA-Z0-9]{1,8}$/.test(code)) {
        return `<code class="file-link" data-path="${code}" title="点击查看源码">${code}</code>`
      }
      return `<code>${code}</code>`
    })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
}

/** 拆一行表格的单元格：| a | b | 或 a | b（首尾管道可省），空首尾段丢弃 */
function tableCells(line) {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}
const isTableRow = (line) => /^\s*\|?.*\|/.test(line) && line.includes('|')
const isTableSep = (line) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(line)

function renderBlock(text, headingOffset = 2) {
  const lines = esc(text).split('\n')
  const out = []
  let list = null // 'ul' | 'ol'
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`)
      list = null
    }
  }
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trimEnd()
    if (!line.trim()) {
      closeList()
      continue
    }
    // Markdown 表格：当前行是行内容、下一行是 |---|---| 分隔行 → 收集连续行渲染成 <table>
    if (isTableRow(line) && li + 1 < lines.length && isTableSep(lines[li + 1])) {
      closeList()
      const head = tableCells(line)
      const rows = []
      li += 2
      while (li < lines.length && isTableRow(lines[li]) && lines[li].trim()) {
        rows.push(tableCells(lines[li]))
        li++
      }
      li--
      const cell = (c, tag) => `<${tag}>${inline(c)}</${tag}>`
      const thead = `<thead><tr>${head.map((c) => cell(c, 'th')).join('')}</tr></thead>`
      // 流式场景：数据行还没到（截断）时只渲染表头，不出空 tbody
      const tbody = rows.length
        ? `<tbody>${rows.map((r) => `<tr>${head.map((_, ci) => cell(r[ci] || '', 'td')).join('')}</tr>`).join('')}</tbody>`
        : ''
      // 外层 .md-table 负责横向滚动，table 保持 width:auto 紧凑自适应，不再撑满整行
      out.push(`<div class="md-table"><table>${thead}${tbody}</table></div>`)
      continue
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      closeList()
      // headingOffset：消息场景标题降两级（# → h3）避免过大；文档预览传 0 保持原始层级
      const level = Math.min(h[1].length + headingOffset, 6)
      out.push(`<h${level}>${inline(h[2])}</h${level}>`)
      continue
    }
    const ul = line.match(/^[-*]\s+(.*)$/)
    const ol = line.match(/^\d+[.)]\s+(.*)$/)
    if (ul) {
      if (list !== 'ul') {
        closeList()
        out.push('<ul>')
        list = 'ul'
      }
      out.push(`<li>${inline(ul[1])}</li>`)
      continue
    }
    if (ol) {
      if (list !== 'ol') {
        closeList()
        out.push('<ol>')
        list = 'ol'
      }
      out.push(`<li>${inline(ol[1])}</li>`)
      continue
    }
    closeList()
    out.push(`<p>${inline(line)}</p>`)
  }
  closeList()
  return out.join('')
}

/**
 * 清理模型把内部工具调用协议（DSML）当正文吐出来的泄漏文本。
 * 形如 < | DSML | invoke name="read_file"> / </ | DSML | parameter> 的行整行移除——
 * 这些是协议噪音，工具执行的细节界面已用工具卡片展示，正文里不需要。
 */
export function stripDsml(src) {
  if (src == null || src === '') return ''
  const s = String(src)
  if (!s.includes('DSML')) return s
  const kept = s
    .split('\n')
    .filter((line) => !/\|\s*DSML\s*\|/i.test(line) && !/<\/?\s*DSML\b/i.test(line))
  // 成块删除后常留下大段空白，压缩连续空行
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function renderMarkdown(src, { headingOffset = 2 } = {}) {
  if (!src) return ''
  src = stripDsml(src)
  if (!src) return ''
  // 行锚定围栏扫描（替代旧的全局 split）：只认"行首（≤3 空格缩进）的 ```"作为围栏开/合，
  // 正文行中间出现的 ``` （行内装饰、嵌在注释/例子里）一律当普通文本，不会再把整条消息的
  // 围栏配对关系打乱——否则一半代码留在深色块里、另一半掉到白底段落，布局完全错乱。
  const lines = String(src).split('\n')
  const segs = [] // { type:'text', text } | { type:'code', lang, code }
  let textBuf = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const open = line.match(/^ {0,3}```\s*(\S*)\s*(.*)$/)
    if (open) {
      // 开围栏：语言取 info 串首词（容错 "``` js" 这类空格写法）
      if (textBuf.length) { segs.push({ type: 'text', text: textBuf.join('\n') }); textBuf = [] }
      const lang = (open[1] || '').toLowerCase()
      i++
      const codeLines = []
      let closed = false
      while (i < lines.length) {
        // 闭合围栏：行首 ``` 后只允许空白（CommonMark 规则），带文字的行不算闭合
        if (/^ {0,3}```\s*$/.test(lines[i])) { closed = true; i++; break }
        codeLines.push(lines[i]); i++
      }
      // 未闭合（模型忘了收尾或流式截断）：剩余内容整体当代码渲染，优雅兜底
      segs.push({ type: 'code', lang, code: codeLines.join('\n') })
    } else {
      textBuf.push(line); i++
    }
  }
  if (textBuf.length) segs.push({ type: 'text', text: textBuf.join('\n') })
  let html = ''
  for (const seg of segs) {
    if (seg.type === 'text') { html += renderBlock(seg.text, headingOffset); continue }
    const lang = seg.lang
    const code = esc(seg.code)
    // HTML/SVG 代码块带"预览"按钮（点击事件由消息区事件委托处理，代码从 DOM 读取）；其他语言块带"复制"按钮
    const canPreview = /^(html?|svg)$/.test(lang)
    const ops = canPreview
      ? `<button class="code-act" data-act="preview" data-lang="${esc(lang)}" title="在右侧面板预览">◉ 预览</button>`
      : `<button class="code-act" data-act="copy" title="复制代码">⧉ 复制</button>`
    // with-lang：右上角浮动语言标签/按钮占住一行高度，首行代码加 padding 让位，不再从标签底下穿过
    const langLabel = lang ? `<span class="code-lang${canPreview ? ' has-ops' : ''}">${esc(lang)}</span>` : ''
    html += `<pre class="code-block${canPreview ? ' has-ops' : ''}${lang ? ' with-lang' : ''}">${langLabel}${ops}<code>${code}</code></pre>`
  }
  return html
}
