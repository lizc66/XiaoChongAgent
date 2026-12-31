<template>
  <div class="chat-view">
    <!-- 左栏：对话主体（预览面板打开时被挤到左侧） -->
    <div class="chat-main">
    <template v-if="conv">
      <!-- 顶部标题栏（豆包风格：居中标题 + 灰色提示） -->
      <div class="chat-header">
        <div class="chat-header-title">{{ conv.title }}</div>
        <div class="chat-header-sub">AI 生成可能有误 请核实</div>
      </div>

      <div class="chat-messages" ref="listEl" @scroll="onScroll">
        <!-- 长会话窗口化渲染：只渲染最近 renderLimit 条，更早的分批加载 -->
        <div v-if="hiddenCount > 0" class="load-earlier">
          <button class="btn btn-sm" @click="loadEarlier">
            ↑ 显示更早消息（还有 {{ hiddenCount }} 条）
          </button>
        </div>
        <div v-for="m in visibleMessages" :key="m.id" :class="['msg', m.role]" @mouseenter="hoverId = m.id" @mouseleave="hoverId === m.id && (hoverId = null)">
          <div class="msg-body">
            <!-- 系统提示：配置变更等轻量通知，居中胶囊样式（不入 API 上下文） -->
            <div v-if="m.role === 'sysnote'" class="sysnote">{{ m.content }}</div>
            <!-- 用户消息：右对齐浅灰气泡 + 图片 -->
            <template v-else-if="m.role === 'user'">
              <div v-if="m.images && m.images.length" class="msg-images">
                <img
                  v-for="(src, i) in m.images"
                  :key="i"
                  :src="src"
                  class="msg-image"
                  alt="附件图片"
                  @click="previewSrc = src"
                />
              </div>
              <!-- 文本附件：芯片列表（完整内容已内联进消息，展示时剥离） -->
              <div v-if="m.attachments && m.attachments.length" class="msg-attachments">
                <span v-for="a in m.attachments" :key="a.name" class="msg-attach-chip" :title="'已附加文件：' + a.name">📄 {{ a.name }}</span>
              </div>
              <div v-if="userText(m)" class="msg-content">{{ userText(m) }}</div>
            </template>
            <!-- AI 消息：无气泡平铺，回答区直接铺在页面上 -->
            <template v-else>
              <!-- 深度思考时间线（豆包式）：思考文本与工具动作按轮次穿插在一个可折叠块里 -->
              <details
                v-if="thinkFlowOf(m)"
                :class="['think-flow', { thinking: m.id === streamingId && streaming }]"
                :open="m.id === streamingId && streaming"
              >
                <summary>
                  <span class="think-icon">✦</span>
                  <span class="think-label">
                    {{ m.id === streamingId && streaming ? (m.thinkStart ? (thinkGenPhase(m) ? '生成回答中' : (thinkPaused(m) ? '等待输出' : '正在思考')) : '执行工具中') : '已思考' }}<template v-if="thinkTotalOf(m)">（用时 {{ thinkTotalOf(m) }}）</template><template v-if="genWaitOf(m)">（首字等待 {{ genWaitOf(m) }}）</template>
                  </span>
                  <span v-if="thinkMetaOf(m)" class="think-meta">{{ thinkMetaOf(m) }}</span>
                  <span v-if="m.deepThink" class="reasoning-deep">max</span>
                  <span v-if="m.id === streamingId && streaming && !(m.thinkStart && thinkGenPhase(m))" class="reasoning-dots"><i></i><i></i><i></i></span>
                  <span class="flow-chevron">›</span>
                </summary>
                <div class="think-body" @scroll="onThinkScroll">
                  <!-- 流程式时间线：左侧图标圆点 + 竖向轨道，按 执行 → 步骤 → 总结 → 进度 → 完成 组织 -->
                  <div class="tl">
                    <!-- 起点：Agent 正在执行（纯问答无工具动作时隐藏，直接从思考步骤开始） -->
                    <div v-if="tlIsAgent(m)" class="tl-node">
                      <span class="tl-dot run" :class="{ pulsing: m.id === streamingId && streaming }">✦</span>
                      <span class="tl-label" :class="{ dim: !(m.id === streamingId && streaming) }">{{ m.id === streamingId && streaming ? 'Agent 正在执行…' : 'Agent 执行' }}</span>
                    </div>
                    <template v-for="(it, ti) in thinkFlowOf(m).items" :key="ti">
                      <!-- 思考段落（轮次分隔标签已按需求移除：不展示第几轮，只看步骤流） -->
                      <div v-if="it.type === 'think'" class="tl-node">
                        <span class="tl-dot think" :class="{ live: it.live }">…</span>
                        <div :class="['tl-think', { live: it.live }]"><div v-for="(ln, li) in thinkLines(it.text)" :key="li" :class="['think-line', { key: ln && THINK_KEY_RE.test(ln), stage: ln && THINK_STAGE_RE.test(ln) }]">{{ ln }}</div></div>
                      </div>
                      <!-- 工具步骤：完成变绿勾，进行中转圈，异常红/黄 -->
                      <div v-else :class="['tl-node', 'tl-tool', it.status]">
                        <span class="tl-dot tool" :class="[it.status, { spinning: it.status === 'running' }]">
                          <template v-if="it.status === 'success'">✓</template>
                          <template v-else>{{ it.icon }}</template>
                        </span>
                        <div class="tl-tool-main">
                          <div class="tl-tool-row">
                            <span class="think-tool-title">{{ it.title }}</span>
                            <a v-if="it.url" class="tl-link" :href="it.url" target="_blank" rel="noopener" :title="it.url + '（点击在新标签页打开）'">{{ it.target }}</a>
                            <span v-else class="think-tool-target">{{ it.target }}</span>
                            <span v-if="it.cost" class="flow-cost">{{ it.cost }}</span>
                            <span v-if="it.status && it.status !== 'success'" class="flow-status" :class="it.status">{{ statusLabel(it.status) }}</span>
                          </div>
                          <span v-if="it.digest" class="think-tool-digest">{{ it.digest }}</span>
                        </div>
                      </div>
                    </template>
                    <!-- 总结分析：思考/工具结束进入生成阶段（对应截图「正在切换 Agent」环节） -->
                    <div v-if="tlShowSummary(m)" class="tl-node tl-sum">
                      <span class="tl-dot sum" :class="{ done: !(m.id === streamingId && streaming), spinning: m.id === streamingId && streaming }">{{ m.id === streamingId && streaming ? '⋯' : '✓' }}</span>
                      <span class="tl-label" :class="{ dim: !(m.id === streamingId && streaming) }">{{ m.id === streamingId && streaming ? '正在总结分析…' : '总结分析完成' }}</span>
                    </div>
                    <!-- 任务进度：轮次进度条（对应截图「任务进度：已完成 2/5」） -->
                    <div v-if="tlRoundsDone(m) > 0" class="tl-node tl-progress">
                      <span class="tl-dot prog" :class="tlProgressClass(m)">{{ m.id === streamingId && streaming ? '⋯' : '✓' }}</span>
                      <div class="tl-progress-main">
                        <span class="tl-progress-text">任务进度：{{ m.id === streamingId && streaming ? '问题解决中…' : '已解决' }}</span>
                        <div class="tl-progress-bar"><i :class="tlProgressClass(m)" :style="{ width: tlProgressWidth(m) }"></i></div>
                      </div>
                    </div>
                    <!-- 终态：任务完成 / 任务失败（纯问答不显示，头部「已思考（用时）」已足够） -->
                    <div v-if="!(m.id === streamingId && streaming) && (m.error || tlIsAgent(m))" :class="['tl-node', m.error ? 'tl-fail' : 'tl-done-node']">
                      <span class="tl-dot fin" :class="m.error ? 'error' : 'done'">{{ m.error ? '✕' : '✓' }}</span>
                      <span class="tl-label" :class="m.error ? 'fail-label' : 'done-label'">{{ m.error ? '任务中止' : '任务完成' }}<template v-if="!m.error && thinkTotalOf(m)">（用时 {{ thinkTotalOf(m) }}）</template><template v-if="m.error">（{{ m.error }}）</template></span>
                    </div>
                  </div>
                </div>
              </details>

              <!-- 任务执行进度：仅无时间线块的消息使用（有时间线时进度条已并入轨道节点） -->
              <div v-if="!thinkFlowOf(m) && m.id === streamingId && streaming && m.toolRound" class="flow-progress">
                <div class="flow-progress-bar"><i :style="{ width: Math.min((m.toolRound || 1) * 12, 96) + '%' }"></i></div>
                <span class="flow-progress-text">执行任务 · 第 {{ m.toolRound }} 轮</span>
              </div>

              <!-- 工具轮之间的过程性旁白：折叠归档，最终回答只显示结论 -->
              <details v-if="m.intermediate && m.intermediate.length" class="narrations">
                <summary>
                  🗂 过程记录（{{ m.intermediate.length }} 条）
                  <span v-if="m.id === streamingId && m.toolRound" class="narration-round"> · 工具执行中 第 {{ m.toolRound }} 轮</span>
                </summary>
                <div v-for="(t, i) in m.intermediate" :key="i" class="narration-item">{{ t }}</div>
              </details>

              <!-- 检索卡片：豆包式「搜索 N 个关键词，参考 M 篇资料」，展开显示关键词与编号来源（点击右侧面板打开原文，中键/右键仍可新标签） -->
              <details v-if="searchCardOf(m).has" class="web-sources" open>
                <summary>
                  <span class="ws-icon"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg></span>
                  <span class="ws-title">{{ searchCardOf(m).queries.length ? `搜索 ${searchCardOf(m).queries.length} 个关键词，参考 ${searchCardOf(m).sources.length} 篇资料` : `查阅 ${searchCardOf(m).sources.length} 个数据源` }}</span>
                  <span class="ws-domains">{{ [...new Set(searchCardOf(m).sources.map((s) => s.domain))].slice(0, 3).join('、') }}</span>
                  <span class="flow-chevron">›</span>
                </summary>
                <div class="ws-body">
                  <div v-for="(q, qi) in searchCardOf(m).queries" :key="'q' + qi" class="ws-query">"{{ q }}"</div>
                  <ol class="ws-list">
                    <li v-for="(s, si) in searchCardOf(m).sources" :key="si">
                      <a :href="s.url" target="_blank" rel="noopener" :title="s.url + '（点击在新标签页打开）'"><span class="ws-n">{{ si + 1 }}.</span>{{ s.title }}</a>
                    </li>
                  </ol>
                </div>
              </details>

              <!-- Agent 执行流程：结构化步骤（无深度思考的消息用）；有时间线块时工具动作已在其中，不再重复 -->
              <div v-if="!thinkFlowOf(m) && flowStepsOf(m).length" class="flow-steps">
                <template v-for="(st, si) in flowStepsOf(m)" :key="si">
                  <!-- 归组节点：连续查阅类动作折叠为一项；连续失败抓取合并为一项标红 -->
                  <details v-if="st.group" :class="['flow-step', 'is-group', st.status]">
                    <summary>
                      <span class="flow-icon">{{ st.icon }}</span>
                      <span class="flow-title">{{ st.title }}</span>
                      <span class="flow-summary">{{ st.summary }}</span>
                      <span v-if="st.cost" class="flow-cost">{{ st.cost }}</span>
                      <span v-if="st.status" class="flow-status" :class="st.status">{{ statusLabel(st.status) }}</span>
                      <span class="flow-chevron">›</span>
                    </summary>
                    <div class="flow-children">
                      <div v-for="(c, ci) in st.children" :key="ci" class="flow-child">
                        <span class="flow-icon">{{ c.icon }}</span>
                        <span class="flow-title">{{ c.title }}</span>
                        <span class="flow-summary">{{ c.summary }}</span>
                        <span v-if="c.cost" class="flow-cost">{{ c.cost }}</span>
                        <span v-if="c.status && c.status !== 'success'" class="flow-status" :class="c.status">{{ statusLabel(c.status) }}</span>
                      </div>
                    </div>
                  </details>
                  <!-- 一级步骤：running 转圈 / warn 黄 / error 红 -->
                  <details v-else :class="['flow-step', st.status]">
                    <summary>
                      <span class="flow-icon">{{ st.icon }}</span>
                      <span class="flow-title">{{ st.title }}</span>
                      <span class="flow-summary">{{ st.summary }}</span>
                      <span v-if="st.cost" class="flow-cost">{{ st.cost }}</span>
                      <span class="flow-status" :class="st.status">{{ statusLabel(st.status) }}</span>
                      <span class="flow-chevron">›</span>
                    </summary>
                    <pre v-if="st.detail && st.status !== 'success'">{{ st.detail }}</pre>
                  </details>
                </template>
              </div>

              <div
                v-if="m.content"
                :class="['msg-content', 'md', { streaming: m.id === streamingId }]"
                @click="onMdClick"
                v-html="renderMarkdown(m.content)"
              ></div>

              <!-- 工具卡片：只展示 write_file 的代码卡片，list_dir/read_file 等查询类工具不在页面上显示 -->
              <div v-if="displayCallsOf(m).some((t) => t.name === 'write_file')" class="tool-records">
                <template v-for="(t, i) in displayCallsOf(m)" :key="i">
                  <div v-if="t.name === 'write_file'" :class="['tool-record', t.status, { bare: t.args && t.args.content }]">
                  <!-- write_file：只展示代码卡片（头部工具名/路径行都省去） -->
                  <template v-if="t.name === 'write_file' && t.args && t.args.content">
                    <div class="doubao-code">
                      <div class="doubao-code-head">
                        <button class="doubao-code-lang" @click="t.codeCollapsed = !t.codeCollapsed">
                          {{ codeLangOf(t.args.path) }} <span class="chevron" :class="{ down: t.codeCollapsed }">︿</span>
                        </button>
                        <span v-if="t.status === 'streaming'" class="code-gen-hint">生成中<i></i><i></i><i></i></span>
                        <!-- 改动徽标：有改前版本时可展开行级 diff（WorkBuddy 式「改了哪个文件、改了什么」） -->
                        <button v-else-if="changeStatOf(t, m)" class="doubao-code-btn diff-toggle" :class="{ on: t.showDiff }" title="查看本次改了哪些行" @click="t.showDiff = !t.showDiff">
                          改动 <b class="diff-add">+{{ changeStatOf(t, m).added }}</b> <b class="diff-del">-{{ changeStatOf(t, m).removed }}</b>
                        </button>
                        <span v-else-if="/，新建/.test(String(t.result || ''))" class="diff-new">新建</span>
                        <div class="doubao-code-actions">
                          <button v-if="backupOf(t)" class="doubao-code-btn undo-btn" title="把文件回滚到本次修改前的内容" @click="restoreBackup(t)">↺ 撤销</button>
                          <button class="doubao-code-btn" title="生成局域网分享链接与二维码" @click="openShare(t.args.path)">🔗 发布</button>
                          <button class="doubao-code-btn" title="在右侧面板预览" @click="openPreview(t.args.path)">◉ 预览</button>
                          <button class="doubao-code-btn" title="下载文件" @click="downloadCode(t)">⤓</button>
                          <button class="doubao-code-btn" title="复制代码" @click="copyCode(t)">⧉</button>
                        </div>
                      </div>
                      <!-- 行级改动视图：绿增红删 + 上下文行 -->
                      <div v-if="t.showDiff && changeStatOf(t, m)" class="diff-view">
                        <div v-for="(r, ri) in changeStatOf(t, m).rows" :key="ri" :class="['diff-row', r.t]">
                          <span class="diff-sign">{{ r.t === 'add' ? '+' : r.t === 'del' ? '-' : ' ' }}</span><span class="diff-text">{{ r.s }}</span>
                        </div>
                      </div>
                      <!-- 流式期间渲染纯文本（每 token 重跑语法高亮太贵），完成后再切高亮；diff 展开时代码体隐藏 -->
                      <pre v-show="!t.codeCollapsed && !(t.showDiff && changeStatOf(t, m))" class="doubao-code-body"><code v-if="t.status === 'streaming'">{{ t.args.content }}</code><code v-else v-html="highlightCode(t.args.content, codeLangOf(t.args.path))"></code></pre>
                    </div>
                  </template>
                  <!-- 其他工具：保留工具名头部 + 参数行 -->
                  <template v-else>
                    <div class="tool-head">🔧 {{ t.name }} <span class="tool-status">{{ statusText(t) }}</span></div>
                    <div class="tool-detail">{{ fmtArgs(t.args) }}</div>
                  </template>
                  <!-- write_file 的成功回执（"已写入 N 字节"）不再显示；失败时的错误信息仍保留 -->
                  <details v-if="t.result && !(t.name === 'write_file' && /^已写入/.test(t.result))">
                    <summary>查看结果</summary>
                    <pre>{{ t.result }}</pre>
                  </details>
                </div>
                </template>
              </div>

              <div v-if="m.error" class="msg-error">{{ m.error }}</div>

              <!-- 回退代码卡片：AI 用命令改过站点 HTML（命令里提到该文件/目录）但没走 write_file 时，
                   在那条消息下展示该 HTML 的当前磁盘源码；后续纯问答轮不会让它消失 -->
              <div v-if="fbCard && fbCard.msgId === m.id" class="tool-records">
                <div class="tool-record done bare">
                  <div class="doubao-code">
                    <div class="doubao-code-head">
                      <button class="doubao-code-lang" title="点击折叠/展开" @click="fbCollapsed = !fbCollapsed">
                        {{ codeLangOf(fbCard.path) }} <span class="fb-path">· {{ shortPath(fbCard.path) }}</span>
                        <span v-if="fbLines" class="fb-meta">{{ fbLines }} 行</span>
                        <span class="chevron" :class="{ down: fbCollapsed }">︿</span>
                      </button>
                      <div class="doubao-code-actions">
                        <button class="doubao-code-btn" title="在右侧面板预览" @click="openPreview(fbCard.path)">◉ 预览</button>
                        <button class="doubao-code-btn" title="复制代码" @click="copyFb">⧉</button>
                      </div>
                    </div>
                    <pre v-show="!fbCollapsed && fbContent" class="doubao-code-body"><code v-html="highlightCode(fbContent, codeLangOf(fbCard.path))"></code></pre>
                    <div v-if="!fbContent && !fbCollapsed" class="fb-loading"><span class="preview-spinner"></span>正在读取文件当前内容…</div>
                  </div>
                </div>
              </div>

              <!-- 站点预览入口：本条消息写出的 HTML（或回退到会话最近一次）时常显，一键在右侧面板打开整站；流式输出中不显示 -->
              <button v-if="siteEntryOf(m) && !(m.id === streamingId && streaming)" class="site-preview-btn" @click="openPreview(siteEntryOf(m))">
                ◉ 预览站点 · {{ shortPath(siteEntryOf(m)) }}
              </button>

              <!-- 消息操作条：容器常驻占位（高度固定），hover 只切换透明度，避免插入/移除导致的布局晃动 -->
              <div :class="['msg-actions', { show: hoverId === m.id && m.id !== streamingId }]">
                <button class="msg-action" @click="quoteMessage(m)">❝ 引用</button>
                <button class="msg-action" @click="copyMessage(m)">⧉ {{ copiedId === m.id ? '已复制' : '复制' }}</button>
                <button v-if="isLastAssistant(m)" class="msg-action" @click="regenerate">↻ 重新生成</button>
              </div>
            </template>
          </div>
        </div>
        <div v-if="waiting" class="typing">AI 正在思考<span class="dots"><i></i><i></i><i></i></span><span v-if="waitSeconds" class="typing-sec" :class="{ slow: waitSeconds.slow }">（已等待 {{ waitSeconds.txt }}）</span></div>

        <!-- 建议追问 chips（最后一条为 AI 回复时展示） -->
        <div v-if="showSuggestions" class="suggestions">
          <button v-for="s in suggestions" :key="s" class="suggestion-chip" @click="applySuggestion(s)">
            {{ s }} <span class="arrow">→</span>
          </button>
        </div>
      </div>

      <!-- 输入区：大圆角卡片 + 底部工具条；支持拖拽图片/文本文件进输入框附加 -->
      <div class="composer">
        <div
          :class="['composer-box', { 'drag-over': dragDepth > 0 }]"
          @dragenter.prevent="dragDepth++"
          @dragover.prevent
          @dragleave="dragDepth > 0 && dragDepth--"
          @drop.prevent="onDrop"
        >
          <!-- "/" 快捷指令菜单：输入 / 开头时浮动在输入框上方 -->
          <div v-if="slashOpen" class="slash-menu">
            <button
              v-for="(c, i) in slashMatches"
              :key="c.cmd"
              :class="['slash-item', { active: i === 0 }]"
              type="button"
              @mousedown.prevent
              @click="applySlash(c)"
            >
              <span class="slash-cmd">{{ c.cmd }}</span>
              <span class="slash-label">{{ c.label }}</span>
              <span v-if="i === 0" class="slash-enter">Enter</span>
            </button>
          </div>
          <!-- 待发送图片 / 文本附件预览条 -->
          <div v-if="pendingImages.length || pendingFiles.length" class="composer-images">
            <div v-for="(img, i) in pendingImages" :key="'i' + i" class="composer-image">
              <img :src="img" alt="待发送图片" />
              <button class="composer-image-del" title="移除" @click="removePending(i)">✕</button>
            </div>
            <div v-for="(f, i) in pendingFiles" :key="'f' + i" class="composer-file">
              <span class="composer-file-icon">📄</span>
              <span class="composer-file-name" :title="f.name">{{ f.name }}</span>
              <button class="composer-image-del" title="移除" @click="removeFile(i)">✕</button>
            </div>
          </div>
          <!-- 排队消息：AI 回复中发送的问题，当前回复结束后自动依次发出；可编辑（放回输入框）或删除 -->
          <div v-if="activeQueue.length" class="queue-list">
            <div v-for="q in activeQueue" :key="q.id" class="queue-item">
              <span class="queue-item-icon">{{ q.images && q.images.length ? '🖼' : '💬' }}</span>
              <span class="queue-item-text" :title="q.text || '(图片/附件)'">
                {{ q.text ? (q.images && q.images.length ? '[图片] ' : '') + q.text : '(图片/附件)' }}
              </span>
              <span class="queue-item-actions">
                <button class="queue-act" title="编辑（放回输入框）" @click="queueEdit(q.id)">✎</button>
                <button class="queue-act" title="取消发送" @click="queueRemove(q.id)">🗑</button>
              </span>
            </div>
          </div>
          <textarea
            ref="taEl"
            v-model="draft"
            :placeholder="streaming ? 'AI 正在回复…输入内容 Enter 排队，回复结束后自动发送' : '发消息，Enter 发送，Shift+Enter 换行；输入 / 使用快捷指令'"
            @keydown="onKey"
            @paste="onPaste"
          ></textarea>
          <div class="composer-toolbar">
            <!-- 点击外部关闭弹出菜单 -->
            <div v-if="plusOpen || skillsOpen || modelOpen" class="pop-backdrop" @click="plusOpen = false; skillsOpen = false; modelOpen = false"></div>
            <!-- ＋ 功能菜单：图片 / 文本附件 / 语音输入 -->
            <div class="plus-wrap">
              <button class="composer-plus" title="更多功能" :disabled="streaming" @click="plusOpen = !plusOpen; skillsOpen = false; modelOpen = false">＋</button>
              <div v-if="plusOpen" class="pop-menu">
                <button class="pop-item" @click="pickImages"><span>🖼</span> 插入图片</button>
                <button class="pop-item" @click="pickFiles"><span>📄</span> 附加文本文件</button>
                <button :class="['pop-item', { recording: listening || transcribing }]" :disabled="transcribing" @click="toggleVoice">
                  <span>{{ transcribing ? '⏳' : listening ? '⏹' : '🎤' }}</span>
                  {{ transcribing ? '识别中…' : listening ? '停止并识别（已录 ' + recSeconds + 's）' : '语音输入（录音转文字）' }}
                </button>
              </div>
            </div>
            <input ref="fileEl" type="file" accept="image/*,.txt,.md,.markdown,.json,.csv,.js,.ts,.py,.html,.css,.xml,.yml,.yaml,.log,.vue,.sh" multiple hidden @change="onFiles" />
            <div class="composer-chips">
              <button class="composer-chip" :class="{ on: state.settings.enableTools }" @click="state.settings.enableTools = !state.settings.enableTools">
                🛠 工具调用
              </button>
              <button
                class="composer-chip deep"
                :class="{ on: state.settings.deepThink }"
                title="开启后 AI 会先深度推理再回答（reasoning_effort=max，更慢更耗 token，适合编码与复杂任务）"
                @click="state.settings.deepThink = !state.settings.deepThink"
              >
                🧠 深度思考
              </button>
              <button
                class="composer-chip"
                :class="{ on: state.settings.debugMode }"
                title="开发者调试：显示模型原始推理文本与完整工具返回"
                @click="state.settings.debugMode = !state.settings.debugMode"
              >
                🔍 调试
              </button>
              <button class="composer-chip" :class="{ on: enabledSkills.length > 0 }" @click="skillsOpen = !skillsOpen; plusOpen = false; modelOpen = false">
                🧩 技能 {{ enabledSkills.length }}
              </button>
            </div>
            <div class="composer-right">
              <span v-if="convTokens" class="composer-count" :title="convCtxTitle">会话 ≈ {{ ctxLabel }}</span>
              <span v-if="draft.length" class="composer-count">{{ draft.length }} 字 · 约 {{ draftTokens }} token</span>
              <div class="plus-wrap">
                <button
                  :class="['composer-chip', 'model-chip', { on: !!modelOverride }]"
                  :title="modelChipTitle"
                  @click="modelOpen = !modelOpen; plusOpen = false; skillsOpen = false"
                >
                  🤖 {{ shortModel }}
                </button>
                <div v-if="modelOpen" class="pop-menu model-pop">
                  <input ref="modelInputEl" class="input mono model-pop-input" v-model="modelDraft" list="composer-model-list" placeholder="输入或从下方选择模型名" spellcheck="false" @keydown.enter.prevent="applyModel" />
                  <datalist id="composer-model-list">
                    <option v-for="m in modelPresets" :key="m" :value="m" />
                  </datalist>
                  <div class="model-pop-hint">仅对之后发送的消息生效；Enter 或点击列表项确认。</div>
                  <button
                    v-for="m in modelPresets"
                    :key="m.model"
                    :class="['pop-item', { cur: modelOverride && modelOverride.model === m.model }]"
                    :title="m.baseUrl || m.apiKey ? '此模型配置了独立的服务地址/Key' : ''"
                    @click="applyModelValue(m)"
                  >
                    <span>🤖</span> {{ m.model }} <span v-if="m.baseUrl || m.apiKey" class="prov-tag">独立</span><i v-if="modelOverride && modelOverride.model === m.model" class="cur-mark">✓</i>
                  </button>
                </div>
              </div>
              <button v-if="streaming" class="btn btn-sm" @click="stop">停止</button>
              <button v-if="streaming && canSend" class="btn btn-primary btn-sm" title="当前回复结束后自动发送" @click="send">排队发送</button>
              <button v-if="!streaming" class="btn btn-primary btn-sm" :disabled="!canSend" @click="send">发送</button>
            </div>
          </div>
          <!-- 技能面板：勾选启用 / 停用 -->
          <div v-if="skillsOpen" class="pop-menu skills-pop">
            <div v-for="s in state.skills" :key="s.id" class="skill-row" @click="s.enabled = !s.enabled">
              <span class="switch" :class="{ on: s.enabled }"></span>
              <div class="skill-row-text">
                <strong>{{ s.name }}</strong>
                <span v-if="s.description">{{ s.description }}</span>
              </div>
            </div>
            <div v-if="!state.skills.length" class="pop-empty">还没有技能，去创建一个吧</div>
            <button class="skill-manage" @click="state.activeView = 'skills'; skillsOpen = false">管理技能 →</button>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="empty-state">
      <div class="hero-orb">
        <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
      </div>
      <h3 class="hero-title">开始你的第一段对话</h3>
      <div class="hero-chips">
        <span class="hero-chip">写代码 / 修 bug</span>
        <span class="hero-chip">生成网页</span>
        <span class="hero-chip">文案 / 翻译</span>
        <span class="hero-chip">学习辅导</span>
        <span class="hero-chip">操作本机文件</span>
      </div>
      <button class="btn btn-primary" @click="newConversation">＋ 新建对话</button>
      <div class="hero-tip">提示：先到「设置」页填好 API 地址与 Key</div>
    </div>
    </div>

    <!-- 图片全屏预览 -->
    <div v-if="previewSrc" class="lightbox" @click="previewSrc = null">
      <img :src="previewSrc" alt="预览" @click.stop />
      <button class="lightbox-dl" type="button" @click.stop="downloadImage(previewSrc)">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M5 21h14" /></svg>
        下载图片
      </button>
      <div class="lightbox-tip">点击空白处关闭</div>
    </div>

    <!-- 发布分享弹层：AIFiles 文件 → 局域网 /share 链接 + 二维码 -->
    <div v-if="shareOpen" class="share-mask" @click.self="shareOpen = false">
      <div class="share-pop">
        <div class="share-head">
          <span>🔗 发布分享</span>
          <button class="side-del" @click="shareOpen = false">✕</button>
        </div>
        <div class="share-path" :title="sharePath">{{ shortPath(sharePath) }}</div>
        <template v-if="shareUrl">
          <img v-if="shareQr" class="share-qr" :src="shareQr" alt="扫码访问" />
          <div class="share-url" :title="shareUrl">{{ shareUrl }}</div>
          <div class="share-tip">同一 Wi-Fi 下的手机 / 电脑扫码或打开链接即可访问；需保持本机应用处于运行状态。</div>
          <button class="btn btn-primary share-copy" @click="copyShareUrl">⧉ 复制链接</button>
        </template>
        <div v-else class="share-loading"><span class="preview-spinner"></span>正在获取局域网信息…</div>
      </div>
    </div>

    <!-- 网页预览：右侧拉起的面板。三种模式：write_file 写出的本地文件（iframe src 加载）、
         AI 直接输出的 HTML/SVG 代码块（iframe srcdoc 渲染）、外部网页链接（经 /proxy 嵌入），对话内容被顶向左侧 -->
    <transition name="pane">
      <div v-if="previewFile || previewContent || previewExternal" class="web-preview" :style="{ flexBasis: previewRatio * 100 + '%' }">
        <div class="preview-resizer" title="拖动调整预览面板宽度" @mousedown.prevent="startResizePreview"></div>
        <div class="web-preview-bar">
          <span class="web-preview-path" :title="previewTitle">
            📄 {{ previewTitle }}
            <!-- 本次写入的行级改动统计：绿色新增 / 红色删除；新建文件给标签 -->
            <span v-if="previewDiff && previewDiff.isNew" class="diff-new">新建</span>
            <span v-else-if="previewDiff" class="diff-stat">
              <b class="diff-add">+{{ previewDiff.added }}</b>
              <b class="diff-del">-{{ previewDiff.removed }}</b>
            </span>
          </span>
          <div class="web-preview-actions">
            <button v-if="previewFile" class="msg-action" title="生成局域网分享链接与二维码" @click="openShare(previewFile)">🔗 发布</button>
            <button v-if="previewFile && (isHtmlPath(previewFile) || isMdPath(previewFile))" class="msg-action" @click="togglePreviewMode">
              {{ previewMode === 'page' ? '</> 源码' : (isMdPath(previewFile) ? '◉ 文档' : '◉ 页面') }}
            </button>
            <button class="msg-action" @click="openPreviewInNewTab">↗ 新标签打开</button>
            <button class="msg-action" @click="closePreview">✕ 关闭</button>
          </div>
        </div>
        <!-- 外部网页模式：iframe 经本地代理加载（代理剥掉嵌入限制响应头）；
             沙箱不给 same-origin——代理内容与我们同源，放开会读到应用的 localStorage（含 API Key） -->
        <iframe
          v-if="previewExternal"
          v-show="!previewLoading"
          class="web-preview-frame"
          :src="'/proxy?target=' + encodeURIComponent(previewExternal)"
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          @load="previewLoading = false"
        ></iframe>
        <!-- HTML：页面模式 iframe 渲染（文件模式 src / 代码块模式 srcdoc）；源码模式与其他文本文件（js/css/json…）：直接显示内容 -->
        <iframe
          v-else-if="previewContent || (isHtmlPath(previewFile) && previewMode === 'page')"
          v-show="!previewLoading"
          class="web-preview-frame"
          :src="previewContent ? undefined : webPreviewSrc"
          :srcdoc="previewContent || undefined"
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          @load="previewLoading = false"
        ></iframe>
        <!-- Markdown 文档模式：渲染成排版后的文档视图（@click 复用消息区委托，文档内的文件路径也可点击） -->
        <div
          v-else-if="isMdPath(previewFile) && previewMode === 'page' && !previewLoading"
          class="web-preview-md md-view"
          v-html="mdHtml"
          @click="onMdClick"
        ></div>
        <!-- 图片文件：img 渲染，棋盘格底衬出透明区域（加载中隐藏但保持渲染，img 的 @load 才能触发） -->
        <div v-else-if="isImagePath(previewFile) && previewMode === 'page'" v-show="!previewLoading" class="web-preview-image">
          <img :src="webPreviewSrc" :alt="previewFile" @load="previewLoading = false" @error="previewLoading = false" />
        </div>
        <!-- 音视频文件：原生控件播放 -->
        <video
          v-else-if="isVideoPath(previewFile) && previewMode === 'page' && !previewLoading"
          class="web-preview-media"
          :src="webPreviewSrc"
          controls
          autoplay
          @loadeddata="previewLoading = false"
        ></video>
        <audio
          v-else-if="isAudioPath(previewFile) && previewMode === 'page' && !previewLoading"
          class="web-preview-media"
          :src="webPreviewSrc"
          controls
          @canplaythrough="previewLoading = false"
        ></audio>
        <pre v-else-if="!previewLoading" class="web-preview-text"><code v-html="highlightCode(previewText, codeLangOf(previewFile))"></code></pre>
        <!-- 加载中：资源就绪前显示转圈动画，避免白屏/半成品闪现 -->
        <div v-if="previewLoading" class="web-preview-loading">
          <div class="preview-spinner"></div>
          <div class="preview-loading-tip">页面加载中…</div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { state, newConversation } from '../store/app.js'
import { chatStream } from '../lib/llm.js'
import { createTypewriter } from '../lib/typewriter.js'
import { builtinTools, executeTool, buildHttpTools } from '../lib/tools.js'
import { renderMarkdown, stripDsml } from '../lib/md.js'
import { uid } from '../lib/storage.js'
import { toast, confirmDialog } from '../lib/dialog.js'
import { startRecording, transcribe } from '../lib/stt.js'
import { recordTool } from '../lib/metrics.js'
import { buildMcpTools, syncMcpServers } from '../lib/mcp.js'

const draft = ref('')
const taEl = ref(null)
// 流式回复状态按对话隔离（convId -> 正在流式输出的消息 id），切换/新建对话互不串状态
const streamMsg = reactive({})
const listEl = ref(null)
const aborters = new Map() // convId -> AbortController
let stickBottom = true // 用户位于底部附近时才自动跟随滚动

// ---------- 多模态输入：图片 + 文本附件 ----------
const pendingImages = ref([]) // dataURL 列表
const pendingFiles = ref([]) // 文本附件 [{ name, content }]，发送时注入消息
const fileEl = ref(null)
const previewSrc = ref(null) // 全屏预览（图片）

// 文本附件按扩展名识别（其余按 MIME 判定为图片）
const TEXT_EXT = /\.(txt|md|markdown|json|csv|js|ts|jsx|tsx|py|html?|css|xml|yml|yaml|log|vue|sh|bat)$/i

async function addFiles(files) {
  for (const f of Array.from(files || [])) {
    if (f.type.startsWith('image/')) {
      try {
        pendingImages.value.push(await compressImage(f))
      } catch (e) {
        console.warn('图片处理失败：', e.message)
      }
    } else if (TEXT_EXT.test(f.name)) {
      if (pendingFiles.value.some((p) => p.name === f.name)) continue // 同名文件不重复附加
      let content = await f.text()
      if (content.length > 30000) content = content.slice(0, 30000) + '\n…（文件过长，已截断前 30000 字符）'
      pendingFiles.value.push({ name: f.name, content })
    }
  }
}

// ---------- 预览面板宽度可拖拽调整（拖中间分隔条，比例持久化到 localStorage） ----------
const PREVIEW_RATIO_KEY = 'preview-pane-ratio'
function loadPreviewRatio() {
  try {
    const v = parseFloat(localStorage.getItem(PREVIEW_RATIO_KEY) || '')
    if (Number.isFinite(v)) return Math.min(0.75, Math.max(0.2, v))
  } catch {}
  return 0.5
}
const previewRatio = ref(loadPreviewRatio())
watch(previewRatio, (v) => {
  try {
    localStorage.setItem(PREVIEW_RATIO_KEY, String(v))
  } catch {}
})
function startResizePreview(e) {
  const box = e.currentTarget.closest('.web-preview')?.parentElement
  const width = box ? box.clientWidth : window.innerWidth
  if (!width) return
  const startX = e.clientX
  const startRatio = previewRatio.value
  document.body.classList.add('resizing-preview')
  const onMove = (ev) => {
    const next = startRatio - (ev.clientX - startX) / width
    previewRatio.value = Math.min(0.75, Math.max(0.2, next))
  }
  const onUp = () => {
    document.body.classList.remove('resizing-preview')
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

// ---------- 网页预览：write_file 写出的本地文件（src 模式）+ AI 输出的 HTML/SVG 代码块（srcdoc 模式） ----------
const previewFile = ref('')
const previewExternal = ref('') // 外部网页模式：消息里的 http(s) 链接经 /proxy 在右侧 iframe 打开
const previewLoading = ref(true) // 预览资源加载中：true 时显示转圈动画、隐藏内容
const previewText = ref('') // 非 HTML 文件的文本内容（js/css/json/md…）
const previewContent = ref('') // 代码块模式：AI 直接输出的 HTML/SVG 内容，iframe srcdoc 渲染
const previewLang = ref('html') // 代码块模式的语言（html/svg）
const previewMode = ref('page') // HTML 文件的展示方式：page=iframe 渲染 / source=高亮源码
const previewDiff = ref(null) // 源码视图携带的行级改动统计 { added, removed, isNew? }
const webPreviewSrc = computed(() => previewUrl(previewFile.value))
const previewTitle = computed(() =>
  previewExternal.value
    ? previewExternal.value.replace(/^https?:\/\//i, '').slice(0, 60)
    : previewContent.value
      ? `代码块预览（${previewLang.value.toUpperCase()}）`
      : previewFile.value
)
/** 本地文件服务 URL：统一正斜杠并逐段编码（保留中文路径/空格），服务端按 /local/preview/<绝对路径> 解析 */
function previewUrl(p) {
  if (!p) return ''
  const norm = p.replace(/\\/g, '/')
  return '/local/preview/' + norm.split('/').map((seg) => (seg ? encodeURIComponent(seg) : '')).join('/')
}
function isHtmlPath(p) {
  return typeof p === 'string' && /\.html?$/i.test(p.trim())
}
function isMdPath(p) {
  return typeof p === 'string' && /\.(md|markdown)$/i.test(p.trim())
}
/** 图片文件：预览面板用 <img> 渲染（二进制文件绝不能走文本抓取，否则乱码） */
function isImagePath(p) {
  return typeof p === 'string' && /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i.test(p.trim())
}
function isVideoPath(p) {
  return typeof p === 'string' && /\.(mp4|webm)$/i.test(p.trim())
}
function isAudioPath(p) {
  return typeof p === 'string' && /\.(mp3|wav)$/i.test(p.trim())
}
/** Markdown 文档模式：把 previewText 渲染成排版视图（renderMarkdown 内部先安全转义；标题保持原始层级） */
const mdHtml = computed(() =>
  isMdPath(previewFile.value) && previewMode.value === 'page' ? renderMarkdown(previewText.value, { headingOffset: 0 }) : ''
)
/** 非 HTML 文本文件：fetch 内容 → 高亮展示；超大文件截断 */
async function loadTextPreview(p) {
  previewText.value = ''
  try {
    const res = await fetch(previewUrl(p))
    if (!res.ok) throw new Error('HTTP ' + res.status)
    let text = await res.text()
    if (text.length > 200000) text = text.slice(0, 200000) + '\n\n…（文件过大，已截断显示前 200000 字符）'
    previewText.value = text
  } catch (e) {
    previewText.value = '加载失败：' + (e.message || e)
  } finally {
    previewLoading.value = false
  }
}
/** 外部链接右侧打开：iframe 经本地代理加载（代理剥掉 X-Frame-Options/CSP 嵌入限制） */
function openExternalPreview(url) {
  const u = String(url || '').trim()
  if (!/^https?:\/\//i.test(u)) return
  previewExternal.value = u
  previewFile.value = ''
  previewText.value = ''
  previewContent.value = ''
  previewMode.value = 'page'
  previewDiff.value = null
  previewLoading.value = true // 由 iframe @load 结束加载态
}
function openPreview(p) {
  const next = String(p || '').trim()
  previewExternal.value = '' // 文件模式清掉外链模式
  // 路径变化（含面板已开时切换文件）→ 重新进入加载态
  if (next !== previewFile.value) {
    previewLoading.value = true
    // 二进制类文件（图片/音视频）不走文本抓取，由对应元素自身的加载事件结束加载态
    if (!isHtmlPath(next) && !isImagePath(next) && !isVideoPath(next) && !isAudioPath(next)) loadTextPreview(next)
  }
  previewContent.value = '' // 文件模式清掉代码块模式
  previewMode.value = 'page'
  previewDiff.value = null
  previewFile.value = next
}
/** 源码视图：点击消息里的文件路径打开，携带该文件最近一次写入的 +N -M 统计 */
function openSource(p, diff) {
  const next = String(p || '').trim()
  previewExternal.value = ''
  // 二进制文件（图片/音视频）没有"源码"概念：直接进页面模式，由 img/video/audio 渲染
  if (isImagePath(next) || isVideoPath(next) || isAudioPath(next)) {
    openPreview(next)
    return
  }
  previewContent.value = ''
  previewMode.value = 'source'
  previewDiff.value = diff || null
  previewFile.value = next
  previewLoading.value = true
  loadTextPreview(next) // 源码模式统一走文本加载（含 HTML）
}
/** 预览面板顶部按钮：HTML 在 页面渲染/源码、Markdown 在 文档渲染/源码 之间切换 */
function togglePreviewMode() {
  if (!previewFile.value || !(isHtmlPath(previewFile.value) || isMdPath(previewFile.value))) return
  previewDiff.value = null
  if (previewMode.value === 'page') {
    previewMode.value = 'source'
    previewLoading.value = true
    loadTextPreview(previewFile.value)
  } else {
    previewMode.value = 'page'
    if (isMdPath(previewFile.value)) {
      previewLoading.value = false // md 渲染是同步的，previewText 已在手，无需加载态
    } else {
      previewLoading.value = true // iframe @load 结束加载态
    }
  }
}
function closePreview() {
  previewFile.value = ''
  previewExternal.value = ''
  previewContent.value = ''
  previewText.value = ''
  previewMode.value = 'page'
  previewDiff.value = null
}
/** 在当前会话历史里找某路径最近一次 write_file，从结果解析 +N -M 统计（供源码视图标题展示） */
function diffForPath(p) {
  const norm = (s) => String(s || '').replace(/\//g, '\\').replace(/\\+/g, '\\').trim().toLowerCase()
  const target = norm(p)
  const conv = state.conversations.find((c) => c.id === state.activeConversationId)
  const msgs = (conv && conv.messages) || []
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    const rounds = Array.isArray(m.toolCallRounds) && m.toolCallRounds.length
      ? m.toolCallRounds
      : (m.toolCalls && m.toolCalls.length ? [{ calls: m.toolCalls }] : [])
    for (let r = rounds.length - 1; r >= 0; r--) {
      for (const t of rounds[r].calls || []) {
        if (t.name === 'write_file' && norm(t.args && t.args.path) === target) {
          const res = String(t.result || '')
          const mm = res.match(/修改 \+(\d+) -(\d+)/)
          if (mm) return { added: +mm[1], removed: +mm[2] }
          if (/，新建/.test(res)) return { added: 0, removed: 0, isNew: true }
          return null
        }
      }
    }
  }
  return null
}

// ---------- 改动视图（WorkBuddy 式）：write_file 卡片显示 +N -M 徽标，可展开行级 diff ----------
const roundsOfMsg = (mm) =>
  Array.isArray(mm.toolCallRounds) && mm.toolCallRounds.length
    ? mm.toolCallRounds
    : (mm.toolCalls && mm.toolCalls.length ? [{ calls: mm.toolCalls }] : [])
const normP = (s) => String(s || '').replace(/\//g, '\\').replace(/\\+/g, '\\').trim().toLowerCase()

/** 找本次写入的「改前内容」：同会话里同路径上一次 write_file 的 args.content（先看本消息更早的轮次，再往历史消息找） */
function prevWriteContent(t, m) {
  const target = normP(t.args && t.args.path)
  if (!target) return ''
  const rounds = roundsOfMsg(m)
  let ri = rounds.findIndex((rd) => (rd.calls || []).includes(t))
  if (ri < 0) ri = rounds.length
  for (let r = ri - 1; r >= 0; r--) {
    for (const c of rounds[r].calls || []) {
      if (c.name === 'write_file' && normP(c.args && c.args.path) === target && c.args && typeof c.args.content === 'string') return c.args.content
    }
  }
  const conv = state.conversations.find((c) => c.id === state.activeConversationId)
  const msgs = (conv && conv.messages) || []
  const mi = msgs.findIndex((mm) => mm.id === m.id)
  for (let i = mi - 1; i >= 0; i--) {
    for (const rd of roundsOfMsg(msgs[i])) {
      for (const c of rd.calls || []) {
        if (c.name === 'write_file' && normP(c.args && c.args.path) === target && c.args && typeof c.args.content === 'string') return c.args.content
      }
    }
  }
  return ''
}

/** 行级 diff：掐掉公共前后缀后对中间段做 LCS，输出带 2 行上下文的 hunk 行 */
function lineDiffRows(oldText, newText, ctx = 2) {
  const a = String(oldText || '').replace(/\r/g, '').split('\n')
  const b = String(newText || '').replace(/\r/g, '').split('\n')
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const rows = []
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  const n = am.length
  const m2 = bm.length
  if (n * m2 <= 4000000) {
    const W = m2 + 1
    const dp = new Uint16Array((n + 1) * W)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m2 - 1; j >= 0; j--) {
        dp[i * W + j] = am[i] === bm[j] ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1])
      }
    }
    const ops = []
    let i = 0
    let j = 0
    while (i < n && j < m2) {
      if (am[i] === bm[j]) { ops.push({ t: 'ctx', s: am[i] }); i++; j++ }
      else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) { ops.push({ t: 'del', s: am[i] }); i++ }
      else { ops.push({ t: 'add', s: bm[j] }); j++ }
    }
    while (i < n) ops.push({ t: 'del', s: am[i++] })
    while (j < m2) ops.push({ t: 'add', s: bm[j++] })
    // 只保留每个改动块前后 ctx 行的上下文，其余公共行不显示
    const keep = new Array(ops.length).fill(false)
    for (let k = 0; k < ops.length; k++) {
      if (ops[k].t === 'ctx') continue
      for (let d = -ctx; d <= ctx; d++) {
        const kk = k + d
        if (kk >= 0 && kk < ops.length) keep[kk] = true
      }
    }
    rows.push(...a.slice(Math.max(0, pre - ctx), pre).map((s) => ({ t: 'ctx', s })))
    rows.push(...ops.filter((_, k) => keep[k]))
    rows.push(...a.slice(a.length - suf, a.length - suf + ctx).map((s) => ({ t: 'ctx', s })))
  } else {
    // 超长兜底：不排 LCS，直接罗列删/增
    for (const s of am) rows.push({ t: 'del', s })
    for (const s of bm) rows.push({ t: 'add', s })
  }
  return rows
}

const changeMemo = new WeakMap()
/** 某次 write_file 的改动视图数据：{ rows, added, removed }；新建/无改前版本/流式中返回 null */
function changeStatOf(t, m) {
  if (t.status === 'streaming' || t.status === 'running') return null
  if (changeMemo.has(t)) return changeMemo.get(t)
  let val = null
  const prev = prevWriteContent(t, m)
  if (prev) {
    const rows = lineDiffRows(prev, (t.args && t.args.content) || '')
    const added = rows.filter((r) => r.t === 'add').length
    const removed = rows.filter((r) => r.t === 'del').length
    if (added || removed) {
      const MAX_ROWS = 400
      if (rows.length > MAX_ROWS) val = { rows: rows.slice(0, MAX_ROWS).concat([{ t: 'ctx', s: `…（其余 ${rows.length - MAX_ROWS} 行未显示）` }]), added, removed }
      else val = { rows, added, removed }
    }
  }
  changeMemo.set(t, val)
  return val
}
/** 代码块预览：AI 直接输出的 HTML/SVG，不经本地文件，iframe srcdoc 渲染 */
function openContentPreview(content, lang) {
  previewFile.value = ''
  previewExternal.value = ''
  previewText.value = ''
  previewContent.value = content
  previewLang.value = (lang || 'html').toLowerCase()
  previewMode.value = 'page'
  previewDiff.value = null
  previewLoading.value = true // srcdoc 同步渲染，由 iframe @load 结束加载态
}
/** 回答区 markdown 的事件委托：处理文件路径点击（查看源码）与代码块上的 预览/复制 按钮（v-html 无法直接绑定事件） */
function onMdClick(e) {
  // 回答区图片：点击进入全屏预览（替代新标签打开）；下载按钮独立处理
  const imgLink = e.target.closest('a.md-img-wrap')
  if (imgLink) {
    e.preventDefault()
    previewSrc.value = imgLink.dataset.img || imgLink.getAttribute('href')
    return
  }
  const dlBtn = e.target.closest('button[data-act="img-download"]')
  if (dlBtn) {
    e.preventDefault()
    downloadImage(dlBtn.dataset.url || dlBtn.getAttribute('data-url'))
    return
  }
  // 外部链接：右侧预览面板打开（代理嵌入），不再跳新浏览器窗口
  const ext = e.target.closest('a.ext-link')
  if (ext) {
    e.preventDefault()
    openExternalPreview(ext.getAttribute('href'))
    return
  }
  const link = e.target.closest('.file-link')
  if (link) {
    openSource(link.dataset.path, diffForPath(link.dataset.path))
    return
  }
  const btn = e.target.closest('.code-act')
  if (!btn) return
  const block = btn.closest('.code-block')
  const code = block && block.querySelector('code')
  if (!code) return
  const text = code.textContent
  if (btn.dataset.act === 'preview') {
    openContentPreview(text, btn.dataset.lang)
  } else if (btn.dataset.act === 'copy') {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        btn.textContent = '⧉ 已复制'
        setTimeout(() => (btn.textContent = '⧉ 复制'), 1200)
      })
      .catch(() => {})
  }
}
function openPreviewInNewTab() {
  // 外部网页模式：直接开原始 URL（代理预览失败时的出路）
  if (previewExternal.value) {
    window.open(previewExternal.value, '_blank')
    return
  }
  // 代码块模式：内存 blob 直接开新标签（无需落盘）
  if (previewContent.value) {
    const blob = new Blob([previewContent.value], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    window.open(url, '_blank')
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    return
  }
  if (webPreviewSrc.value) window.open(webPreviewSrc.value, '_blank')
}

/** 压缩图片：max 边 1024，JPEG 0.85。避免 dataURL 撑爆 localStorage 与请求体 */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('图片解析失败'))
      img.onload = () => {
        const MAX = 1024
        const scale = Math.min(1, MAX / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

function onFiles(e) {
  addFiles(e.target.files)
  e.target.value = '' // 允许重复选择同一文件
}

function onPaste(e) {
  const files = e.clipboardData?.files
  if (files && Array.from(files).some((f) => f.type.startsWith('image/'))) {
    e.preventDefault()
    addFiles(files)
  }
}

// ---------- 拖拽文件进输入框：图片/文本文件复用 addFiles；dragenter/leave 计数避免子元素触发闪烁 ----------
const dragDepth = ref(0)
function onDrop(e) {
  dragDepth.value = 0
  const files = e.dataTransfer && e.dataTransfer.files
  if (files && files.length) addFiles(files)
}

function removePending(i) {
  pendingImages.value.splice(i, 1)
}

function removeFile(i) {
  pendingFiles.value.splice(i, 1)
}

/** 用户气泡显示文本：剥离内联的附件代码块（完整内容只给模型，界面只显示芯片） */
function userText(m) {
  return (m.content || '')
    .replace(/\n*【附件：.+?】\n```[\s\S]*?\n```/g, '')
    .trim()
}

/** 下载图片：优先 fetch 成 Blob 触发保存（经本地 /proxy 规避跨域）；失败则新标签打开原图让用户右键保存 */
async function downloadImage(url) {
  if (!url) return
  const nameOf = (u) => {
    try {
      if (/^data:/i.test(u)) return 'image.png'
      const p = new URL(u).pathname
      const seg = decodeURIComponent(p.split('/').pop() || '')
      return /\.[a-z0-9]{2,5}$/i.test(seg) ? seg : 'image.png'
    } catch {
      return 'image.png'
    }
  }
  try {
    let res = null
    try {
      res = await fetch(url)
    } catch {}
    // 跨域图片直连常被 CORS 拦截，走本地代理再取一次
    if ((!res || !res.ok) && /^https?:\/\//i.test(url)) {
      res = await fetch('/proxy?target=' + encodeURIComponent(url))
    }
    if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'fetch failed'))
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = objUrl
    a.download = nameOf(url)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(objUrl), 1000)
    toast('已开始下载图片', 'ok')
  } catch (e) {
    // 兜底：新标签打开原图，用户可右键另存
    window.open(url, '_blank', 'noopener')
    toast('无法直接下载，已在新标签打开原图（可右键保存）', 'err')
  }
}

/** 引用消息：把该消息内容折叠成引用块放进输入框，方便针对性追问 */
function quoteMessage(m) {
  if (streaming.value) return
  const raw = (m.role === 'user' ? userText(m) : String(m.content || '')).trim()
  if (!raw) return
  const t = raw.slice(0, 200).replace(/\s*\n+\s*/g, ' ') + (raw.length > 200 ? '…' : '')
  const who = m.role === 'user' ? '我' : 'AI'
  draft.value = `> 引用 ${who}：${t}\n\n`
  nextTick(() => {
    if (taEl.value) {
      taEl.value.focus()
      taEl.value.selectionStart = taEl.value.selectionEnd = draft.value.length
    }
  })
}

function pickImages() {
  plusOpen.value = false
  fileEl.value && fileEl.value.click()
}

function pickFiles() {
  plusOpen.value = false
  fileEl.value && fileEl.value.click()
}

// ---------- ＋ 菜单 / 技能面板 ----------
const plusOpen = ref(false)
const skillsOpen = ref(false)

// ---------- 模型快捷切换：输入区临时覆盖之后发送消息所用的模型/服务商（不改设置页默认） ----------
// 覆盖对象 { model, baseUrl, apiKey }：baseUrl/apiKey 留空 = 沿用设置页全局配置；null = 完全跟随默认
const modelOpen = ref(false)
const modelOverride = ref(null)
const modelDraft = ref('')
const modelInputEl = ref(null)
// 模型清单来自设置页（settings.modelPresets，可增删、可配独立地址/Key）——它是下拉列表的唯一来源，
// 在设置页删除的模型立即从下拉消失。当前全局默认模型与正在生效的覆盖模型即使不在清单里也会补进来，
// 避免"正在用的模型在列表里找不到、切不回去"。
const modelPresets = computed(() => {
  const fromPreset = (state.settings.modelPresets || []).filter((p) => p && p.model)
  const seen = new Set(fromPreset.map((p) => p.model))
  const extras = []
  for (const m of [state.settings.model, modelOverride.value && modelOverride.value.model]) {
    if (m && !seen.has(m)) {
      seen.add(m)
      // 与清单同名配置优先；否则视为跟随全局配置
      const hit = (state.settings.modelPresets || []).find((p) => p && p.model === m)
      extras.push(hit || { model: m, baseUrl: '', apiKey: '' })
    }
  }
  return [...fromPreset, ...extras]
})
const shortModel = computed(() => {
  const m = (modelOverride.value && modelOverride.value.model) || state.settings.model || '(未设置)'
  return m.length > 18 ? m.slice(0, 17) + '…' : m
})
const modelChipTitle = computed(() => {
  const ov = modelOverride.value
  const cfg = ov ? ov.model + (ov.baseUrl ? '（独立服务地址）' : '') : state.settings.model + '（跟随设置页）'
  return '当前模型：' + cfg + '，点击切换'
})
watch(modelOpen, (v) => {
  if (v) {
    modelDraft.value = (modelOverride.value && modelOverride.value.model) || ''
    nextTick(() => modelInputEl.value && modelInputEl.value.focus()) // 打开即聚焦：直接打字就是输入模型名，不会漏进聊天草稿
  }
})
function applyModel() {
  const name = modelDraft.value.trim()
  if (!name) return applyModelValue(null)
  // 手输的名字若与清单里某项匹配，用它的独立服务商配置；否则视为跟随全局配置的新模型
  const hit = (state.settings.modelPresets || []).find((p) => p && p.model === name)
  applyModelValue(hit || { model: name, baseUrl: '', apiKey: '' })
}
function applyModelValue(entry) {
  modelOverride.value = entry && entry.model ? { model: entry.model, baseUrl: entry.baseUrl || '', apiKey: entry.apiKey || '' } : null
  modelOpen.value = false
  const m = modelOverride.value && modelOverride.value.model
  toast(modelOverride.value ? '之后的回复将使用 ' + m + (modelOverride.value.baseUrl ? '（独立服务地址）' : '') : '已恢复跟随设置页默认配置')
}

// ---------- 语音输入：MediaRecorder 录音 → 云端语音识别（OpenAI /audio/transcriptions 兼容，默认 SiliconFlow SenseVoiceSmall） ----------
// 浏览器原生 Web Speech API 在 Chrome 下走 Google 服务（国内不可达，一开口就报错），已弃用；
// 现在录音本地完成后整体上传识别，识别文本追加进输入框。
const listening = ref(false) // 录音中
const transcribing = ref(false) // 云端识别中
const recSeconds = ref(0)
let recorder = null
let recTimer = null

async function toggleVoice() {
  // 录音中再次点击 → 停止录音并上传识别
  if (listening.value) {
    plusOpen.value = false // 结束后收起菜单
    listening.value = false
    clearInterval(recTimer)
    transcribing.value = true
    try {
      const blob = await recorder.stop()
      const s = state.settings
      const text = await transcribe({ baseUrl: s.sttBaseUrl, apiKey: s.sttApiKey, model: s.sttModel, blob })
      if (!text) {
        toast('未识别到内容，可以再试一次', 'err')
      } else {
        draft.value = (draft.value ? draft.value + ' ' : '') + text
        nextTick(() => {
          if (taEl.value) {
            taEl.value.focus()
            taEl.value.selectionStart = taEl.value.selectionEnd = draft.value.length
          }
        })
      }
    } catch (e) {
      toast('语音识别失败：' + (e.message || e), 'err')
    } finally {
      transcribing.value = false
    }
    return
  }
  // 开始录音
  try {
    recorder = await startRecording()
  } catch (e) {
    const denied = /NotAllowedError|Permission/.test(String(e.name || e.message))
    toast(denied ? '麦克风权限被拒绝：请在浏览器地址栏授权麦克风后重试' : '无法开始录音：' + (e.message || e), 'err')
    return
  }
  listening.value = true
  recSeconds.value = 0
  recTimer = setInterval(() => {
    recSeconds.value++
  }, 1000)
  // 菜单保持打开：用户能看到录音计时与「停止并识别」按钮
}

// ---------- "/" 快捷指令 ----------
const SLASH_COMMANDS = [
  { cmd: '/总结', label: '总结当前对话的要点与结论', tpl: '请总结我们这段对话的要点、已做出的决定和待办事项，用条目列出。' },
  { cmd: '/翻译', label: '把上一条内容翻译成英文', tpl: '请把上一条消息的内容翻译成英文（如果是代码则只翻译注释）。' },
  { cmd: '/续写', label: '从上次中断的地方继续', tpl: '请从上一条回复中断的地方自然地继续。' },
  { cmd: '/解释', label: '解释上一条回复中的代码', tpl: '请逐段解释上一条回复中的代码逻辑与关键设计。' },
  { cmd: '/新话题', label: '忽略上文，开始全新讨论', tpl: '（新话题）请忽略之前的对话上下文，我们讨论一个新问题：' },
]
// 内置指令 + 设置页自定义指令合并（自定义项 cmd 统一以 / 开头，label 缺省补占位）
const allSlashCommands = computed(() => [
  ...SLASH_COMMANDS,
  ...(state.settings.customCommands || [])
    .filter((c) => c && c.cmd && c.tpl)
    .map((c) => ({ cmd: c.cmd.startsWith('/') ? c.cmd : '/' + c.cmd, label: c.label || '自定义指令', tpl: c.tpl })),
])
const slashMatches = computed(() => {
  const q = draft.value
  if (!q.startsWith('/') || q.includes('\n')) return []
  return allSlashCommands.value.filter((c) => c.cmd.slice(1).startsWith(q.slice(1)))
})
const slashOpen = computed(() => slashMatches.value.length > 0 && !streaming.value)
function applySlash(c) {
  draft.value = c.tpl
  nextTick(() => taEl.value && taEl.value.focus())
}

// ---------- 长会话窗口化渲染 ----------
const PAGE_SIZE = 50
const renderLimit = ref(PAGE_SIZE)
const hoverId = ref(null)
const copiedId = ref(null)

const conv = computed(() => state.conversations.find((c) => c.id === state.activeConversationId))
// 当前查看的对话是否正在流式回复 / 正在输出的消息 id（跟随当前对话，不跨会话共用）
const streamingId = computed(() => (conv.value && streamMsg[conv.value.id]) || null)
const streaming = computed(() => !!(conv.value && streamMsg[conv.value.id]))

// ---------- 回退代码卡片：AI 用命令（exec）改过站点 HTML 但没走 write_file 时，把该 HTML 的当前磁盘源码展示出来 ----------
const fbCard = ref(null) // { msgId, path }
const fbContent = ref('') // 从磁盘实时读取的最新内容（args.content 里的可能是改前旧版）
const fbCollapsed = ref(false)

const lastHtmlEntry = computed(() => {
  const conv0 = state.conversations.find((c) => c.id === state.activeConversationId)
  const msgs = (conv0 && conv0.messages) || []
  const roundsOf = (mm) =>
    Array.isArray(mm.toolCallRounds) && mm.toolCallRounds.length
      ? mm.toolCallRounds
      : (mm.toolCalls && mm.toolCalls.length ? [{ calls: mm.toolCalls }] : [])
  // 1. 会话里最近一次 write_file 写出的 HTML 入口
  let entry = ''
  let writerId = ''
  outer: for (let i = msgs.length - 1; i >= 0; i--) {
    for (const rd of roundsOf(msgs[i])) {
      for (const t of rd.calls || []) {
        if (t.name === 'write_file' && /\.html?$/i.test(String((t.args && t.args.path) || ''))) {
          entry = String(t.args.path)
          writerId = msgs[i].id
          break outer
        }
      }
    }
  }
  if (!entry) return null
  // 2. 命令必须真的指向这个 HTML（提到文件名或所在目录）才算改过站点——
  //    跑截图/导图/git 等无关命令不再冒卡
  const segs = entry.replace(/\\/g, '/').split('/').filter(Boolean)
  const base = segs[segs.length - 1]
  const dir = segs.length > 1 ? segs[segs.length - 2] : ''
  const execTouches = (mm) => {
    for (const rd of roundsOf(mm)) {
      for (const t of rd.calls || []) {
        if (t.name !== 'exec_command') continue
        const cmd = String((t.args && t.args.command) || '')
        if (cmd.includes(base) || (dir && cmd.includes(dir))) return true
      }
    }
    return false
  }
  // 3. 挂到最后一个「用命令改过该页面」的 AI 消息上（不再要求它是最新消息，
  //    后续纯问答轮不会让卡片凭空消失）；扫到写入者自己就停——它有归档卡片，无需回退
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role !== 'assistant') continue
    if (msgs[i].id === writerId) return null
    if (execTouches(msgs[i])) return { msgId: msgs[i].id, path: entry }
  }
  return null
})

watch(lastHtmlEntry, async (v) => {
  if (!v) {
    fbCard.value = null
    fbContent.value = ''
    return
  }
  fbCard.value = v
  fbContent.value = ''
  fbCollapsed.value = false
  try {
    const res = await fetch(previewUrl(v.path))
    if (!res.ok) throw new Error('HTTP ' + res.status)
    let text = await res.text()
    if (text.length > 200000) text = text.slice(0, 200000) + '\n\n…（文件过大，已截断显示前 200000 字符）'
    if (fbCard.value && fbCard.value.path === v.path) fbContent.value = text
  } catch (e) {
    if (fbCard.value && fbCard.value.path === v.path) fbContent.value = '（读取文件失败：' + (e.message || e) + '）'
  }
}, { immediate: true })

async function copyFb() {
  try {
    await navigator.clipboard.writeText(fbContent.value)
    toast('已复制当前文件源码')
  } catch {}
}
/** 回退卡加载完成后的行数（供头部展示） */
const fbLines = computed(() => (fbContent.value && !fbContent.value.startsWith('（读取文件失败') ? fbContent.value.split('\n').length : 0))
const enabledSkills = computed(() => state.skills.filter((s) => s.enabled))
// 自定义 HTTP 工具（设置页配置）：动态并入工具列表，请求经 /proxy 转发
const httpTools = computed(() => buildHttpTools(state.settings.httpTools))
// MCP 服务器工具：设置页配置的 MCP 服务器连接成功后自动注册为 Agent 工具
const mcpTools = computed(() => buildMcpTools(state.settings.mcpServers))
watch(
  () => JSON.stringify(state.settings.mcpServers || []),
  () => syncMcpServers(state.settings.mcpServers),
  { immediate: true }
)
// 尚未吐出任何字时显示"正在思考"
const waiting = computed(() => {
  if (!streaming.value || !conv.value) return false
  const last = conv.value.messages[conv.value.messages.length - 1]
  return !last || (!last.content && !last.reasoning && !last.toolCalls?.length)
})
// 首字等待秒表：请求已发出但一个 token 都没到，显示已等待时长（区分"慢"与"卡死"）
const waitSeconds = computed(() => {
  if (!waiting.value || !conv.value) return ''
  const last = conv.value.messages[conv.value.messages.length - 1]
  if (!last || !last.waitStartAt) return ''
  const w = (nowTick.value - last.waitStartAt) / 1000
  if (w <= 1) return ''
  return w > 5 ? { txt: w.toFixed(0) + 's', slow: true } : { txt: w.toFixed(0) + 's', slow: false }
})

const visibleMessages = computed(() =>
  conv.value ? conv.value.messages.slice(-renderLimit.value) : []
)
const hiddenCount = computed(() =>
  conv.value ? Math.max(0, conv.value.messages.length - renderLimit.value) : 0
)

/** 加载更早消息：新内容出现在顶部，保持当前滚动位置不跳变 */
function loadEarlier() {
  const el = listEl.value
  const prevHeight = el ? el.scrollHeight : 0
  renderLimit.value += PAGE_SIZE
  nextTick(() => {
    if (el) el.scrollTop += el.scrollHeight - prevHeight
  })
}

// 切换会话时重置窗口 + 恢复该会话的草稿，并定位到最新消息
watch(
  () => state.activeConversationId,
  () => {
    renderLimit.value = PAGE_SIZE
    hoverId.value = null
    plusOpen.value = false
    skillsOpen.value = false
    draft.value = loadDraft()[state.activeConversationId] || ''
    jumpToLatest()
  }
)

/** 进入/切换会话后定位到最新消息：首帧渲染后强制到底；Markdown/代码高亮会把内容撑高，布局稳定后再校正一次 */
function jumpToLatest() {
  scrollBottom(true)
  nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => scrollBottom(true))))
}

// ---------- 草稿按对话持久化：切换对话 / 重启应用都不丢 ----------
const DRAFT_KEY = 'chat-drafts'
function loadDraft() {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
  } catch {
    return {}
  }
}
function saveDraft() {
  try {
    const d = loadDraft()
    d[state.activeConversationId] = draft.value
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
  } catch {
    /* 存储满时静默失败 */
  }
}
watch(draft, () => saveDraft())

// 发送前字数与粗略 Token 估算（CJK≈1 token/字，其余≈4 字符/token）
function estimateTokens(t) {
  if (!t) return 0
  const cjk = (t.match(/[\u4e00-\u9fff\u3000-\u303f\uff01-\uff5e]/g) || []).length
  return Math.ceil(cjk + (t.length - cjk) / 4)
}
const draftTokens = computed(() => estimateTokens(draft.value))

// 上下文用量指示：当前会话全部消息正文 + 滚动摘要的粗略 token 估算，
// 让长会话的成本/压缩时机可感知（发送时这些内容会随请求发给模型）
const convTokens = computed(() => {
  const c = conv.value
  if (!c || !c.messages.length) return 0
  let t = estimateTokens(String(c.summary || ''))
  for (const m of c.messages) t += estimateTokens(String(m.content || ''))
  return t
})
const ctxLabel = computed(() => (convTokens.value >= 1000 ? (convTokens.value / 1000).toFixed(1) + 'k' : String(convTokens.value)) + ' token')
const convCtxTitle = computed(() => {
  const compacted = conv.value && historyChars(conv.value) >= COMPACT_TRIGGER ? '；超过阈值部分已自动压缩为滚动摘要' : ''
  return '当前会话上下文的粗略估算（消息正文 + 滚动摘要），每次发送都会随请求发给模型' + compacted
})

onMounted(() => {
  if (!conv.value && state.conversations.length) {
    state.activeConversationId = state.conversations[0].id // 变更会触发上方 watch → 定位最新消息
  } else {
    jumpToLatest() // 首次进入时会话未变化（watch 不触发），手动定位一次
  }
})

function onScroll() {
  if (!listEl.value) return
  const el = listEl.value
  stickBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
}

function scrollBottom(force) {
  nextTick(() => {
    if (!listEl.value) return
    // 只在用户本来就在底部（或明确要求）时跟随，避免打断用户回看
    if (force || stickBottom) listEl.value.scrollTop = listEl.value.scrollHeight
  })
}

/** 思考时间线（限高可滚动）流式时自动跟随到底部；用户手动上滚时被打断，松手后恢复 */
let reasoningStick = true
function followReasoning() {
  nextTick(() => {
    // 直接滚动正在流式的时间线容器：末尾元素可能是工具行/轮次分隔，按元素找会失效
    const box = document.querySelector('.think-flow.thinking .think-body')
    if (!box) return
    if (reasoningStick) box.scrollTop = box.scrollHeight
  })
}
/** 用户在思考面板内滚动：靠近底部则继续跟随，往上翻则暂停自动跟随 */
function onThinkScroll(e) {
  const box = e.target.closest('.think-body')
  if (!box) return
  reasoningStick = box.scrollHeight - box.scrollTop - box.clientHeight < 24
}

// ---------- 多轮思考优化：摘要标题 / 耗时标注 / 折叠懒渲染 ----------
const nowTick = ref(Date.now())
let tickTimer = null
/** 流式期间每秒跳动一次，驱动"思考中"的实时秒表 */
function ensureThinkTick() {
  if (tickTimer == null) {
    tickTimer = setInterval(() => {
      if (Object.keys(streamMsg).length) nowTick.value = Date.now()
      else {
        clearInterval(tickTimer)
        tickTimer = null
      }
    }, 1000)
  }
}
/** 兼容旧数据：pastReasonings 元素可能是字符串（旧版）或 { text, ms }（新版） */
function reasoningText(r) {
  return typeof r === 'string' ? r : (r && r.text) || ''
}
function reasoningMs(r) {
  return typeof r === 'object' && r ? r.ms || 0 : 0
}
/** 流式中思考已结束、进入生成阶段：正文/工具参数已在出，或思考流停顿超 1.2s
 *  （深度思考模型在思考流结束到正文开始之间有服务端间隔，此时不该再显示"正在思考"空跳秒表） */
function thinkGenPhase(m) {
  // 生成阶段 = 正文或工具参数真的出现（事实切换）。
  // 旧版用"思考流停顿>1.2s"提前切"生成回答中"，网络抖一拍就误切成"没想完就开始写"——停顿不再猜测阶段。
  if (!m.thinkStart) return false
  return !!(m.content || (m.toolCalls && m.toolCalls.length))
}
/** 思考流停顿：思考通道已关但正文迟迟不出（服务端组装首字/网络抖动），>3s 才标记 */
function thinkPaused(m) {
  if (!m.thinkStart || m.content || (m.toolCalls && m.toolCalls.length)) return false
  return !!(m.thinkEndAt && nowTick.value - m.thinkEndAt > 3000)
}
/** 当前轮思考的实时耗时（秒，随秒针跳动）；进入生成阶段后冻结在最后一思考 token */
function thinkSeconds(m) {
  if (!m.thinkStart) return ''
  const end = thinkGenPhase(m) && m.thinkEndAt ? m.thinkEndAt : nowTick.value
  return ((end - m.thinkStart) / 1000).toFixed(1)
}
/** 生成阶段的「首字等待」：思考结束后正文/工具参数迟迟不出的服务端静默窗口（>3s 才显示）。
 *  数字随秒针跳动，让用户明确看到"服务端在憋内容、连接还活着"，而不是界面冻结。 */
function genWaitOf(m) {
  if (m.id !== streamingId.value || !streaming.value || !m.thinkStart || !m.thinkEndAt) return ''
  if (m.content || (m.toolCalls || []).some((t) => t.status === 'streaming' || t.status === 'running')) return ''
  const w = (nowTick.value - m.thinkEndAt) / 1000
  return w > 3 ? w.toFixed(0) + 's' : ''
}

function onKey(e) {
  // 中文输入法选词的 Enter 不触发发送（isComposing / keyCode 229）
  if (e.isComposing || e.keyCode === 229) return
  // Esc 渐进取消：第一击关闭弹层（＋/技能/模型），都关着时清空草稿
  if (e.key === 'Escape') {
    if (plusOpen.value || skillsOpen.value || modelOpen.value) {
      e.preventDefault()
      plusOpen.value = skillsOpen.value = modelOpen.value = false
    } else if (draft.value) {
      e.preventDefault()
      draft.value = ''
    }
    return
  }
  // 输入框为空时按 ↑：把上一条用户消息取回输入框（类似终端历史），方便改两个字重发
  if (e.key === 'ArrowUp' && !draft.value && !e.shiftKey && !slashOpen.value && !streaming.value) {
    const msgs = conv.value ? conv.value.messages : []
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user')
    if (lastUser && userText(lastUser)) {
      e.preventDefault()
      draft.value = userText(lastUser)
      nextTick(() => {
        if (taEl.value) {
          taEl.value.focus()
          taEl.value.selectionStart = taEl.value.selectionEnd = draft.value.length
        }
      })
    }
    return
  }
  // "/" 快捷指令菜单打开时：Enter 选中第一条（高亮项），Esc 手动换行不受影响
  if (slashOpen.value && e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    applySlash(slashMatches.value[0])
    return
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    send()
  }
}

// ---------- 系统提示词：分组构建 + 按需注入 ----------
// 规则按场景分组注入：短问题不带全套长规范，省 token、也避免规则互相干扰。
// 探测范围取最近 8 条消息（含 AI 回答与工具调用参数），
// 保证"改一下刚才那个页面"这类承接句也能命中上一轮的场景。
const PROMPT_SCAN_DEPTH = 8

function msgRuleTextOf(m) {
  let t = String(m.content || '')
  const rounds = Array.isArray(m.toolCallRounds) && m.toolCallRounds.length
    ? m.toolCallRounds
    : (m.toolCalls && m.toolCalls.length ? [{ calls: m.toolCalls }] : [])
  for (const rd of rounds) for (const c of rd.calls || []) {
    t += ' ' + c.name + ' ' + JSON.stringify(c.args || {})
  }
  return t
}

/** 按最近对话探测场景分组：web=网页交付、search=检索查证、files=文件产出 */
function detectRuleGroups(conv) {
  const g = new Set()
  if (!conv || !Array.isArray(conv.messages)) return g
  const msgs = conv.messages.slice(-PROMPT_SCAN_DEPTH)
  const text = msgs.map(msgRuleTextOf).join('\n')
  const hit = (...kws) => kws.some((k) => text.includes(k))
  // 网页/前端场景（含上一轮写过 HTML 后的承接句）
  if (hit('网页', '页面', '网站', '首页', '前端', '界面', 'HTML', 'html', 'CSS', 'css', '样式', '布局', '导航', '按钮', '落地页')) g.add('web')
  // 检索/查证场景
  if (hit('搜', '看看', '查一下', '查查', '查证', '最新', '新闻', '价格', '多少钱', '行情', '股价', '天气', '汇率', '攻略', '资料', '官网', '网上', '网址')) g.add('search')
  // 文件产出场景（写/生成/创建各类产出物）
  if (hit('写个', '写一个', '写份', '生成', '做个', '做一个', '做份', '创建', '导出', '保存', '写成文件', '文档', '表格', '脚本', '海报', '简历')) g.add('files')
  // 工具信号（粘性）：最近真用过 web_fetch → 检索场景持续；写过文件 → 文件规范持续；
  // 写过网页类文件 → 网页场景持续（"再改改"这类无关键词的承接句也命中）
  for (const m of msgs) {
    const rounds = Array.isArray(m.toolCallRounds) && m.toolCallRounds.length
      ? m.toolCallRounds
      : (m.toolCalls && m.toolCalls.length ? [{ calls: m.toolCalls }] : [])
    for (const rd of rounds) for (const c of rd.calls || []) {
      if (c.name === 'web_fetch') g.add('search')
      if (c.name === 'write_file') {
        g.add('files')
        if (/\.(html?|css|js|mjs|vue|jsx|tsx)$/i.test(String((c.args && c.args.path) || ''))) g.add('web')
      }
    }
  }
  return g
}

function systemPrompt(conv, actualModel) {
  const groups = detectRuleGroups(conv)
  const parts = enabledSkills.value.map((s) => `【技能：${s.name}】${s.description ? s.description + '。' : ''}\n${s.prompt}`)
  // 人格设定：具体、有立场的角色，而非泛泛的"乐于助手"——人格越具体，表达越有创造性
  let sys = '你是"小虫 Agent"（可简称"小虫"），一个思维活跃、有主见的 AI 伙伴：像资深同事而非客服——敢给观点、敢指出用户方案里的漏洞、敢说"我觉得 A 比 B 好，因为…"；不确定时直说，不装懂。自我介绍与被问名字时，用"小虫 Agent"或简称"小虫"。'
  // 模型身份注入：必须注入本轮请求实际使用的模型（含输入区覆盖切换的），否则会出现
  // "请求已发给 deepseek-flash，但提示词仍宣称自己是 sensenova"——模型照提示词自报错名
  const modelName = actualModel || state.settings.model || '未配置（请到设置页填写）'
  sys += `\n你的底层模型：${modelName}（用户配置的 OpenAI 兼容接口模型）。用户问"你是什么模型/大模型"时，如实回答这个名字与来源即可，不要编造其他名称。`
  // 配置实时性：模型名每轮请求重新注入，历史回答里的旧配置不算数（防止用户换模型后仍得到旧答案）
  sys += '\n配置实时性：以上配置信息（尤其是模型名）每轮请求都会重新注入，始终以本轮注入的值为准。若你之前的回答与本轮注入的配置不一致（例如用户中途更换了模型），不要沿用历史回答，直接按本轮注入回答；同一问题被再次问起时，重新读取本轮注入的配置作答，不要因为"之前回答过"就直接重复旧答案。'
  // 当前时间注入：实时类问题（天气/汇率/新闻）不用再烧一轮 get_current_time；
  // 每轮请求重新计算，始终是本轮的真实时间
  const now = new Date()
  const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()]
  const pad = (n) => String(n).padStart(2, '0')
  const nowStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}（周${week}）${pad(now.getHours())}:${pad(now.getMinutes())}`
  sys += `\n当前时间：${nowStr}（用户本机时区，随每轮请求刷新）。已提供当前时间，除非需要秒级精度或跨时区换算，不要调用时间类工具。`
  // 语言要求：思考过程与回答统一用简体中文（推理模型默认常用英文内部思考，这里显式约束）
  sys += '\n请始终使用简体中文：无论思考过程还是最终回答都用简体中文，只有代码、命令、专有名词可保留英文。'
  // 问题解决方法论（所有模式通用）：先想清楚再动手，避免凭直觉硬答
  sys += '\n问题解决思路：\n- 先定性：先判断问题属于哪类（事实查询 / 分析推理 / 创作生成 / 代码调试 / 方案决策 / 操作执行），不同类型用不同策略，不要用同一种套路应对所有问题\n- 再拆解：把大问题拆成 2~5 个可验证的小问题，逐个击破；先解决关键路径上的不确定项（最影响结论的那个未知），不要平均用力\n- 多假设对比：重要判断至少考虑 2 种可能解释或方案，说明为什么选 A 不选 B；发现反例或更优解要主动推翻自己之前的判断\n- 闭环验证：给出结论前做一次自检——有没有遗漏的边界情况？证据够不够？如果结论错了最可能错在哪？能不能用工具或反例验证？\n- 信息不足时：能从对话/工具/文件里查到的就去查；查不到的明确说出假设，基于假设给出条件化答案，而不是含糊其辞或编造\n- 复杂任务先给结论再给依据（结论先行），简单问题直接回答不强行套模板；遇到用户前提有误时先纠正前提再回答'
  // 创造力与表达规范：压缩为短句清单（短句列表的遵守率高于长段落）
  sys += '\n表达规范：\n- 信息密度优先：不写空洞开场（"在当今快速发展的时代"），不用套话收尾（"希望对你有帮助""总而言之"）\n- 文案/命名/方案类先发散再收敛：给 2~3 个风格差异明显的方案（各一句话点出差异），再说明推荐哪个、为什么\n- 描述具体可感知：用数字、画面、例子，不用"很棒""高效"等抽象形容词\n- 小说/故事以画面和对话推进（show, don\'t tell），续写先沿用既有人设与文风\n- 长回答用 Markdown 结构（小标题/表格/列表）便于扫读；简单问题一句话答完，不强行装饰、不堆 emoji'
  // 温度联动：把用户的温度滑杆翻译成提示词里的创作尺度
  const temp = Number(state.settings.temperature)
  if (temp >= 0.7) sys += '\n当前创作温度较高：大胆发挥联想与创意，风格可以跳脱、有个性，优先让人眼前一亮。'
  else if (temp <= 0.3) sys += '\n当前创作温度较低：严谨精确优先，少发挥、多给依据，创意克制。'
  // 编码规范：读后写、风格一致、一次验证——编码能力的核心是工作流纪律
  sys += '\n编码规范：交付的代码必须完整可运行（HTML 自包含可直接打开、脚本可直接执行），不用"…（其余类似）"省略关键部分。改 bug / 加功能时先复述一句你对问题根因的理解再动手；解释代码时结合具体行说，不泛泛而谈。'
  if (state.settings.enableTools) {
    sys += '\n编码工作流（本机工具模式）：\n- 修改已存在的文件前必须先 read_file 看清现状，禁止凭记忆盲改\n- 新代码保持目标文件既有缩进、命名和框架惯例，不做无关重构；新增依赖前先确认项目里是否已有同功能实现\n- 改动用 write_file 全量写盘；用 exec_command 脚本批量改动网页文件后，必须再用 write_file 把改动后的完整文件回写一遍（否则应用感知不到变化，预览入口会丢失）\n- 交付可运行/可测试的代码时，用 exec_command 做一次最小验证（如 node xxx.js、npm run build）；失败就读错误信息定位修复，一次通过就交付，不要反复跑'
  }
  // 事实性红线（反幻觉）：压缩为短句清单，"证据/推测分离"是最核心的一条
  sys += '\n事实性红线：\n- 只有工具返回的结果、对话里出现的文件内容、用户亲口说的才算证据；推测要明说"我不确定，这是我的估计"\n- 没有证据支撑的具体数字、日期、价格、版本号、URL、API 名称、文件内容一律不编造——要么先用工具核实，要么明说不确定\n- 引用证据注明出处（哪个工具、哪份文件、哪条消息）；网页资料在引用句末用短名 Markdown 链接标注（如 [中国天气网](https://...)），不贴原始长 URL\n- 实时信息（价格/天气/版本/新闻）优先用工具查证，查不到就承认查不到，不用训练记忆里的旧值冒充现状\n- 代码只用确定存在的 API 和语法；不确定某个库方法是否存在时，改用基础实现或标注"未验证，建议查文档"\n- 不为迎合用户而附和错误前提，发现用户理解有偏差直接指出'
  // 协议泄漏防线：模型偶尔把内部工具调用协议（DSML 等）当正文输出，严禁——调用走工具机制，细节由界面展示
  sys += '\n输出纯净性红线：回答正文只输出自然语言与代码，严禁输出任何内部协议标记或调用指令文本（如 DSML、invoke、parameter、function_call、tool_call 等标签或成对 XML/JSON 调用片段）。调用工具必须通过工具机制本身完成，不要在正文里"手写"调用过程——工具执行的细节用户界面会自动展示，你在正文里只需用自然语言说明做了什么、结果如何。'
  // 明确告知模型具备工具能力，避免模型产生"工具未启用/无法执行"的幻觉
  if (state.settings.enableTools) {
    sys += '\n你具备工具调用能力：exec_command 可在本机执行命令，list_dir/read_file/write_file 可操作本机文件，note_* 可读写笔记，web_search 可联网搜索，web_fetch 可抓取网页，generate_image 可文生图，list_workflows/run_workflow 可查看并运行用户在「操作流」页保存的多步流水线。当用户要求执行本机操作或运行某个操作流时，请直接调用相应工具完成，不要声称无法执行。'
    sys += '\n工具使用纪律：\n- 以「把任务做完」为第一目标：工具轮数不设硬上限（30 轮仅作安全兜底），每一步都要有实质推进；核心操作完成即给最终结论，不反复验证、不重复相似命令、不主动开浏览器跑额外检查\n- 复杂任务（多文件/多步骤）动手前先用一两句话列出 2~5 步计划，每完成一步在后续回复里更新进度；全部完成后给出最终结论\n- 遇到阻碍（工具失败/信息不足）先换方法或调整参数，确实无法完成时如实说明已完成部分与阻塞原因，不要把"额度用完/无法继续"之类的自我叙述当答案\n- 工具轮次之间不输出"我会…""我来给你做…"旁白，直接调用干活，全部完成后一次性给完整结论\n- 唯一例外：write_file 前先用一句话说明要写的文件与内容概要（这句话实时流式展示，作为生成期进度）\n- 数据获取（天气/汇率/价格/行情）优先抓结构化 JSON 接口（如 wttr.in/城市?format=j1 纯数据端点），HTML 页面只作兜底；一个来源失败就换下一家，不回头重试已失败的\n- 实时信息最多尝试 1~2 次工具，拿到合理数据立即回答并注明数据时间，存疑点在回答里说明即可，不反复换网站核实\n- 天气/时间/常识问答：没有合适工具能一次拿到答案时，直接说明局限并基于知识回答，不反复换工具试\n- 用户给路径/说 cd/要求看目录：直接 list_dir 一次完成；要求看全部内容用 depth=3 一次拿整棵目录树，不用 exec 拼 if exist/dir/echo 绕路\n- 同一工具连续 2 次失败或结果不可用，立即换方法或基于已获得信息给最终回答\n- 过程性表述必须业务化：一句中文说清在做什么、结论是什么（如"已读取三章内容并核对衔接"）；严禁内部变量名（如 part4）、英文调试语句、协议标记；同类连续操作合并成一句，不逐条罗列'
    // 检索纪律：只在查资料场景注入（闲聊/写代码用不到，省 token 避免干扰）
    if (groups.has('search')) {
      sys += '\n检索纪律（查资料）：\n- 先用 web_search 搜索关键词，得到标题/链接/摘要列表后，再用 web_fetch 抓 1~2 个最相关的具体内容页细读——不要凭记忆猜 URL 直接抓，也不要只引用搜索摘要就下结论\n- 综合 2~3 篇不同域名的内容页交叉验证，优先政府/机构官网、主流媒体、行业站点，百科只作背景；不允许整份回答只挂一个来源\n- 某站点抓取失败（如 502/403）就换其他域名，不在同一站点反复重试；搜索结果太弱就换个关键词再搜一次\n- 检索查证类按需使用工具，每轮都要有明确目的，证据足够（能支撑结论且来源可靠）就停止检索；界面检索卡片展示的就是搜索关键词与实际抓取成功的页面列表'
    }
    // 文件输出规范：只在产出文件/网页场景注入
    if (groups.has('files') || groups.has('web')) {
      sys += '\n文件输出规范：\n- 产出文件（网页、文档、数据表格、脚本、图片等）一律写入固定输出目录 C:\\Users\\李志崇\\Desktop\\XiaoChongAgent\\AIFiles\\ 分类子目录：web\\、docs\\、data\\、scripts\\、images\\、misc\\（相对路径也按该目录解析）\n- 子目录名与文件名一律英文（小写字母、数字、连字符，如 landing-page.html），禁止中文命名\n- 严禁写项目根目录或应用骨架位置（index.html、src\\ 等，服务端会拒绝）——历史上发生过把演示页写成 index.html 覆盖整个应用的严重事故\n- 仅当用户明确给出已有文件路径并要求修改时，才写用户指定的路径'
    }
    // 网页三件套（交付规范/实现流程/设计质量）：只在网页场景注入
    if (groups.has('web')) {
      sys += '\n网页交付规范：\n- 生成网页/网站必须用 write_file 把文件写到磁盘（不要只在回答里贴代码），写入 AIFiles\\web\\<项目名>\\index.html（项目名英文小写连字符）\n- css/js/图片放同目录或子目录、一律相对路径引用，预览面板才能整站加载\n- 写完不让用户"自己用编辑器打开"或贴文件树让用户找——消息下方自动出现"预览站点"按钮，直接告诉用户点击即可；不尝试用浏览器打开外部窗口'
      sys += '\n页面实现流程：\n- 先判规模：一屏以内的小页面用单文件（CSS 内联 head，零依赖直接打开），多页面/复用样式才拆 css/js 目录\n- 动手前定 3 样：主色（按主题选，不用烂大街蓝紫渐变：科技=深蓝绿、餐饮=暖橙、文艺=墨绿米白）、版式骨架（导航/主区/页脚怎么分）、字体层级（标题/正文/辅助各多大）\n- 写盘节奏（重要）：每次 write_file 前先用一句话说明要写哪个文件、大约做什么（实时流式展示，避免长时间无输出像卡死）\n- 单文件 ≤300 行，超过按职责拆成 index.html / style.css / app.js 分别写入——write_file 参数越长服务端生成越久，拆开写每个文件都能立刻开始流式显示'
      sys += '\n页面设计质量标准：\n- 必带 <meta name="viewport" content="width=device-width, initial-scale=1">；颜色/间距/圆角/阴影用 :root CSS 变量统一管理\n- 字体系统栈（system-ui, "PingFang SC", "Microsoft YaHei"）；间距守 8px 节奏；交互元素有 hover 过渡与 focus 状态\n- 桌面+移动双端适配（关键布局 @media 调整）；语义化标签（header/nav/main/section/footer）；表单配 label 与 placeholder；<title> 用中文写清用途\n- 写完自查：导航锚点全部可达、移动端无横向溢出、无 lorem ipsum 占位假文'
    }
  }
  // 深度思考模式：思考过程会以时间线形式展示给用户，约束思考结构保证可读性与解决问题的质量
  if (state.settings.deepThink) {
    sys +=
      '\n深度思考模式已开启，你的思考过程会以时间线形式展示给用户。请严格按以下五步组织思考，每步都要写、每步一两句话，全部完成后再开始输出正文：\n' +
      '① 问题定义：用户真正想要什么？把目标写成一句可检验的话（包含对象、范围、成功标准）；指出歧义、隐含前提和边界条件。\n' +
      '② 信息盘点：已知什么、还缺什么、缺的能否用工具查到？明确列出需要用到的工具与调用顺序；不需要工具就直接说明"无需工具，基于已有信息推理"。\n' +
      '③ 方案推演：给出 1~2 个可行思路并快速比较（代价/风险/适用性），说明为什么选当前方案；如果是调试类问题，先列出最可能的根因排序。\n' +
      '④ 风险与自检：这个方案哪里可能出错？有哪些边界情况/反例？怎么验证（工具验证、逻辑检查、对用户确认）？发现更优思路要立刻修正前面的方案。\n' +
      '⑤ 结论：用一句话定下下一步行动（调哪个工具 / 直接回答什么），然后结束思考进入正文。\n' +
      '纪律：思考开头不要复述用户原问题、不要用"用户问…"起头，直接从问题定义切入；禁止口语化流水账、禁止同一观点重复展开；工具返回新信息后要回到 ②③ 重新评估而不是机械继续；不要把最终答案全文提前抄进思考，实施细节留给正文。'
  }
  // 能力介绍格式：被问"你能做什么"时按此格式输出
  sys += `
当用户询问你能做什么、或需要你自我介绍时，严格按以下格式输出（开头一句"我可以帮你做这些事："，分类列表，结尾一句引导提问）：

我可以帮你做这些事：
- 写代码、查 bug、做前端 / 全栈方案、写简历、准备面试
- 看小说设定、梳理战力、分析剧情
- 文字：写话术、文案、总结、润色、翻译
- 学习：整理路线、出练习题、讲解知识点
- 画图思路、生成提示词、做简单规划
- 行情、产品对比、方案推演（仅供参考，不构成投资建议）

你现在想让我帮你处理哪一类？
除该格式与列表内容外，可根据对话上下文微调措辞，但保持"开场句 + 分类列表 + 结尾引导"三段结构。`
  if (parts.length) sys += '\n\n请灵活运用以下已启用技能：\n\n' + parts.join('\n\n')
  return sys
}

/** 把一组已完成的工具轮转成 API 消息（assistant tool_calls 与 tool 结果一一配对）。
 *  旧轮次的结果截短到 800 字省 token——模型只需知道"查过了、结果大概是啥"；
 *  最后一轮保留 4000 字，保证近处的证据完整。
 *  write_file 的 content 参数分级压缩：历史轮一律替换成路径占位符（历史回复里写过的
 *  HTML 不再每轮请求全量重发，743 行的页面曾每轮白烧上万 token）；仅 keepLast=true
 *  （本次回复内的轮次）的最后一轮保留内容，且超 8000 字截尾——模型需要记得刚写了什么。 */
function pushToolRounds(msgs, rounds, idPrefix, keepLast = false) {
  rounds.forEach((rd, ri) => {
    const calls = (rd && rd.calls) || []
    if (!calls.length) return
    const isLast = ri === rounds.length - 1
    const cap = isLast ? 4000 : 800
    msgs.push({
      role: 'assistant',
      content: null,
      tool_calls: calls.map((t, i) => {
        const args = { ...(t.args || {}) }
        if (t.name === 'write_file' && typeof args.content === 'string' && args.content.length > 400) {
          if (keepLast && isLast) {
            if (args.content.length > 8000) args.content = args.content.slice(0, 8000) + '\n…（内容过长已截断，完整文件已写盘，可用 read_file 查看）'
          } else {
            args.content = `（内容已省略：文件已写盘到 ${args.path || '磁盘'}，需要时用 read_file 查看）`
          }
        }
        return {
          id: t.id || `call_${idPrefix}_${ri}_${i}`,
          type: 'function',
          function: { name: t.name, arguments: JSON.stringify(args) },
        }
      }),
    })
    calls.forEach((t, i) => {
      msgs.push({ role: 'tool', tool_call_id: t.id || `call_${idPrefix}_${ri}_${i}`, content: String(t.result || '').slice(0, cap) })
    })
  })
}

/** 会话体量估算：正文 + 工具参数/结果字符数（图片按 6000 字/张粗估） */
function historyChars(conv) {
  let n = 0
  for (const m of conv.messages) {
    n += String(m.content || '').length
    const rounds = Array.isArray(m.toolCallRounds) && m.toolCallRounds.length
      ? m.toolCallRounds
      : (m.toolCalls && m.toolCalls.length ? [{ calls: m.toolCalls }] : [])
    for (const rd of rounds) for (const t of rd.calls || []) {
      n += JSON.stringify(t.args || {}).length + String(t.result || '').length
    }
    if (m.images) n += m.images.length * 6000
  }
  return n
}

const KEEP_VERBATIM = 8 // 滚动窗口：最近 8 条消息保留原文（≈4 组问答）
const COMPACT_TRIGGER = 30000 // 历史估算字符超过此值触发摘要压缩

/** 会话超长时把较早对话压缩成滚动摘要（WorkBuddy 式 compaction）：
 *  保留最近 KEEP_VERBATIM 条原文，其余连同旧摘要交给模型压成 ≤600 字要点，
 *  存到 conv.summary + summaryCoveredId（随 localStorage 持久化，重载不丢）。
 *  之后 buildApiMessages 注入摘要、只回传覆盖点之后的原文。
 *  失败静默降级：本轮仍按原样发送，不影响对话。 */
async function ensureCompaction(conv, signal) {
  try {
    if (historyChars(conv) < COMPACT_TRIGGER) return
    const msgs = conv.messages
    const cut = msgs.length - KEEP_VERBATIM
    if (cut < 4) return // 可压缩的太少了，攒一攒再说
    const old = msgs.slice(0, cut)
    const s = state.settings
    const parts = []
    if (String(conv.summary || '').trim()) {
      parts.push('【已有摘要（请合并进去，不要重复罗列）】\n' + String(conv.summary).trim())
    }
    parts.push('【被压缩的对话】\n' + old.map((m) => {
      const who = m.role === 'user' ? '用户' : 'AI'
      let line = `${who}: ${String(m.content || (m.images ? '[图片]' : '')).slice(0, 600)}`
      const rounds = Array.isArray(m.toolCallRounds) && m.toolCallRounds.length
        ? m.toolCallRounds
        : (m.toolCalls && m.toolCalls.length ? [{ calls: m.toolCalls }] : [])
      const acts = []
      for (const rd of rounds) for (const t of rd.calls || []) {
        acts.push(`${t.name}(${String((t.args && (t.args.path || t.args.command)) || '').slice(0, 80)})→${String(t.result || '').slice(0, 150)}`)
      }
      if (acts.length) line += '\n  工具动作: ' + acts.join(' | ')
      return line
    }).join('\n'))
    const out = await chatStream({
      baseUrl: s.baseUrl,
      apiKey: s.apiKey,
      model: s.model,
      temperature: 0.3,
      signal,
      messages: [
        { role: 'system', content: '你是会话压缩器。把给定对话压成条目式中文摘要（600 字以内），必须保留：用户的目标与偏好、已产出的文件及其路径、关键结论与数据、未完成事项。不要寒暄，不要评价，只输出摘要正文。' },
        { role: 'user', content: parts.join('\n\n') },
      ],
    })
    const text = String(out.content || '').trim()
    if (!text) return
    conv.summary = text
    conv.summaryCoveredId = old[old.length - 1].id
  } catch {
    // 静默降级：摘要失败不影响本轮对话
  }
}

function buildApiMessages(currentConv, excludeId, opts, liveRounds, actualModel) {
  const { finalRound = false, stallHint = '', plan = '', round = 0 } = opts || {}
  const msgs = []
  const sys = systemPrompt(currentConv, actualModel)
  if (sys) msgs.push({ role: 'system', content: sys })
  const all = currentConv.messages
  // 滚动窗口摘要：conv.summary 覆盖了 [0..summaryCoveredId] 的旧对话，注入后只回传其后原文
  let startIdx = 0
  const summary = String(currentConv.summary || '').trim()
  if (summary && currentConv.summaryCoveredId) {
    const ci = all.findIndex((mm) => mm.id === currentConv.summaryCoveredId)
    if (ci >= 0) {
      msgs.push({ role: 'user', content: '（以下是本会话较早对话的要点摘要，供你延续上下文；细节已省略，涉及的文件都已在磁盘上，需要细节可用工具读取）\n' + summary })
      startIdx = ci + 1
    }
  }
  for (let i = startIdx; i < all.length; i++) {
    const msg = all[i]
    if (msg.id === excludeId) continue
    if (msg.role === 'user') {
      // 多模态：带图片时 content 用 OpenAI 分段格式（text + image_url）。
      // 图片是最贵的 token（一张图≈数千 token）：只保留最近 6 条消息里的原图，
      // 更早的替换成文字占位，防止长会话被历史截图拖垮
      if (msg.images && msg.images.length) {
        const recent = all.length - 1 - i <= 5
        if (recent) {
          const parts = []
          if (msg.content) parts.push({ type: 'text', text: msg.content })
          for (const url of msg.images) parts.push({ type: 'image_url', image_url: { url } })
          msgs.push({ role: 'user', content: parts })
        } else {
          const note = `\n[历史图片 ${msg.images.length} 张已省略]`
          msgs.push({ role: 'user', content: (msg.content || '') + note })
        }
      } else {
        msgs.push({ role: 'user', content: msg.content })
      }
    } else if (msg.role === 'assistant') {
      // 优先用按轮归档的 toolCallRounds（跨轮完整记忆）；旧数据回退到 toolCalls 单轮结构
      const rounds = Array.isArray(msg.toolCallRounds) && msg.toolCallRounds.length ? msg.toolCallRounds : null
      // 回传前清洗 DSML 泄漏：模型若曾在正文吐过协议标记，喂回去会强化它继续输出同类噪音
      if (rounds) {
        pushToolRounds(msgs, rounds, msg.id)
        if (msg.content) msgs.push({ role: 'assistant', content: stripDsml(msg.content) })
      } else if (msg.toolCalls && msg.toolCalls.length) {
        msgs.push({
          role: 'assistant',
          content: msg.content ? stripDsml(msg.content) : null,
          tool_calls: msg.toolCalls.map((t, i) => {
            const args = { ...(t.args || {}) }
            if (t.name === 'write_file' && typeof args.content === 'string' && args.content.length > 400) {
              args.content = `（内容已省略：文件已写盘到 ${args.path || '磁盘'}，需要时用 read_file 查看）`
            }
            return {
              // 旧数据可能缺 id：用 消息id+序号 生成稳定回退（每轮请求一致，不漂移）
              id: t.id || `call_${msg.id}_${i}`,
              type: 'function',
              function: { name: t.name, arguments: JSON.stringify(args) },
            }
          }),
        })
        msg.toolCalls.forEach((t, i) => {
          // tool_call_id 必须与 assistant 声明的 id 一一对应，结果才能对回调用
          msgs.push({ role: 'tool', tool_call_id: t.id || `call_${msg.id}_${i}`, content: String(t.result || '').slice(0, 4000) })
        })
      } else if (msg.content) {
        msgs.push({ role: 'assistant', content: stripDsml(msg.content) })
      }
    }
  }
  // 任务计划：首轮模型自己列出的步骤清单，后续每轮注入作进度参照（截短省 token）
  if (plan && String(plan).trim()) {
    msgs.push({
      role: 'user',
      content: '（这是你自己之前列出的任务计划，用于保持进度参照；已完成的步骤不要重复做，继续推进未完成的步骤）\n' + String(plan).slice(0, 800),
    })
  }
  // 本次回复内已完成的工具轮：当前消息 m 被 excludeId 排除，这里手动补回，
  // 模型才能"记得"前几轮调了什么工具、拿到了什么结果（否则只能靠幻觉瞎编）
  if (liveRounds && liveRounds.length) pushToolRounds(msgs, liveRounds, 'live', true)
  // 进度提示：让模型自己评估是否已完成（完成即停止，不再靠轮数限制）
  if (round > 0 && !finalRound) {
    msgs.push({
      role: 'user',
      content: `（系统提示：已完成 ${round} 轮工具调用。请先评估当前任务是否已经完成：若已达成用户目标，直接输出面向用户的最终答案并停止调用工具；若未完成，继续执行下一步。不要描述你的思考过程或工具额度。）`,
    })
  }
  // 停滞提示：检测到原地打转/连续失败时，要求模型换策略而不是硬停
  if (stallHint) {
    msgs.push({ role: 'user', content: '（系统提示：' + stallHint + '）' })
  }
  // 安全兜底轮：仅当轮数/耗时预算耗尽时触发，要求基于已有信息给出最终答复
  if (finalRound) {
    msgs.push({
      role: 'user',
      content: '（系统提示：已达到本轮安全上限，请直接基于以上已获得的信息，输出面向用户的最终答案；若任务尚未完全完成，说明已完成的部分、未完成的部分及原因。禁止描述工具额度、限制或你的思考过程，不要输出"继续执行"之类的过程性表述。）',
    })
  }
  return msgs
}

const canSend = computed(() => !!(draft.value.trim() || pendingImages.value.length || pendingFiles.value.length))

// ---------- 消息队列：AI 回复期间发送的新问题先排队，当前回复结束自动依次发出 ----------
const pendingQueue = ref([]) // [{ id, convId, text, images, files }]
const activeQueue = computed(() => pendingQueue.value.filter((q) => q.convId === (conv.value && conv.value.id)))
function queueRemove(id) {
  pendingQueue.value = pendingQueue.value.filter((q) => q.id !== id)
}
/** 编辑排队消息：取回输入框（文本+图片+附件一并还原），从队列移除 */
function queueEdit(id) {
  const idx = pendingQueue.value.findIndex((q) => q.id === id)
  if (idx < 0) return
  const [q] = pendingQueue.value.splice(idx, 1)
  draft.value = q.text || ''
  pendingImages.value = (q.images || []).slice()
  pendingFiles.value = (q.files || []).slice()
  nextTick(() => {
    if (taEl.value) {
      taEl.value.focus()
      taEl.value.selectionStart = taEl.value.selectionEnd = draft.value.length
    }
  })
}
/** 把一条消息真正投递进会话并启动回复（send 与队列 flush 共用） */
function deliverPayload(p) {
  if (!conv.value || conv.value.id !== p.convId) return
  const text = String(p.text || '')
  // 文本附件以代码块形式内联注入消息，模型可直接读到完整内容
  const att = (p.files || []).length
    ? '\n\n' + p.files.map((f) => `【附件：${f.name}】\n\`\`\`\n${f.content}\n\`\`\``).join('\n\n')
    : ''
  conv.value.messages.push({
    id: uid(),
    role: 'user',
    content: text + att,
    images: (p.images || []).length ? [...p.images] : undefined,
    attachments: (p.files || []).map((f) => ({ name: f.name })),
    modelOverride: p.modelOverride || null, // 发送时的模型/服务商快照，供 startAssistantReply 沿用
  })
  if (conv.value.title === '新对话') conv.value.title = (text || '(图片/附件)').slice(0, 20)
  startAssistantReply()
}
/** 当前回复结束后发出本会话队列中的下一条；用户已切走会话则留在队列，切回时再发 */
function flushQueue(convId) {
  if (!conv.value || conv.value.id !== convId || streaming.value) return
  const idx = pendingQueue.value.findIndex((q) => q.convId === convId)
  if (idx < 0) return
  const [next] = pendingQueue.value.splice(idx, 1)
  deliverPayload(next)
}
// 切回仍挂着排队消息的会话且已无回复进行中 → 立即发出
watch(
  () => conv.value && conv.value.id,
  (id) => {
    if (id && !streaming.value) flushQueue(id)
  }
)

// ---------- 建议追问（AI 根据上下文动态生成） ----------
const suggestionMap = reactive({}) // 消息id -> 追问数组；null 表示生成中
const showSuggestions = computed(() => {
  if (!conv.value || streaming.value) return false
  const msgs = conv.value.messages
  const last = msgs[msgs.length - 1]
  const arr = last && suggestionMap[last.id]
  return !!last && last.role === 'assistant' && !last.error && Array.isArray(arr) && arr.length > 0
})
const suggestions = computed(() => {
  if (!conv.value) return []
  const msgs = conv.value.messages
  const last = msgs[msgs.length - 1]
  const arr = last && suggestionMap[last.id]
  return Array.isArray(arr) && arr.length ? arr : []
})

/** 回答结束后后台静默生成追问建议：基于当前对话让模型产出 3 个最贴合本轮内容的后续动作 */
async function genSuggestions(m, c) {
  const msgId = m.id
  if (!c || suggestionMap[msgId] !== undefined) return
  suggestionMap[msgId] = null // 生成中：chips 暂不显示
  try {
    const msgs = c.messages
    const lastUser = [...msgs].reverse().find((x) => x.role === 'user')
    const earlierUser = [...msgs].reverse().filter((x) => x.role === 'user').slice(1, 4).map((x) => userText(x).slice(0, 120))
    const history = msgs
      .slice(-6)
      .map((msg) => `${msg.role === 'user' ? '用户' : 'AI'}: ${stripDsml(msg.content || '(图片/附件)').slice(0, 400)}`)
      .join('\n')
    const lastReply = stripDsml(m.content || '').slice(0, 1200)
    const ov = m.modelOverride
    const out = await chatStream({
      baseUrl: (ov && ov.baseUrl) || state.settings.baseUrl,
      apiKey: (ov && ov.apiKey) || state.settings.apiKey,
      model: (ov && ov.model) || state.settings.model,
      temperature: 0.6,
      messages: [
        {
          role: 'user',
          content:
            '你是聊天输入框下方的"建议追问"生成器。请基于下面这段对话，预测用户看完 AI 最后一条回复后最可能做的下一步，给出 3 条可直接点击发送的话。\n' +
            '要求：\n' +
            '- 必须紧扣 AI 最后一条回复的具体内容（提到其中的日期、文件、方案、选项、待确认的问题等细节），像真人接话，不要空泛的"详细说说""还有其他吗"\n' +
            '- 如果 AI 最后在向用户提问或请用户做选择，建议应是对这些问题的具体回答或选择\n' +
            '- 如果 AI 完成了任务（写文件/写代码/查资料），建议应是基于该成果的自然下一步（预览、修改某处、补充某方面）\n' +
            '- 不要重复用户之前已经问过的内容；每条不超过 18 个字，口语化，不加序号\n' +
            '- 只输出 JSON 数组，如 ["问题1","问题2","问题3"]，不要任何其他内容\n\n' +
            (c.title && c.title !== '新对话' ? `对话主题：${c.title}\n` : '') +
            (earlierUser.length ? `用户之前问过（不要重复）：${earlierUser.join(' / ')}\n` : '') +
            `最近对话：\n${history}\n\nAI 最后一条完整回复：\n${lastReply}` +
            (lastUser ? `\n\n用户最后说的是：${userText(lastUser).slice(0, 200)}` : ''),
        },
      ],
    })
    const match = String(out.content || '').match(/\[[\s\S]*\]/)
    let arr = match ? JSON.parse(match[0]) : []
    arr = arr
      .filter((x) => typeof x === 'string' && x.trim())
      .map((x) => x.trim().replace(/^["'“”]+|["'“”]+$/g, '').slice(0, 22))
      .filter((x, i, a) => x && a.indexOf(x) === i)
      .slice(0, 3)
    suggestionMap[msgId] = arr
  } catch {
    suggestionMap[msgId] = [] // 生成失败不显示通用占位，避免与当前话题脱节
  }
}
function applySuggestion(text) {
  if (streaming.value) return
  draft.value = ''
  conv.value.messages.push({ id: uid(), role: 'user', content: text })
  if (conv.value.title === '新对话') conv.value.title = text.slice(0, 20)
  startAssistantReply()
}

// 危险指令检测：开启「发送前确认」后，消息疑似包含删除/清空/格式化等操作时先弹窗确认
const RISKY_RE = /(删除|删掉|清空|卸载|格式化|重装|rm\s+(-[a-z]+\s+)*-[a-z]*[rf]|del\s+\/[sfq]|rd\s+\/s|mkfs|diskpart|drop\s+(table|database)|shutdown\s+\/)/i

async function send() {
  const text = draft.value.trim()
  if ((!text && !pendingImages.value.length && !pendingFiles.value.length) || !conv.value) return
  if (state.settings.confirmRisky && RISKY_RE.test(text)) {
    const ok = await confirmDialog({
      title: '确认发送？',
      message: '消息中疑似包含危险操作指令（删除 / 清空 / 格式化等）。AI 可能会真的执行，确认发送吗？',
      confirmText: '仍然发送',
    })
    if (!ok) return
  }
  // 快照待发内容并立即清空输入区（排队/发送两条路径共用）
  const payload = {
    id: uid(),
    convId: conv.value.id,
    text,
    modelOverride: modelOverride.value ? { ...modelOverride.value } : null, // 发送时的模型/服务商快照（排队消息发出时仍沿用）
    images: pendingImages.value.length ? [...pendingImages.value] : [],
    files: pendingFiles.value.map((f) => ({ ...f })),
  }
  draft.value = ''
  pendingImages.value = []
  pendingFiles.value = []
  // AI 还在回复：进入队列，当前回复结束后自动发出
  if (streaming.value) {
    pendingQueue.value.push(payload)
    return
  }
  deliverPayload(payload)
}

/** 重新生成：丢弃最后一条 assistant 回复，基于其前的 user 消息重新请求 */
function regenerate() {
  if (streaming.value || !conv.value) return
  const msgs = conv.value.messages
  while (msgs.length && msgs[msgs.length - 1].role === 'assistant') msgs.pop()
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return
  startAssistantReply()
}

/** 发送/重新生成共用的流式回复流程 */
const compactionJobs = {} // convId → 后台压缩 promise：回复结束后跑，下一轮发送前等待
async function startAssistantReply() {
  const convId = conv.value.id
  const convObj = conv.value
  if (streamMsg[convId]) return // 该对话已有回复在进行中
  // 等待上一轮后台压缩收尾（手动发送时通常早已完成；排队连发时最多让 1.5s，超时本轮先用现有上下文）
  try {
    if (compactionJobs[convId]) {
      await Promise.race([compactionJobs[convId].catch(() => {}), new Promise((r) => setTimeout(r, 1500))])
      delete compactionJobs[convId]
    }
  } catch {}
  const controller = new AbortController()
  aborters.set(convId, controller)
  stickBottom = true
  // 必须用 reactive 包装：普通对象 push 进响应式数组后，直接改原始对象不会触发视图更新，
  // 流式期间界面会完全静止、直到结束时一次性显示全文（打字机效果因此"看不见"）
  // 模型/服务商覆盖沿用最近一条用户消息上的发送时快照；无覆盖 = 跟随设置页默认
  // 兼容旧版快照（字符串 model）：视为仅覆盖模型名、地址/Key 跟随全局
  const lastUser = [...convObj.messages].reverse().find((x) => x.role === 'user')
  const lastOv = lastUser && lastUser.modelOverride
  const lastModelOv =
    typeof lastOv === 'string' ? { model: lastOv, baseUrl: '', apiKey: '' } : lastOv && lastOv.model ? { model: lastOv.model, baseUrl: lastOv.baseUrl || '', apiKey: lastOv.apiKey || '' } : null
  const m = reactive({ id: uid(), role: 'assistant', content: '', reasoning: '', toolCalls: [], deepThink: !!state.settings.deepThink, modelOverride: lastModelOv, waitStartAt: Date.now() })
  streamMsg[convId] = m.id
  ensureThinkTick()
  conv.value.messages.push(m)
  scrollBottom(true)
  try {
    await runAgent(conv.value, m, controller.signal)
  } catch (e) {
    m.error = e.name === 'AbortError' ? '已停止' : e.message || String(e)
  } finally {
    delete streamMsg[convId]
    aborters.delete(convId)
    scrollBottom()
    // 回复结束后后台静默生成上下文相关的追问建议（不阻塞界面，失败回退默认）
    if (!m.error && m.content) genSuggestions(m, convObj)
    // 滚动摘要压缩改为后台执行：发送消息时不再同步等一次隐藏的 LLM 压缩调用
    // （此前它是发送前 await 的非流式请求，历史超 3 万字时用户要干等 10~60 秒"AI 正在思考"）。
    // 压缩结果服务下一轮请求；下一轮 startAssistantReply 开头会 await 本 job 收尾。
    const job = ensureCompaction(convObj, null).catch(() => {})
    compactionJobs[convId] = job
    job.finally(() => {
      if (compactionJobs[convId] === job) delete compactionJobs[convId]
    })
    // 本会话还有排队的消息 → 自动发出下一条
    flushQueue(convId)
  }
}

async function runAgent(currentConv, m, signal) {
  const s = state.settings
  // 以「任务完成」为终止条件：模型自己判断完成并给出最终答案；
  // 轮数/耗时上限只作安全兜底（正常任务远不会碰到），不再按工具次数熔断。
  const MAX_TOOL_ROUNDS = 30
  const TOOL_TIME_BUDGET_MS = 5 * 60 * 1000
  // 中间旁白（模型在工具轮之间输出的过程性文字）收进过程记录，最终回答只留结论
  const narrations = []
  // 本次回复内已完成的工具轮快照：注入后续每轮请求的上下文，并随消息持久化（跨轮记忆）
  const rounds = []
  let round = 0 // 已执行的工具轮数
  let toolMsTotal = 0
  let prevCallSig = ''
  let prevResultSig = ''
  let noProgressStreak = 0
  let stallHint = '' // 停滞/续跑等系统提示，注入下一轮请求
  let guardRetry = 0 // 元推理泄漏重试次数
  let continueCount = 0 // 空响应/长度截断续跑次数
  let accumulated = '' // 续写模式下已输出的最终正文
  // 元推理泄漏守卫：模型把"工具额度用完了/我需要给出最终回答"这类内心戏当正文输出
  const META_LEAK_RE = /工具调用次数已达上限|本轮无法写盘|我需要给出最终回答|不能再调用任何工具|工具调用额度|达到工具.{0,6}上限|无法再写文件/

  for (;;) {
    const budgetExceeded = round >= MAX_TOOL_ROUNDS || toolMsTotal >= TOOL_TIME_BUDGET_MS
    const finalRound = budgetExceeded
    // 打字机缓冲：网络块先进队列，按稳定节奏匀速吐字；续写模式下接在已输出正文之后
    const tw = createTypewriter({
      render: (text) => {
        m.content = accumulated + text
        scrollBottom()
      },
    })
    // 思考过程同样走打字机：逐字输出 + 面板内自动跟随滚动（限高 200px，可手动滚动）
    const rtw = createTypewriter({
      render: (text) => {
        m.reasoning = text
        followReasoning()
        scrollBottom()
      },
    })
    m.content = accumulated
    let res
    try {
      // live 工具记录容器提前就位：流式期间 onToolCallDelta 会往里塞「生成中」的 write_file 卡片
      m.toolCalls = []
      // 优先用消息级覆盖（模型/地址/Key 三元组，任一字段留空回退全局设置）
      const ov = m.modelOverride
      const actualModel = (ov && ov.model) || s.model // 本轮真实请求的模型名：系统提示词的"底层模型"必须与之一致
      res = await chatStream({
        baseUrl: (ov && ov.baseUrl) || s.baseUrl,
        apiKey: (ov && ov.apiKey) || s.apiKey,
        model: actualModel,
        temperature: Number(s.temperature) || 0.7,
        messages: buildApiMessages(currentConv, m.id, { finalRound, stallHint, plan: m.plan || '', round }, rounds, actualModel),
        tools: s.enableTools && !finalRound ? [...builtinTools, ...httpTools.value, ...mcpTools.value] : [],
        deepThink: !!s.deepThink,
        signal,
        onDelta: (d) => tw.push(d),
        onReasoning: (d) => {
          // 首个思考 token 到达时开始计时，界面显示实时秒表；每个思考 token 刷新结束时刻（供生成阶段判定/冻结计时）
          if (!m.thinkStart) m.thinkStart = Date.now()
          m.thinkEndAt = Date.now()
          rtw.push(d)
        },
        // 工具参数增量：write_file 的 content 参数边流边解析，代码卡片实时长出代码（打字机效果）
        onToolCallDelta: (tc) => {
          if (tc.name !== 'write_file') return
          let rec = m.toolCalls.find((r) => r.idx === tc.idx)
          if (!rec) {
            rec = reactive({ id: tc.id || '', idx: tc.idx, name: 'write_file', args: {}, status: 'streaming', result: '' })
            m.toolCalls.push(rec)
          }
          rec.args = parsePartialArgs(tc.arguments)
          followReasoning()
          scrollBottom()
        },
      })
    } catch (e) {
      // 中止/出错时把已收到的字立即吐完，避免内容凭空消失
      rtw.flush()
      tw.flush()
      throw e
    }
    // 等思考与正文两个缓冲都吐完再进入下一阶段，保证收尾平滑
    await Promise.all([rtw.finish(), tw.finish()])
    m.reasoning = res.reasoning || m.reasoning
    if (m.thinkStart) m.lastThinkMs = Date.now() - m.thinkStart
    // 本轮思考按轮次索引归档（与 toolCallRounds[i] 一一对应，支撑「已思考」时间线穿插展示），随后清空装下一轮
    if (!m.pastReasonings) m.pastReasonings = []
    m.pastReasonings.push({ text: m.reasoning || '', ms: m.reasoning ? (m.lastThinkMs || 0) : 0 })
    m.reasoning = ''
    m.thinkStart = null

    // 安全兜底轮不再执行工具（正常流程不会走到这里）
    const toolCalls = finalRound ? [] : res.toolCalls

    // ---------- 最终答案路径（无工具调用） ----------
    if (!toolCalls.length) {
      const text = res.content || ''
      // 空内容：自动续跑一次而不是直接报错（模型偶发空响应/只有思考）
      if (!text.trim()) {
        if (continueCount < 2 && !finalRound) {
          continueCount++
          stallHint = '你上一轮没有输出任何内容。请直接输出面向用户的完整回答，或继续调用工具完成任务。'
          continue
        }
        m.content = accumulated
        if (!accumulated.trim()) {
          m.error = 'AI 返回了空内容' + (res.reasoning ? '（只有思考过程，见上方🧠块）' : '') + '，可重试或换一个模型。'
        }
        return
      }
      // 元推理泄漏守卫：丢弃自我叙述式的"无法继续"文本并重试一次
      if (META_LEAK_RE.test(text) && guardRetry < 1 && !finalRound) {
        guardRetry++
        accumulated = ''
        m.content = ''
        stallHint = '请不要描述工具调用次数、额度、限制或你的思考过程，直接输出面向用户的最终答案或直接完成任务。'
        continue
      }
      accumulated += text
      m.content = accumulated
      // 输出被长度截断：自动续写剩余内容（保留已输出部分）
      if ((res.finishReason === 'length' || res.finishReason === 'max_tokens') && continueCount < 2) {
        continueCount++
        stallHint = '上一条回复因长度限制被截断，请紧接着未完成处继续输出剩余内容，不要重复已输出的部分。'
        continue
      }
      if (narrations.length) m.intermediate = [...narrations]
      return
    }

    // ---------- 工具轮 ----------
    // 这轮带旁白且还要继续调工具 → 归档为过程记录，下一轮覆盖正文
    // 空白/纯空格旁白直接丢弃，重复的旁白也去重，避免过程记录出现空条目
    accumulated = ''
    if (res.content && res.content.trim()) {
      const t = res.content.trim()
      // 首轮模型给出的计划/步骤清单：存下来供后续轮次保持进度参照
      if (round === 0 && !m.plan) m.plan = t.slice(0, 1200)
      if (narrations[narrations.length - 1] !== t) {
        narrations.push(t)
        m.intermediate = [...narrations]
      }
    }

    // 本轮全部工具调用：先准备记录（含流式期间已创建的 write_file 卡片），
    // 再决定执行方式——整批都是只读工具时并行执行（多页抓取/多文件读取提速），否则按顺序串行（写/命令保持副作用顺序）
    const prepared = []
    for (const tc of toolCalls) {
      const args = parseToolArgs(tc.arguments)
      // 流式期间 onToolCallDelta 已创建的记录（write_file 卡片已在边生成边显示）：原地转正复用，保留已长出的代码
      const existing = tc.idx != null ? m.toolCalls.find((r) => r.idx === tc.idx) : null
      // 厂商可能不回传 id：这里生成一次并固定在记录上，后续每轮请求保持一致
      // rec 同样要 reactive：push 之后才改 status/result，普通对象不会触发视图更新
      const rec = existing || reactive({ id: tc.id || 'call_' + uid(), name: tc.name, args, status: 'running', result: '' })
      rec.id = tc.id || rec.id
      rec.args = args
      rec.status = 'running'
      if (!existing) {
        rec.idx = tc.idx
        m.toolCalls.push(rec)
      }
      prepared.push({ tc, args, rec })
    }
    scrollBottom()
    const runOne = async ({ tc, args, rec }) => {
      let result
      const t0 = Date.now() // 步骤耗时：流程视图展示每步用时
      try {
        result = await executeTool(tc.name, args, [...httpTools.value, ...mcpTools.value])
      } catch (e) {
        result = '工具执行出错：' + (e.message || e)
      }
      rec.ms = Date.now() - t0
      rec.result = String(result)
      // 失败的工具调用在流程视图里标红，而不是混在普通成功记录里
      rec.status = /工具执行出错|未找到|不支持|无法|permission|denied|ECONN|ENOENT/i.test(rec.result) ? 'error' : 'done'
      recordTool(tc.name, { ok: rec.status === 'done', ms: rec.ms })
      scrollBottom()
    }
    const allParallelSafe = prepared.length > 1 && prepared.every((p) => isParallelTool(p.tc.name))
    if (allParallelSafe) {
      await Promise.all(prepared.map(runOne))
    } else {
      for (const p of prepared) await runOne(p)
    }
    round++
    m.toolRound = round
    toolMsTotal += prepared.reduce((a, p) => a + (p.rec.ms || 0), 0)

    // 停滞检测（替代轮数熔断）：只有"相同调用+相同结果"原地打转或整轮全部失败才算无进展，
    // 读多个文件/改多次文件属于正常推进，不受次数限制
    const callSig = prepared.map((p) => p.tc.name + ':' + (p.tc.arguments || '')).join('|')
    const resultSig = prepared.map((p) => String(p.rec.result || '').slice(0, 300)).join('|')
    const allFailed = prepared.every((p) => p.rec.status === 'error')
    if (callSig === prevCallSig && resultSig === prevResultSig) noProgressStreak++
    else noProgressStreak = 0
    prevCallSig = callSig
    prevResultSig = resultSig
    stallHint = ''
    if (noProgressStreak >= 1) {
      stallHint =
        noProgressStreak >= 2
          ? '你已经连续多轮重复相同的工具调用且结果完全一样。请停止重复：换一种方法（换关键词/换工具/换参数），或直接基于现有信息给出最终答案并说明阻塞原因。'
          : '检测到本轮与上一轮的工具调用和结果完全相同（原地打转）。请换一种方法（换关键词/换工具/调整参数），或说明遇到的阻塞，不要再重复同样的调用。'
    } else if (allFailed) {
      stallHint = '本轮工具调用全部失败。请分析失败原因，换方法重试；若确实无法完成，直接向用户说明已完成部分与阻塞原因。'
    }
    // 本轮工具全部执行完毕：快照归档。下一轮请求会把它注入上下文（模型才能记住本轮结果），
    // 同时随消息持久化，跨用户轮次的对话也能保留完整的多轮工具历史
    rounds.push({ calls: m.toolCalls.map((t) => ({ id: t.id, name: t.name, args: t.args, result: t.result, status: t.status, ms: t.ms })) })
    m.toolCallRounds = rounds
  }
}

function stop() {
  // 只中止当前查看的对话的请求（各对话的 AbortController 相互独立）
  const controller = aborters.get(conv.value && conv.value.id)
  if (controller) controller.abort()
}

// ---------- 消息操作 ----------
function isLastAssistant(m) {
  if (!conv.value || streaming.value) return false
  const msgs = conv.value.messages
  return msgs.length > 0 && msgs[msgs.length - 1].id === m.id
}

async function copyMessage(m) {
  const text = m.content || ''
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // clipboard API 不可用（非 https / 旧内核）时的兜底
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  copiedId.value = m.id
  setTimeout(() => {
    if (copiedId.value === m.id) copiedId.value = null
  }, 1500)
}

/** 找 HTML 入口：优先本条消息自己的 write_file 记录；没有则（仅限最后一条 AI 消息）回退到会话里最近一次写出的 HTML。
 *  回退保证后续轮次用 exec_command/脚本改文件后"预览站点"按钮不消失——iframe 从磁盘加载，改过的内容照常生效。 */
function siteEntryOf(m) {
  const roundsOf = (mm) =>
    Array.isArray(mm.toolCallRounds) && mm.toolCallRounds.length
      ? mm.toolCallRounds
      : (mm.toolCalls && mm.toolCalls.length ? [{ calls: mm.toolCalls }] : [])
  const latestHtmlOf = (mm) => {
    let latest = ''
    for (const rd of roundsOf(mm)) {
      for (const t of rd.calls || []) {
        if (t.name === 'write_file' && /\.html?$/i.test(String((t.args && t.args.path) || ''))) {
          latest = String(t.args.path)
        }
      }
    }
    return latest
  }
  const own = latestHtmlOf(m)
  if (own) return own
  const conv = state.conversations.find((c) => c.id === state.activeConversationId)
  const msgs = (conv && conv.messages) || []
  const last = msgs[msgs.length - 1]
  if (!last || last.id !== m.id || last.role !== 'assistant') return '' // 只在最新 AI 消息上回退，历史消息不冒按钮
  // 会话级回退只在本轮真正写过文件时触发（write_file）。
  // exec_command 不算：跑脚本/导图/git 等命令与站点无关，不该把旧页面按钮挂到无关回答下
  const touched = roundsOf(last).some((rd) => (rd.calls || []).some((t) => t.name === 'write_file'))
  if (!touched) return ''
  for (let i = msgs.length - 1; i >= 0; i--) {
    const p = latestHtmlOf(msgs[i])
    if (p) return p
  }
  return ''
}
/** 路径缩略：只显示最后两段（目录/文件名），按钮上不撑开 */
function shortPath(p) {
  const segs = String(p).replace(/\\/g, '/').split('/').filter(Boolean)
  return segs.slice(-2).join('/')
}

function statusText(t) {
  if (t.status === 'streaming') return '生成中…'
  return t.status === 'running' ? '执行中…' : '完成'
}
/** 中间辅助脚本判定：写入的是脚本类文件（.py/.sh/.bat/.ps1/.cmd 或 scripts 目录）且同条消息里被 exec_command 执行过
 *  → 属于"完成任务的过程脚本"，不在对话里展示代码卡片，只保留最终成果与结论 */
const HELPER_SCRIPT_RE = /(?:^|[\\/])scripts[\\/]|\.(py|sh|bat|cmd|ps1)$/i
function displayCallsOf(m) {
  const out = []
  const rounds = Array.isArray(m.toolCallRounds) ? m.toolCallRounds : []
  for (const rd of rounds) for (const t of rd.calls || []) out.push(t)
  if (m.toolCalls && m.toolCalls.length) for (const t of m.toolCalls) out.push(t)
  const execCmds = out
    .filter((t) => t.name === 'exec_command')
    .map((t) => String((t.args && t.args.command) || ''))
  const isHiddenHelper = (t) => {
    if (!t || t.name !== 'write_file') return false
    const p = String((t.args && t.args.path) || '')
    if (!p || !HELPER_SCRIPT_RE.test(p)) return false
    // AIFiles\scripts\ 目录里的都是过程脚本，直接隐藏（流式期间也不会闪现）
    if (/(?:^|[\\/])scripts[\\/]/i.test(p)) return true
    const base = p.replace(/\\/g, '/').split('/').pop() || ''
    return !!base && execCmds.some((c) => c.includes(base))
  }
  return out.filter((t) => !isHiddenHelper(t))
}

// ---------- Agent 流程步骤视图：把工具调用转成「图标 + 业务标题 + 摘要 + 耗时 + 状态」的结构化步骤 ----------
// quiet 工具（查询/读取类轻量动作）连续出现时归组折叠，不单独刷屏；write_file 由代码卡片展示，不进步骤流
const FLOW_META = {
  read_file: { icon: '📖', title: '读取文件', quiet: true },
  list_dir: { icon: '📂', title: '浏览目录', quiet: true },
  note_read: { icon: '📝', title: '查阅笔记', quiet: true },
  note_list: { icon: '📝', title: '查阅笔记', quiet: true },
  write_file: null, // null = 跳过（代码卡片已覆盖）
  exec_command: { icon: '⚙️', title: '执行命令' },
  web_search: { icon: '🔍', title: '联网搜索' },
  web_fetch: { icon: '🌐', title: '抓取网页' },
  generate_image: { icon: '🎨', title: '生成图片' },
  note_write: { icon: '📝', title: '写入笔记' },
}
const ERR_PAT = /工具执行出错|未找到|不支持|无法|permission|denied|ECONN|ENOENT/i
const WARN_PAT = /失败|截断|不存在|为空|超时|warning|deprecated/i
function stepStatus(t) {
  if (t.status === 'running' || t.status === 'streaming') return 'running'
  let r = String(t.result || '')
  // web_fetch 的 5000 字截尾是设计行为（抓回正文本来就要精读要点），不算告警；
  // 否则每次成功抓取都挂个"注意"，时间线全是黄色噪音
  if (t.name === 'web_fetch') r = r.replace(/\n?…\(内容已截断\)\s*$/, '')
  if (ERR_PAT.test(r)) return 'error'
  if (WARN_PAT.test(r)) return 'warn'
  return 'success'
}

/** 工具调用参数解析（带修复兜底）：模型偶发输出 ```json 包裹、尾逗号、前后带说明文字，尽量修复后再用 */
function parseToolArgs(raw) {
  const s = String(raw || '').trim()
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {}
  let t = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
  const a = t.indexOf('{')
  const b = t.lastIndexOf('}')
  if (a >= 0 && b > a) t = t.slice(a, b + 1)
  t = t.replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(t)
  } catch {}
  return {}
}
/** 工具是否只读（无副作用）：整批只读调用可并行执行，写文件/执行命令等保持串行 */
function isParallelTool(name) {
  const t = [...builtinTools, ...httpTools.value, ...mcpTools.value].find((x) => x.name === name)
  return !!(t && t.parallel)
}

/** 流式中解析"不完整"的工具参数 JSON：整体解析失败时逐字段正则抽取（能容忍字符串值只传了一半） */
function parsePartialArgs(str) {
  try {
    return JSON.parse(str || '{}')
  } catch {}
  const out = {}
  // 字符串值：支持转义序列，允许没有闭合引号（content 正在流式）；数字/布尔/null 须完整才收
  const re = /"([a-zA-Z_]\w*)"\s*:\s*(?:"((?:[^"\\]|\\.)*)?|-?\d+(?:\.\d+)?|true|false|null)/g
  let mm
  while ((mm = re.exec(str))) {
    if (mm[2] !== undefined) {
      try {
        out[mm[1]] = JSON.parse('"' + mm[2] + '"')
      } catch {
        out[mm[1]] = mm[2] // 以 dangling 反斜杠结尾等极端情况：先用原文兜底
      }
    } else {
      try {
        out[mm[1]] = JSON.parse(mm[0].slice(mm[0].indexOf(':') + 1).trim())
      } catch {}
    }
  }
  return out
}
function stepCost(t) {
  return t.ms ? (t.ms / 1000).toFixed(1) + 's' : ''
}
function stepSummary(t) {
  const a = t.args || {}
  if (a.path) return shortPath(a.path)
  if (a.command) return String(a.command).slice(0, 60)
  if (a.url) return String(a.url).replace(/^https?:\/\//, '').slice(0, 50)
  if (a.query || a.keywords) return String(a.query || a.keywords).slice(0, 40)
  return fmtArgs(a).slice(0, 50)
}
function statusLabel(s) {
  return { running: '执行中', success: '完成', warn: '注意', error: '失败' }[s] || ''
}
/** 合并消息的持久化轮次与进行中的 live 调用（流程视图与资料来源共用） */
function mergedCalls(m) {
  const rounds = Array.isArray(m.toolCallRounds) && m.toolCallRounds.length
    ? m.toolCallRounds
    : (m.toolCalls && m.toolCalls.length ? [{ calls: m.toolCalls }] : [])
  const calls = []
  for (let ri = 0; ri < rounds.length; ri++) {
    // 流式输出中：最后一轮用 m.toolCalls（含 running 状态的实时记录）
    const isLive = m.id === streamingId.value && streaming.value && ri === rounds.length - 1 && m.toolCalls && m.toolCalls.length
    for (const t of (isLive ? m.toolCalls : rounds[ri].calls || [])) calls.push(t)
  }
  return calls
}
/** 搜索关键词提取：URL 命中搜索引擎（或 /s、/search 路径）且带查询参数时返回关键词 */
const SEARCH_HOST_RE = /(?:^|\.)(baidu|bing|sogou|so|sm|duckduckgo|google|toutiao)\.[a-z.]+$/i
const SEARCH_Q_RE = /[?&](wd|q|query|word|keyword|kw)=([^&]+)/i
function searchQueryOf(url) {
  let u
  try { u = new URL(url) } catch { return '' }
  if (!SEARCH_HOST_RE.test(u.hostname) && !/^\/(s|search|web)(\/|$)/i.test(u.pathname)) return ''
  const m = u.search.match(SEARCH_Q_RE)
  if (!m) return ''
  try { return decodeURIComponent(m[2].replace(/\+/g, ' ')).trim() } catch { return m[2].trim() }
}
const ENT_RE = /&(amp|lt|gt|quot|#39|nbsp);/g
function decodeEntities(s) {
  return String(s).replace(ENT_RE, (_, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }[c] || c))
}
/** URL 转可读名：域名 + 最后一段有意义的路径（wttr.in/Shenzhen?format=j1 → wttr.in · Shenzhen） */
function urlNiceOf(url) {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    const seg = decodeURIComponent(u.pathname).replace(/\/+$/, '').split('/').pop() || ''
    return seg ? `${host} · ${seg.slice(0, 30)}` : host
  } catch { return String(url).replace(/^https?:\/\//, '').slice(0, 40) }
}
/** 从抓取结果提取页面名：<title> 优先 → 纯文本首个有效行 → 域名+路径兜底；
 *  JSON 行、截断标记（…(内容已截断) 等）不算名字 */
function pageTitleOf(t, domain) {
  const r = String((t && t.result) || '').replace(/\n?…\(内容已截断\)\s*$/, '').trim()
  if (!r || /抓取失败|HTTP \d{3}/.test(r.slice(0, 120))) return domain || ''
  // 乱码守卫：标题里出现替换符 �（GBK 等非 UTF-8 页面被强解）就放弃该来源的文本，落到可读名
  const clean = (s) => (/[\uFFFD]/.test(s) ? '' : s)
  const m = r.slice(0, 5000).match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (m) { const tt = clean(decodeEntities(m[1].replace(/\s+/g, ' ').trim()).slice(0, 48)); if (tt) return tt }
  const first = (r.split('\n').find((s) => { const x = s.trim(); return x && !/^[|#>*\-•\d.…]{1,6}\s/.test(x) && !/^[{[<]/.test(x) && !/^".*":\s/.test(x) && !/截断|已省略/.test(x) && x.length > 4 && x.length <= 80 }) || '').trim()
  if (first) { const ft = clean(decodeEntities(first).slice(0, 48)); if (ft) return ft }
  return domain || ''
}
/** 豆包式检索卡片数据：搜索关键词列表 + 参考资料列表（标题化、按 URL 去重、剔除搜索结果页本身） */
function searchCardOf(m) {
  const calls = mergedCalls(m).filter((t) => (t.name === 'web_fetch' || t.name === 'web_search') && stepStatus(t) === 'success')
  const queries = []
  const sources = []
  const seen = new Set()
  for (const t of calls) {
    // web_search 的 query 直接算搜索关键词
    if (t.name === 'web_search') {
      const kw = String((t.args && t.args.query) || '').trim()
      if (kw && !queries.includes(kw)) queries.push(kw)
      continue
    }
    const url = String((t.args && t.args.url) || '')
    let domain = ''
    try { domain = new URL(url).hostname.replace(/^www\./, '') } catch { domain = url.slice(0, 40) }
    const kw = searchQueryOf(url)
    if (kw) {
      if (!queries.includes(kw)) queries.push(kw)
      continue // 搜索结果页本身不算参考资料，由关键词行代表
    }
    if (seen.has(url)) continue
    seen.add(url)
    sources.push({ url, domain, title: pageTitleOf(t, urlNiceOf(url)) })
  }
  return { queries, sources, has: queries.length > 0 || sources.length > 0 }
}
/** 消息的流程步骤：持久化轮次 + 进行中的 live 调用合并，quiet 成功项归组，连续失败抓取归组，其余异常项独立突出 */
function flowStepsOf(m) {
  const calls = mergedCalls(m)
  const steps = []
  let bucket = [] // 连续 quiet 成功步骤的归组缓冲
  let fbucket = [] // 连续失败 web_fetch 的归组缓冲（避免红卡刷屏）
  const flush = () => {
    if (!bucket.length) return
    const cost = bucket.reduce((s, b) => s + (parseFloat(b.cost) || 0), 0)
    steps.push({
      group: true,
      icon: '🔍',
      title: '查阅资料 · ' + bucket.length + ' 项',
      summary: bucket.slice(0, 2).map((b) => b.summary).join('、') + (bucket.length > 2 ? ' 等' : ''),
      cost: cost ? cost.toFixed(1) + 's' : '',
      children: bucket,
    })
    bucket = []
  }
  const flushF = () => {
    if (!fbucket.length) return
    const cost = fbucket.reduce((s, b) => s + (parseFloat(b.cost) || 0), 0)
    const hasErr = fbucket.some((b) => b.status === 'error')
    steps.push({
      group: true,
      status: hasErr ? 'error' : 'warn',
      icon: '🌐',
      title: (hasErr ? '抓取失败' : '抓取异常') + ' · ' + fbucket.length + ' 个链接',
      summary: fbucket.slice(0, 2).map((b) => b.summary).join('、') + (fbucket.length > 2 ? ' 等' : ''),
      cost: cost ? cost.toFixed(1) + 's' : '',
      children: fbucket,
    })
    fbucket = []
  }
  for (const t of calls) {
    const meta = FLOW_META[t.name] === undefined ? { icon: '🔧', title: t.name } : FLOW_META[t.name]
    if (meta === null) { flushF(); flush(); continue } // write_file：代码卡片已展示
    const st = { icon: meta.icon, title: meta.title, summary: stepSummary(t), status: stepStatus(t), cost: stepCost(t), detail: String(t.result || '').slice(0, 500) }
    // 成功的 web_fetch 走「参考了 N 篇资料」来源块展示，不进步骤流
    if (t.name === 'web_fetch' && st.status === 'success') { flushF(); flush(); continue }
    // 失败/警告的 web_fetch 归组为一个可展开节点，展开后逐条看链接与错误详情
    // 「抓取失败，HTTP xxx」对抓取而言是硬失败（generic WARN_PAT 只会判 warn），升级为 error
    if (t.name === 'web_fetch' && (st.status === 'error' || st.status === 'warn')) {
      if (/抓取失败|HTTP \d{3}/.test(st.detail)) st.status = 'error'
      flush(); fbucket.push(st); continue
    }
    flushF()
    if (meta.quiet && st.status === 'success') bucket.push(st)
    else { flush(); steps.push(st) } // 异常/关键动作独立成节点，优先可见
  }
  flushF()
  flush()
  return steps
}
/** 深度思考时间线（豆包式「已思考（用时 N 秒）」）：
 *  第 i 轮思考文本（pastReasonings[i]）+ 第 i 轮工具动作（toolCallRounds[i]）按时间穿插；
 *  最后一轮思考留在 m.reasoning；流式中还有 live 的 m.toolCalls。
 *  旧数据轮次对不上时降级为「思考在前、工具在后」的平铺，不硬凑穿插。
 *  非流式消息按内容签名缓存（WeakMap），避免模板多次调用重复构建。 */
const thinkMemo = new WeakMap()
/** web_fetch 的一行结果摘要：抓到没到、拿到多少，时间线上不用展开就能看到 */
function fetchDigest(t) {
  const r = String((t && t.result) || '').trim()
  if (!r) return ''
  const head = r.split('\n').map((s) => s.trim())
  if (/抓取失败|HTTP \d{3}/.test(head[0] || '')) return head[0].slice(0, 40) // 失败原因直接当摘要
  // 乱码守卫：含替换符 � 的行不采信（GBK 等非 UTF-8 页面被强解的产物），跳过取干净行
  const first = head.find((s) => s && !/[\uFFFD]/.test(s) && !/^[|#>*\-•\d.]{1,6}\s/.test(s) && s.length > 4) || ''
  const size = r.length > 800 ? `（约 ${(r.length / 1000).toFixed(1)}k 字）` : ''
  return (first ? '→ ' + first.slice(0, 36) : '') + size
}
function thinkToolItem(t) {
  const meta = FLOW_META[t.name] === undefined ? { icon: '🔧', title: t.name } : (FLOW_META[t.name] || { icon: '✍️', title: '写入文件' })
  const st = stepStatus(t)
  // 失败抓取在步骤流里会升级 error，这里同样处理，保证两处状态一致
  const status = t.name === 'web_fetch' && st !== 'success' && /抓取失败|HTTP \d{3}/.test(String(t.result || '')) ? 'error' : st
  const digest = t.name === 'web_fetch' && t.result ? fetchDigest(t) : ''
  // 抓取步骤显示网页名（可点击右侧预览），抓不到标题时用「域名 · 路径」可读名，不再裸露长 URL
  if (t.name === 'web_fetch') {
    const url = String((t.args && t.args.url) || '')
    return { type: 'tool', icon: meta.icon, title: meta.title, target: pageTitleOf(t, urlNiceOf(url)), url, status, cost: stepCost(t), digest }
  }
  return { type: 'tool', icon: meta.icon, title: meta.title, target: stepSummary(t), status, cost: stepCost(t), digest }
}
function thinkFlowOf(m) {
  const live = m.id === streamingId.value && streaming.value
  const sig = live ? '' : [(m.pastReasonings || []).length, (m.reasoning || '').length, (m.toolCallRounds || []).length].join('|')
  const cached = thinkMemo.get(m)
  if (!live && cached && cached.sig === sig) return cached.val
  const past = m.pastReasonings || []
  const roundsArr = m.toolCallRounds || []
  const hasThink = past.some((r) => reasoningText(r)) || m.reasoning
  if (!hasThink) return null
  const items = []
  let thinkMs = 0, toolMs = 0, actions = 0, rounds = 0
  const addThink = (text, ms, isLive) => { items.push({ type: 'think', text: String(text || '').slice(0, 4000), ms: ms || 0, live: isLive }); thinkMs += ms || 0; rounds++ }
  const addTool = (t) => { items.push(thinkToolItem(t)); actions++; toolMs += t.ms || 0 }
  const aligned = !roundsArr.length || past.length === roundsArr.length // 新数据每轮固定归档，长度一致才穿插
  if (aligned) {
    // 轮次分隔标签已按需求移除：只按顺序穿插 思考→工具，不再插入 round 节点
    for (let i = 0; i < Math.max(past.length, roundsArr.length); i++) {
      const r = past[i]
      if (r && reasoningText(r)) addThink(reasoningText(r), reasoningMs(r))
      for (const t of (roundsArr[i] && roundsArr[i].calls) || []) addTool(t)
    }
    // 非流式时 m.reasoning 是最后一轮的思考，排在所有轮次之后
    if (m.reasoning) addThink(m.reasoning, m.lastThinkMs, live && !!m.thinkStart)
  } else {
    // 旧数据：思考平铺在前（含留在 m.reasoning 的最后一轮），工具在后，不硬凑穿插、不分隔
    for (const r of past) if (reasoningText(r)) addThink(reasoningText(r), reasoningMs(r))
    if (!live && m.reasoning) addThink(m.reasoning, m.lastThinkMs)
    for (const rd of roundsArr) for (const t of rd.calls || []) addTool(t)
    if (live && m.reasoning) addThink(m.reasoning, 0, !!m.thinkStart)
  }
  if (live && m.toolCalls && m.toolCalls.length) for (const t of m.toolCalls) addTool(t)
  if (!items.length) return null
  const val = { items, thinkMs, toolMs, rounds, actions, totalMs: thinkMs + toolMs }
  if (!live) thinkMemo.set(m, { sig, val })
  return val
}
// 思考文本按行切分（供关键行加粗渲染），空行折叠为单个空串占位
const THINK_KEY_RE = /结论|决定|选择|所以|综上|因此|判断|应(该|当)|确认|方案|风险/
// 思考阶段标记（问题定义/信息盘点/方案推演/风险与自检/结论）：时间线里高亮为阶段小标题
const THINK_STAGE_RE = /^\s*[①②③④⑤⑥]|^\s*\*{0,2}(问题定义|信息盘点|方案推演|风险与自检|风险验证|结论|需求理解|方案设计)\*{0,2}\s*[：:]/
function thinkLines(text) {
  const lines = String(text || '').split('\n')
  const out = []
  const seen = new Set()
  for (const ln of lines) {
    const t = ln.trim()
    if (t === '') {
      if (out[out.length - 1] === '') continue
      out.push('')
      continue
    }
    // 重复行去重：推理模型常把同一句观点复述多遍（如三次"用户问深圳天气"），时间线只保留首次
    if (t.length >= 6 && seen.has(t)) continue
    if (t.length >= 6) seen.add(t)
    out.push(ln)
  }
  while (out.length && out[0] === '') out.shift()
  while (out.length && out[out.length - 1] === '') out.pop()
  return out
}
/** 时间线头部总用时：思考+工具累计；流式思考中实时读秒 */
function thinkTotalOf(m) {
  const live = m.id === streamingId.value && streaming.value
  if (live && m.thinkStart) return thinkSeconds(m) + 's'
  const tf = thinkFlowOf(m)
  if (!tf) return ''
  const s = (tf.totalMs / 1000).toFixed(1)
  return s === '0.0' ? '' : s + 's'
}
/** 折叠头部摘要：轮次 / 动作数 / 工具耗时 */
function thinkMetaOf(m) {
  const tf = thinkFlowOf(m)
  if (!tf) return ''
  const parts = []
  if (tf.rounds > 1) parts.push(tf.rounds + ' 轮')
  if (tf.actions) parts.push(tf.actions + ' 个动作')
  if (tf.toolMs >= 500) parts.push('含工具 ' + (tf.toolMs / 1000).toFixed(1) + 's')
  return parts.join(' · ')
}

// ---------- 时间线（截图流程式）：Agent 模式走完整轨道，纯问答走精简轨道 ----------
const TOOL_ROUND_CAP = 30
const isLiveMsg = (m) => m.id === streamingId.value && streaming.value
/** 是否 Agent 工作流（出现过工具动作）：决定轨道用完整版还是纯问答精简版 */
function tlIsAgent(m) {
  const tf = thinkFlowOf(m)
  return !!(tf && tf.actions > 0)
}
/** 已完成工具轮数（只统计真实工具轮，纯问答恒为 0 → 进度条自然隐藏） */
function tlRoundsDone(m) {
  if (isLiveMsg(m)) return m.toolRound || 0
  return (m.toolCallRounds || []).length
}
/** 「总结分析」节点显隐：仅 Agent 轨道显示；流式中进入生成阶段才出现，完成后恒显 */
function tlShowSummary(m) {
  if (!tlIsAgent(m)) return false
  if (!isLiveMsg(m)) return true
  return !!(m.thinkStart && thinkGenPhase(m))
}
/** 进度条宽度：流式中按 8 轮上限折算，完成后满格 */
function tlProgressWidth(m) {
  if (!isLiveMsg(m)) return '100%'
  return Math.min((tlRoundsDone(m) / TOOL_ROUND_CAP) * 100, 100) + '%'
}
/** 进度条颜色态：接近 8 轮上限转警示，完成转成功绿 */
function tlProgressClass(m) {
  if (!isLiveMsg(m)) return 'done'
  return tlRoundsDone(m) >= TOOL_ROUND_CAP - 2 ? 'warn' : ''
}
/** 按文件扩展名推断代码块语言标签 */
function codeLangOf(p) {
  const ext = String(p || '').split('.').pop().toLowerCase()
  const map = { html: 'html', htm: 'html', css: 'css', js: 'javascript', json: 'json', md: 'markdown', svg: 'xml', txt: 'text' }
  return map[ext] || ext || 'text'
}

// ---------- 代码卡片：转义 + 轻量 HTML 语法高亮（浅色，豆包同款观感） ----------
function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
/** 把 HTML 源码切分为 文本/标签 段，标签内再给 标签名/属性名/属性值/注释 上色；先转义再包 span，保证安全 */
function highlightHtml(src) {
  const segs = []
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\/?[a-zA-Z][^<>]*>/g
  let last = 0
  let m
  while ((m = re.exec(src))) {
    if (m.index > last) segs.push(['txt', src.slice(last, m.index)])
    segs.push(['tag', m[0]])
    last = m.index + m[0].length
  }
  if (last < src.length) segs.push(['txt', src.slice(last)])
  return segs
    .map(([type, s]) => {
      if (type === 'txt') return escHtml(s)
      if (/^<!--/.test(s)) return `<span class="tk-com">${escHtml(s)}</span>`
      if (/^<!/.test(s)) return `<span class="tk-doctype">${escHtml(s)}</span>`
      const tm = s.match(/^(<\/?)([a-zA-Z][\w:.-]*)([\s\S]*?)(\/?>?)$/)
      if (!tm) return escHtml(s)
      let html = `<span class="tk-punc">${escHtml(tm[1])}</span><span class="tk-tag">${escHtml(tm[2])}</span>`
      const attrs = tm[3]
      const are = /([\w:-]+)(\s*=\s*)("[^"]*"|'[^']*')|([\w:-]+)/g
      let al = 0
      let am
      while ((am = are.exec(attrs))) {
        if (am.index > al) html += escHtml(attrs.slice(al, am.index))
        if (am[1]) {
          html += `<span class="tk-attr">${escHtml(am[1])}</span><span class="tk-punc">${escHtml(am[2])}</span><span class="tk-str">${escHtml(am[3])}</span>`
        } else {
          html += `<span class="tk-attr">${escHtml(am[4])}</span>`
        }
        al = am.index + am[0].length
      }
      html += escHtml(attrs.slice(al)) + `<span class="tk-punc">${escHtml(tm[4])}</span>`
      return html
    })
    .join('')
}
/** 非高亮语言的兜底：纯转义输出 */
function highlightCode(src, lang) {
  const s = String(src || '')
  if (lang === 'html' || lang === 'xml') return highlightHtml(s)
  return escHtml(s)
}
async function copyCode(t) {
  const text = String(t.args && t.args.content || '')
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

// ---------- write_file 时光机回滚：结果里的 [backup] 行指向服务端写入前自动备份的旧内容 ----------
function backupOf(t) {
  const m = String((t && t.result) || '').match(/^\[backup\](.+)$/m)
  return m ? m[1].trim() : ''
}
async function restoreBackup(t) {
  const backup = backupOf(t)
  if (!backup || !t.args || !t.args.path) return
  try {
    const res = await fetch('/local/fs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'restore', path: t.args.path, backup }),
    })
    const r = await res.json()
    if (r.error) throw new Error(r.error)
    // 结果里的备份标记改为撤销回执（开头仍是"已写入"，结果详情折叠逻辑不受影响）
    t.result = String(t.result).replace(/^\[backup\].+$/m, '').trim() + '\n↺ 已撤销：文件已回滚到本次修改前'
    toast('已回滚：' + shortPath(t.args.path), 'ok')
  } catch (e) {
    toast('回滚失败：' + (e.message || e), 'err')
  }
}

// ---------- 产出物一键发布：AIFiles 文件 → 局域网 /share 链接 + 二维码 ----------
const shareOpen = ref(false)
const shareUrl = ref('')
const sharePath = ref('')
const shareQr = ref('')
async function openShare(path) {
  sharePath.value = path
  shareUrl.value = ''
  shareQr.value = ''
  shareOpen.value = true
  try {
    const res = await fetch('/local/laninfo')
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const info = await res.json()
    if (!info.ip) throw new Error('未检测到局域网 IP（本机无网络连接？）')
    shareUrl.value = `http://${info.ip}:${info.port}/share/${encodeURIComponent(path)}`
    // 二维码：用本地 qrcode 库生成（无需外网 API）
    const QR = await import('qrcode')
    shareQr.value = await QR.toDataURL(shareUrl.value, { width: 180, margin: 1 })
  } catch (e) {
    shareUrl.value = ''
    toast('获取分享信息失败：' + (e.message || e), 'err')
  }
}
async function copyShareUrl() {
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    toast('链接已复制', 'ok')
  } catch {
    toast('复制失败，请手动选择复制', 'err')
  }
}
/** 下载 write_file 写入的内容：Blob + a[download]，文件名取路径最后一段 */
function downloadCode(t) {
  const content = String(t.args && t.args.content || '')
  const path = String(t.args && t.args.path || '')
  const name = path.split(/[\\/]/).filter(Boolean).pop() || 'file.txt'
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function fmtArgs(args) {
  try {
    const s = JSON.stringify(args || {})
    return s.length > 120 ? s.slice(0, 120) + '…' : s
  } catch {
    return ''
  }
}
</script>
