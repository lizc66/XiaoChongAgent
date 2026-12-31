<template>
  <div class="flow-view">
    <div class="flow-inner">
      <template v-if="wf">
        <header class="flow-header">
          <div class="flow-hero-icon">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
              <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
            </svg>
          </div>
          <input class="input flow-name" v-model="wf.name" placeholder="操作流名称" />
          <div class="flow-header-ops">
            <button class="btn btn-sm" @click="showTpl = true">⧉ 模板库</button>
            <button class="btn btn-sm btn-primary" :disabled="running" @click="run">
              {{ running ? '运行中…' : '▶ 运行操作流' }}
            </button>
            <button v-if="running" class="btn btn-sm btn-danger" @click="stopRun">停止</button>
          </div>
        </header>

        <div class="flow-meta">
          <span class="stat-pill">{{ wf.steps.length }} 个步骤</span>
          <span v-if="wf.schedule && wf.schedule.enabled" class="stat-pill on">⏰ 每天 {{ wf.schedule.time }} 自动运行</span>
          <span class="flow-meta-hint">按顺序执行，每步的输出可作为后续步骤的变量</span>
        </div>

        <section class="card flow-input-card">
          <div class="field">
            <label>运行输入（步骤中用 <code v-pre>{{输入}}</code> 引用）</label>
            <textarea class="textarea" rows="3" v-model="wf.input" placeholder="本次运行要处理的原始内容，如一篇文章、一段需求描述…"></textarea>
          </div>
          <div class="var-help">
            <span class="var-help-title">💡 变量用法</span>
            <span class="var-chip"><code v-pre>{{输入}}</code> 本次运行输入</span>
            <span class="var-chip"><code v-pre>{{上一步输出}}</code> 上一步结果</span>
            <span class="var-chip"><code v-pre>{{步骤名}}</code> 指定步骤的结果</span>
          </div>
        </section>

        <!-- 定时运行：每天到达设定时间自动执行（浏览器应用需保持打开） -->
        <div v-if="wf.schedule" class="wf-schedule card">
          <label class="sched-toggle">
            <input type="checkbox" v-model="wf.schedule.enabled" />
            <span>⏰ 定时运行（每天）</span>
          </label>
          <input v-if="wf.schedule.enabled" type="time" v-model="wf.schedule.time" class="input sched-time" title="每天到达该时间自动运行" />
          <span v-if="wf.schedule.enabled" class="sched-hint">应用需保持打开；当天已运行过不会重复触发</span>
          <span v-if="wf.lastRunAt" :class="['sched-last', wf.lastRunOk ? 'ok' : 'err']">
            上次{{ wf.lastRunAuto ? '自动' : '手动' }}运行 {{ fmtLast(wf.lastRunAt) }} {{ wf.lastRunOk ? '✓' : '✗' }}
          </span>
        </div>

        <div class="flow-section-title">
          <span>步骤流程</span>
          <em>{{ wf.steps.length }} 步</em>
        </div>

        <div class="flow-steps">
          <div v-for="(step, i) in wf.steps" :key="step.id" class="card step-card">
            <div class="step-rail">
              <div class="step-index">{{ i + 1 }}</div>
              <div v-if="i < wf.steps.length - 1" class="step-line"></div>
            </div>
            <div class="step-body">
              <div class="step-head">
                <input class="input step-name" v-model="step.name" placeholder="步骤名" />
                <div class="step-ops">
                  <button class="step-icon-btn" title="上移" :disabled="i === 0" @click="move(i, -1)">↑</button>
                  <button class="step-icon-btn" title="下移" :disabled="i === wf.steps.length - 1" @click="move(i, 1)">↓</button>
                  <button class="step-icon-btn danger" title="删除步骤" @click="removeStep(i)">删除</button>
                </div>
              </div>
              <textarea class="textarea step-textarea" rows="3" v-model="step.prompt" placeholder="这一步的提示词，可引用变量"></textarea>
            </div>
          </div>
        </div>
        <button class="btn flow-add-step" @click="addStep">＋ 添加步骤</button>

        <div v-if="runSteps.length" class="run-panel">
          <div class="run-panel-head">
            <h3>运行结果</h3>
            <span class="run-panel-meta">
              {{ running ? '执行中…' : runSteps.every((r) => r.status === 'done') ? '全部完成' : '存在失败步骤' }}
            </span>
          </div>
          <div v-for="(r, i) in runSteps" :key="i" class="card run-step">
            <div class="run-step-head">
              <span class="dot" :class="r.status"></span>
              <span class="run-step-name">{{ r.name }}</span>
              <span class="run-step-status">
                {{ r.status === 'running' ? '执行中…' : r.status === 'done' ? '完成' : r.status === 'pending' ? '等待中' : '失败' }}
              </span>
            </div>
            <div v-if="r.error" class="run-error">{{ r.error }}</div>
            <div v-if="r.output" class="run-output md" v-html="renderMarkdown(r.output)"></div>
          </div>
        </div>
      </template>

      <div v-else class="empty-state flow-empty">
        <div class="flow-empty-icon">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
            <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
          </svg>
        </div>
        <h3 class="flow-empty-title">把重复的 AI 任务变成可复用的操作流</h3>
        <p class="flow-empty-sub">多步提示词串联、变量自动传递，也可以设定每天定时运行</p>
        <button class="btn btn-primary" @click="newWorkflow()">＋ 新建空白操作流</button>
        <div class="tpl-hint">或从成熟模板一键开始 ↓</div>
        <div class="tpl-grid">
          <button v-for="t in FLOW_TEMPLATES" :key="t.id" class="tpl-card" @click="newWorkflow(t)">
            <span class="tpl-icon">{{ t.icon }}</span>
            <span class="tpl-name">{{ t.name }}</span>
            <span class="tpl-desc">{{ t.desc }}</span>
            <span class="tpl-meta">{{ t.steps.length }} 个步骤</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 模板库弹窗：随时从模板新建操作流（不影响当前编辑的流） -->
    <transition name="dlg">
      <div v-if="showTpl" class="tpl-modal-mask" @click.self="showTpl = false">
        <div class="tpl-modal">
          <div class="tpl-modal-head">
            <div>
              <span>模板库</span>
              <p>{{ FLOW_TEMPLATES.length }} 个成熟操作流，点击即新建为独立操作流</p>
            </div>
            <button class="side-del" @click="showTpl = false">✕</button>
          </div>
          <div class="tpl-grid">
            <button v-for="t in FLOW_TEMPLATES" :key="t.id" class="tpl-card" @click="createFromTpl(t)">
              <span class="tpl-icon">{{ t.icon }}</span>
              <span class="tpl-name">{{ t.name }}</span>
              <span class="tpl-desc">{{ t.desc }}</span>
              <span class="tpl-meta">{{ t.steps.length }} 个步骤 · 新建为独立操作流</span>
            </button>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { state, newWorkflow } from '../store/app.js'
import { runWorkflow } from '../lib/flowRunner.js'
import { renderMarkdown } from '../lib/md.js'
import { uid } from '../lib/storage.js'
import { FLOW_TEMPLATES } from '../lib/flowTemplates.js'

const wf = computed(() => state.workflows.find((w) => w.id === state.activeWorkflowId))
const running = ref(false)
const runSteps = ref([])
const showTpl = ref(false)
let aborter = null

function createFromTpl(t) {
  newWorkflow(t)
  showTpl.value = false
}

onMounted(() => {
  if (!wf.value && state.workflows.length) state.activeWorkflowId = state.workflows[0].id
})
watch(
  () => state.activeWorkflowId,
  () => {
    runSteps.value = []
  }
)

function addStep() {
  wf.value.steps.push({ id: uid(), name: `第${wf.value.steps.length + 1}步`, prompt: '' })
}
function removeStep(i) {
  wf.value.steps.splice(i, 1)
}
function move(i, dir) {
  const arr = wf.value.steps
  const j = i + dir
  if (j < 0 || j >= arr.length) return
  ;[arr[i], arr[j]] = [arr[j], arr[i]]
}

async function run() {
  if (running.value || !wf.value) return
  if (!wf.value.steps.length) return
  running.value = true
  aborter = new AbortController()
  runSteps.value = wf.value.steps.map((s) => ({ name: s.name, status: 'pending', output: '', error: '' }))
  const flow = wf.value
  try {
    // 手动运行与定时运行共用 flowRunner 引擎；回调把引擎的 results 同步到本视图的 runSteps
    await runWorkflow(flow, {
      signal: aborter.signal,
      onStepStart: (r, results) => {
        runSteps.value = results.map((x) => ({ ...x }))
      },
      onDelta: (r, full) => {
        const hit = runSteps.value.find((x) => x.name === r.name)
        if (hit) hit.output = full
      },
      onDone: (results) => {
        runSteps.value = results.map((x) => ({ ...x }))
        // 记录最近一次手动运行（定时器用它判断"今天已运行过"，避免同一天重复触发）
        const last = results[results.length - 1]
        flow.lastRunAt = new Date().toISOString()
        flow.lastRunOk = !!last && last.status === 'done'
        flow.lastRunAuto = false
      },
    })
  } finally {
    running.value = false
    aborter = null
  }
}

function fmtLast(iso) {
  try {
    const d = new Date(iso)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  } catch {
    return ''
  }
}

function stopRun() {
  if (aborter) aborter.abort()
}
</script>
