<template>
  <div class="settings-view">
    <!-- 页头 -->
    <header class="settings-head">
      <h2>设置</h2>
      <p>配置模型服务与生成参数，所有数据仅保存在本机浏览器中，不会上传到任何服务器。</p>
    </header>

    <div class="settings-body">
    <div class="settings-cols">
      <div class="settings-col">
      <!-- 模型服务 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
          </span>
          <div class="set-card-title">
            <strong>模型服务</strong>
            <span>OpenAI 兼容接口，地址不含 /chat/completions</span>
          </div>
        </div>

        <div class="set-field">
          <label>常用服务商 <em>点击自动填充</em></label>
          <div class="provider-row">
            <button
              v-for="p in providers"
              :key="p.name"
              :class="['provider-chip', { active: state.settings.baseUrl === p.url }]"
              type="button"
              :title="p.url"
              @click="applyProvider(p)"
            >
              {{ p.name }}
            </button>
          </div>
        </div>

        <div class="set-field">
          <label>API 地址</label>
          <input class="input mono" v-model="state.settings.baseUrl" placeholder="https://api.openai.com/v1" spellcheck="false" />
          <div class="set-hint">不支持跨域的服务（如 SenseNova）可在地址前加本地代理 <code>/proxy?target=</code></div>
        </div>

        <div class="set-field">
          <label>API Key</label>
          <div class="key-wrap">
            <input class="input mono" :type="showKey ? 'text' : 'password'" v-model="state.settings.apiKey" placeholder="sk-..." spellcheck="false" />
            <button class="key-eye" type="button" :title="showKey ? '隐藏' : '显示'" @click="showKey = !showKey">
              <svg v-if="!showKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
            </button>
          </div>
          <div class="set-hint">Key 仅保存在本机 localStorage，不上传到任何服务器。</div>
        </div>

        <div class="set-field last">
          <label>模型</label>
          <input class="input mono" v-model="state.settings.model" list="model-list" placeholder="gpt-4o-mini" spellcheck="false" />
          <datalist id="model-list">
            <option value="gpt-4o-mini" />
            <option value="gpt-4o" />
            <option value="deepseek-chat" />
            <option value="moonshot-v1-8k" />
            <option value="qwen-plus" />
            <option value="glm-4-flash" />
          </datalist>
          <div class="set-hint">配置修改立即生效：下一次回复就会使用新配置。若在对话中途更换了模型，当前会话里会出现一条"模型配置已更新"的提示；历史回答中的旧模型名只是当时的记录，不会被回改。</div>
        </div>
      </section>

      <!-- 联网搜索服务 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>
          </span>
          <div class="set-card-title">
            <strong>联网搜索服务</strong>
            <span>web_search 工具的搜索源；内置引擎免费但易受反爬影响，配置 API 更稳定</span>
          </div>
        </div>
        <div class="set-field">
          <label>搜索服务</label>
          <select class="input" v-model="state.settings.searchProvider">
            <option value="builtin">内置免费（Bing / DuckDuckGo 网页抓取）</option>
            <option value="tavily">Tavily API</option>
            <option value="serper">Serper API（Google 结果）</option>
          </select>
        </div>
        <div class="set-field last">
          <label>搜索 API Key <em>内置引擎无需填写</em></label>
          <div class="key-wrap">
            <input class="input mono" :type="showSearchKey ? 'text' : 'password'" v-model="state.settings.searchApiKey" placeholder="tvly-... / serper key" spellcheck="false" />
            <button class="key-eye" type="button" :title="showSearchKey ? '隐藏' : '显示'" @click="showSearchKey = !showSearchKey">
              <svg v-if="!showSearchKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
            </button>
          </div>
          <div class="set-hint">请求经本地 /proxy 转发；API 调用失败时自动回退内置引擎。</div>
        </div>
      </section>

      <!-- 语音识别（语音输入） -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><line x1="12" y1="19" x2="12" y2="22" /></svg>
          </span>
          <div class="set-card-title">
            <strong>语音识别（语音输入）</strong>
            <span>OpenAI /audio/transcriptions 兼容接口；默认 SiliconFlow，SenseVoiceSmall 有免费额度</span>
          </div>
        </div>

        <div class="set-field">
          <label>识别服务地址</label>
          <input class="input mono" v-model="state.settings.sttBaseUrl" placeholder="https://api.siliconflow.cn/v1" spellcheck="false" />
          <div class="set-hint">地址只需到 /v1；请求经本地 /proxy 转发，无需服务支持跨域。</div>
        </div>

        <div class="set-field">
          <label>识别 API Key <em>与对话模型 Key 相互独立</em></label>
          <div class="key-wrap">
            <input class="input mono" :type="showSttKey ? 'text' : 'password'" v-model="state.settings.sttApiKey" placeholder="sk-..." spellcheck="false" />
            <button class="key-eye" type="button" :title="showSttKey ? '隐藏' : '显示'" @click="showSttKey = !showSttKey">
              <svg v-if="!showSttKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
            </button>
          </div>
          <div class="set-hint">推荐去 siliconflow.cn 注册（SenseVoiceSmall 免费），把 API Key 填到这里；留空则语音输入不可用。</div>
        </div>

        <div class="set-field last">
          <label>识别模型</label>
          <input class="input mono" v-model="state.settings.sttModel" list="stt-model-list" placeholder="FunAudioLLM/SenseVoiceSmall" spellcheck="false" />
          <datalist id="stt-model-list">
            <option value="FunAudioLLM/SenseVoiceSmall" />
            <option value="fun-audio-asr" />
          </datalist>
        </div>
      </section>

      <!-- 图像生成（文生图工具） -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></svg>
          </span>
          <div class="set-card-title">
            <strong>图像生成（文生图）</strong>
            <span>对话里说"画一张…"时由 generate_image 工具调用；OpenAI /images/generations 兼容接口</span>
          </div>
        </div>

        <div class="set-field">
          <label>生图服务地址</label>
          <input class="input mono" v-model="state.settings.imgBaseUrl" placeholder="https://token.sensenova.cn/v1" spellcheck="false" />
          <div class="set-hint">地址只需到 /v1；请求经本地 /proxy 转发，无需服务支持跨域。</div>
        </div>

        <div class="set-field">
          <label>生图 API Key <em>留空复用上方对话模型的 Key</em></label>
          <div class="key-wrap">
            <input class="input mono" :type="showImgKey ? 'text' : 'password'" v-model="state.settings.imgApiKey" placeholder="留空 = 使用对话模型 Key" spellcheck="false" />
            <button class="key-eye" type="button" :title="showImgKey ? '隐藏' : '显示'" @click="showImgKey = !showImgKey">
              <svg v-if="!showImgKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
            </button>
          </div>
          <div class="set-hint">默认 sensenova-u1.6-lite（商汤日日新）；换其它服务商时填对应地址与 Key。</div>
        </div>

        <div class="set-field last">
          <label>生图模型</label>
          <input class="input mono" v-model="state.settings.imgModel" list="img-model-list" placeholder="sensenova-u1.6-lite" spellcheck="false" />
          <datalist id="img-model-list">
            <option value="sensenova-u1.6-lite" />
            <option value="sensenova-u1.6" />
          </datalist>
        </div>
      </section>
      </div>
      <div class="settings-col">
      <!-- 生成与能力 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </span>
          <div class="set-card-title">
            <strong>生成与能力</strong>
            <span>控制回复风格与 Agent 工具调用</span>
          </div>
        </div>

        <div class="set-field last">
          <label>温度 <em>创造性</em></label>
          <div class="temp-row">
            <span class="temp-tag">精确</span>
            <input class="temp-slider" type="range" min="0" max="1" step="0.1" v-model.number="state.settings.temperature" :style="tempStyle" />
            <span class="temp-tag">创造</span>
            <span class="temp-value">{{ state.settings.temperature }}</span>
          </div>
        </div>

        <div class="agent-row" @click="state.settings.enableTools = !state.settings.enableTools">
          <span class="switch" :class="{ on: state.settings.enableTools }"></span>
          <div class="agent-text">
            <strong>允许 AI 调用本地工具（Agent 模式）</strong>
            <span>开启后模型可执行文件读写、命令执行等本地操作完成任务</span>
          </div>
        </div>

        <div class="agent-row" @click="state.settings.debugMode = !state.settings.debugMode">
          <span class="switch" :class="{ on: state.settings.debugMode }"></span>
          <div class="agent-text">
            <strong>开发者调试面板</strong>
            <span>开启后显示模型原始推理文本与完整工具返回；默认只展示业务流程摘要</span>
          </div>
        </div>

        <div class="agent-row last" @click="state.settings.confirmRisky = !state.settings.confirmRisky">
          <span class="switch" :class="{ on: state.settings.confirmRisky }"></span>
          <div class="agent-text">
            <strong>发送前确认敏感操作</strong>
            <span>消息疑似包含删除 / 清空 / 格式化等危险指令时，发送前先弹窗确认，防止手滑</span>
          </div>
        </div>
      </section>

      <!-- 自定义快捷指令 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-6-6-6" /><path d="M12 19h8" /></svg>
          </span>
          <div class="set-card-title">
            <strong>自定义快捷指令</strong>
            <span>在输入框输入 / 触发，与内置指令一起显示；指令名建议用英文或拼音</span>
          </div>
        </div>
        <div v-for="(c, i) in state.settings.customCommands" :key="i" class="cmd-row">
          <input class="input mono cmd-cmd" v-model="c.cmd" placeholder="/指令名" spellcheck="false" />
          <input class="input cmd-tpl" v-model="c.tpl" placeholder="消息模板，如：请把以下内容整理成表格……" />
          <button class="cmd-del" type="button" title="删除该指令" @click="state.settings.customCommands.splice(i, 1)">✕</button>
        </div>
        <div v-if="!state.settings.customCommands.length" class="set-hint">还没有自定义指令。添加一条后，在输入框输入 / 即可看到。</div>
        <button class="btn btn-sm cmd-add" type="button" @click="addCmd">＋ 添加指令</button>
      </section>

      <!-- MCP 服务器 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
          </span>
          <div class="set-card-title">
            <strong>MCP 服务器</strong>
            <span>接入 Model Context Protocol 服务器（Streamable HTTP），连接后其工具自动注册为 Agent 可调用工具</span>
          </div>
        </div>
        <div v-for="(s, i) in state.settings.mcpServers" :key="i" class="mcp-row">
          <div class="cmd-row">
            <span class="switch" :class="{ on: s.enabled }" :title="s.enabled ? '点击停用' : '点击启用'" @click="s.enabled = !s.enabled"></span>
            <input class="input mono cmd-cmd" v-model="s.name" placeholder="名称，如 filesystem" spellcheck="false" />
            <input class="input mono cmd-tpl" v-model="s.url" placeholder="https://example.com/mcp" spellcheck="false" />
            <button class="cmd-del" type="button" title="重新连接" @click="refreshServer(s)">↻</button>
            <button class="cmd-del" type="button" title="删除该服务器" @click="state.settings.mcpServers.splice(i, 1)">✕</button>
          </div>
          <div class="set-hint mcp-status">
            <template v-if="!s.enabled">未启用</template>
            <template v-else-if="mcpState.servers[s.url] && mcpState.servers[s.url].status === 'loading'">连接中…</template>
            <template v-else-if="mcpState.servers[s.url] && mcpState.servers[s.url].status === 'ready'">已连接，发现 {{ mcpState.servers[s.url].tools.length }} 个工具</template>
            <template v-else-if="mcpState.servers[s.url] && mcpState.servers[s.url].status === 'error'">
              <span class="mcp-err">连接失败：{{ mcpState.servers[s.url].error }}</span>
            </template>
            <template v-else>等待连接</template>
          </div>
        </div>
        <div v-if="!state.settings.mcpServers.length" class="set-hint">还没有 MCP 服务器。添加后填好 URL 并启用即可自动连接。</div>
        <div style="display: flex; gap: 8px; margin-top: 8px">
          <button class="btn btn-sm cmd-add" type="button" @click="addMcpServer">＋ 添加服务器</button>
          <button v-if="state.settings.mcpServers.length" class="btn btn-sm" type="button" @click="refreshAllMcp">全部重连</button>
        </div>
      </section>

      <!-- 自定义 HTTP 工具（工具市场雏形） -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
          </span>
          <div class="set-card-title">
            <strong>自定义 HTTP 工具</strong>
            <span>填好接口信息即注册为 Agent 可调用的工具；请求经本地 /proxy 转发，URL 模板用 <code v-pre>{{参数名}}</code> 占位</span>
          </div>
        </div>

        <details v-for="(tool, i) in state.settings.httpTools" :key="i" class="http-tool">
          <summary>
            <span class="http-tool-name">{{ tool.name || '未命名工具' }}</span>
            <span class="http-tool-method" :class="(tool.method || 'GET').toLowerCase()">{{ tool.method || 'GET' }}</span>
            <span class="http-tool-url">{{ tool.url }}</span>
          </summary>
          <div class="http-tool-body">
            <div class="http-grid">
              <div class="set-field">
                <label>工具名（英文标识）</label>
                <input class="input mono" v-model="tool.name" placeholder="weather" spellcheck="false" />
              </div>
              <div class="set-field">
                <label>请求方法</label>
                <select class="input" v-model="tool.method">
                  <option>GET</option>
                  <option>POST</option>
                  <option>PUT</option>
                  <option>PATCH</option>
                  <option>DELETE</option>
                </select>
              </div>
            </div>
            <div class="set-field">
              <label>给模型的描述（什么时候该调用它）</label>
              <input class="input" v-model="tool.desc" placeholder="查询指定城市的实时天气" spellcheck="false" />
            </div>
            <div class="set-field">
              <label>URL 模板</label>
              <input class="input mono" v-model="tool.url" placeholder="https://api.example.com/weather?city={{city}}&key=xxx" spellcheck="false" />
            </div>
            <div class="set-field">
              <label>参数（每行：名称|说明|必填）</label>
              <textarea class="textarea" rows="2" v-model="tool.params" placeholder="city|城市中文名|必填" spellcheck="false"></textarea>
            </div>
            <div class="set-field">
              <label>请求头（每行：Key: Value，可留空）</label>
              <textarea class="textarea" rows="2" v-model="tool.headers" placeholder="Authorization: Bearer sk-..." spellcheck="false"></textarea>
            </div>
            <div class="set-field" v-if="!['GET', 'HEAD', 'DELETE'].includes(tool.method || 'GET')">
              <label>请求体模板（JSON 字符串值需自带引号）</label>
              <textarea class="textarea" rows="3" v-model="tool.body" placeholder='{"city": "{{city}}"}' spellcheck="false"></textarea>
            </div>
            <button class="btn btn-sm btn-danger" type="button" @click="state.settings.httpTools.splice(i, 1)">删除此工具</button>
          </div>
        </details>
        <div v-if="!state.settings.httpTools.length" class="set-hint">还没有自定义工具。示例：名称 weather、GET、URL https://wttr.in/<code v-pre>{{city}}</code>?format=j1、参数 city|城市名|必填，添加后对话里问天气就会自动调用。</div>
        <button class="btn btn-sm cmd-add" type="button" @click="addHttpTool">＋ 添加工具</button>
      </section>
      </div>
    </div>

      <!-- 模型清单：输入区模型切换下拉的可选项 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
          </span>
          <div class="set-card-title">
            <strong>模型清单</strong>
            <span>输入区 🤖 菜单里可快速切换的模型；每个模型可配独立的服务地址与 Key</span>
          </div>
        </div>
        <div class="preset-head" aria-hidden="true">
          <span>模型名</span><span>API 地址（留空跟随上方）</span><span>API Key（留空跟随上方）</span><span></span>
        </div>
        <div v-for="(p, i) in state.settings.modelPresets" :key="i" class="preset-row">
          <input class="input mono" v-model="p.model" placeholder="模型名，如 glm-4-flash" spellcheck="false" />
          <input class="input mono" v-model="p.baseUrl" placeholder="https://api.deepseek.com/v1（留空跟随上方）" spellcheck="false" />
          <input class="input mono preset-key" type="password" v-model="p.apiKey" placeholder="sk-..." spellcheck="false" />
          <button class="cmd-del" type="button" title="从清单移除" @click="state.settings.modelPresets.splice(i, 1)">✕</button>
        </div>
        <div v-if="!state.settings.modelPresets.length" class="set-hint">清单已清空：输入区 🤖 菜单仍可手输任意模型名（跟随上方全局配置），只是不再展示预设列表。</div>
        <button class="btn btn-sm cmd-add" type="button" @click="addPreset">＋ 添加模型</button>
        <div class="set-hint preset-tip">提示：地址/Key 留空的模型使用上方「模型服务」的全局配置；为其它服务商的模型填上对应的地址与 Key 后，在输入区即可直接切换，不再报认证错误。</div>
      </section>

      <!-- 工具调用统计 -->
      <section class="card set-card">
        <div class="set-card-head">
          <span class="set-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="20" x2="4" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="20" y1="20" x2="20" y2="14"/></svg>
          </span>
          <div class="set-card-title">
            <strong>工具调用统计</strong>
            <span>按工具统计调用次数、成功率与平均耗时（本地记录，可随时重置）</span>
          </div>
        </div>
        <div v-if="metricsSummary().calls" class="metrics-wrap">
          <div class="metrics-summary">
            共 {{ metricsSummary().calls }} 次调用 · 成功 {{ metricsSummary().ok }} · 失败 {{ metricsSummary().fail }} · 平均 {{ (metricsSummary().avgMs / 1000).toFixed(2) }}s
          </div>
          <table class="metrics-table">
            <thead>
              <tr><th>工具</th><th>调用</th><th>成功</th><th>失败</th><th>平均耗时</th><th>最长</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in metricsRows" :key="row.name">
                <td class="mono">{{ row.name }}</td>
                <td>{{ row.calls }}</td>
                <td class="mcp-ok">{{ row.ok }}</td>
                <td :class="{ 'mcp-err': row.fail > 0 }">{{ row.fail }}</td>
                <td>{{ row.avg }}</td>
                <td>{{ row.max }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="set-hint">暂无工具调用记录，去对话里使用工具后这里会出现统计数据。</div>
        <button class="btn btn-sm cmd-add" type="button" :disabled="!metricsSummary().calls" @click="resetMetrics">重置统计</button>
      </section>

      <!-- 操作与状态 -->
      <div class="settings-actions">
        <button class="btn btn-primary" @click="saved = true; setTimeout(() => saved = false, 1500)">
          {{ saved ? '✓ 已自动保存' : '保存' }}
        </button>
        <button class="btn" :disabled="testing" @click="test">
          <span v-if="testing" class="spinner"></span>
          {{ testing ? '测试中…' : '测试连通性' }}
        </button>
      </div>

      <div v-if="result" :class="['settings-result', result.ok ? 'ok' : 'err']">
        {{ result.text }}
      </div>

      <!-- 说明卡 -->
      <div class="set-note">
        <div class="set-note-title">关于浏览器直连（CORS）</div>
        浏览器直连要求 API 服务支持跨域。若 API 不支持（如 SenseNova），在地址前加本地代理
        <code>/proxy?target=</code> + 完整地址，例如 SenseNova 填：<code>/proxy?target=https://token.sensenova.cn/v1</code>（仅 dev 模式可用；地址只需到 /v1，工具会自动拼接 /chat/completions）。
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { state } from '../store/app.js'
import { chatOnce, normalizeBase } from '../lib/llm.js'
import { mcpState, refreshMcpServer, syncMcpServers } from '../lib/mcp.js'
import { metrics, resetMetrics, metricsSummary } from '../lib/metrics.js'

const testing = ref(false)
const result = ref(null)
const saved = ref(false)
const showKey = ref(false)
const showSttKey = ref(false)
const showImgKey = ref(false)
const showSearchKey = ref(false)

// 工具调用统计行：按调用次数降序
const metricsRows = computed(() =>
  Object.entries(metrics)
    .map(([name, e]) => ({
      name,
      calls: e.calls || 0,
      ok: e.ok || 0,
      fail: e.fail || 0,
      avg: e.calls ? (e.totalMs / e.calls / 1000).toFixed(2) + 's' : '-',
      max: ((e.maxMs || 0) / 1000).toFixed(2) + 's',
    }))
    .sort((a, b) => b.calls - a.calls)
)

function addMcpServer() {
  state.settings.mcpServers.push({ name: '', url: '', headers: '', enabled: true })
}
// 设置页修改 MCP 配置（启用/停用/URL 变化）时自动重连
watch(
  () => JSON.stringify(state.settings.mcpServers || []),
  () => syncMcpServers(state.settings.mcpServers),
  { immediate: true }
)
function refreshServer(s) {
  if (s && s.url) refreshMcpServer(s)
}
function refreshAllMcp() {
  for (const s of state.settings.mcpServers || []) if (s && s.url) refreshMcpServer(s)
  syncMcpServers(state.settings.mcpServers)
}

const providers = [
  { name: 'OpenAI', url: 'https://api.openai.com/v1' },
  { name: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
  { name: 'Moonshot', url: 'https://api.moonshot.cn/v1' },
  { name: '阿里通义', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { name: 'SenseNova·代理', url: '/proxy?target=https://token.sensenova.cn/v1' },
]

function applyProvider(p) {
  state.settings.baseUrl = p.url
}

// 添加一条自定义快捷指令（cmd 缺省自动补 / 前缀，用户可自行改名）
function addCmd() {
  state.settings.customCommands.push({ cmd: '/cmd' + (state.settings.customCommands.length + 1), tpl: '' })
}

// 自定义 HTTP 工具：添加一个空白工具（GET 起步，URL/参数待填）
function addHttpTool() {
  state.settings.httpTools.push({ name: '', desc: '', method: 'GET', url: '', params: '', headers: '', body: '' })
}

// 模型清单：添加一行空模型配置（地址/Key 留空 = 跟随全局）
function addPreset() {
  state.settings.modelPresets.push({ model: '', baseUrl: '', apiKey: '' })
}

// 温度滑杆：按当前值百分比填充渐变轨道
const tempStyle = computed(() => {
  const pct = (Number(state.settings.temperature) || 0) * 100
  return {
    background: `linear-gradient(90deg, var(--accent) 0%, var(--accent-2) ${pct}%, #e3e6f0 ${pct}%)`,
  }
})

async function test() {
  testing.value = true
  result.value = null
  try {
    const reply = await chatOnce({
      baseUrl: state.settings.baseUrl,
      apiKey: state.settings.apiKey,
      model: state.settings.model,
      prompt: '请只回复：连接成功',
    })
    result.value = { ok: true, text: '✓ 连接成功，模型回复：' + reply }
  } catch (e) {
    const hint = String(e.message || e).includes('Failed to fetch')
      ? '（可能是网络不通、地址错误，或该 API 不支持浏览器跨域直连）'
      : ''
    result.value = { ok: false, text: '✕ 连接失败：' + (e.message || e) + ' ' + hint }
  } finally {
    testing.value = false
  }
}
</script>
