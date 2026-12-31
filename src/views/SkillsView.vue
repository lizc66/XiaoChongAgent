<template>
  <div class="skills-view">
    <div class="skills-inner">
      <header class="skills-hero">
        <div class="skills-hero-icon">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
          </svg>
        </div>
        <div class="skills-hero-text">
          <h2>技能插件</h2>
          <p>把常用角色与规则保存为可复用的提示词，启用后自动注入对话的 System 提示</p>
        </div>
        <div class="skills-hero-actions">
          <button class="btn btn-sm" title="导出技能为 JSON 文件" @click="exportSkills">导出</button>
          <button class="btn btn-sm" title="从 JSON 文件导入技能" @click="$refs.fileInput.click()">导入</button>
          <input ref="fileInput" type="file" accept=".json" style="display: none" @change="importSkills" />
          <button class="btn btn-primary btn-sm" @click="startNew">＋ 新建技能</button>
        </div>
      </header>

      <div class="skills-stats">
        <span class="stat-pill">全部 <b>{{ state.skills.length }}</b></span>
        <span class="stat-pill on">已启用 <b>{{ enabledCount }}</b></span>
        <span class="skills-stats-hint">已启用的技能会出现在输入区「技能」面板中，并随对话注入提示词</span>
      </div>

      <div class="skills-grid">
        <article
          v-for="(s, i) in state.skills"
          :key="s.id"
          :class="['card', 'skill-card', { enabled: s.enabled }]"
          :style="{ animationDelay: i * 45 + 'ms' }"
        >
          <div class="skill-card-top">
            <div class="skill-avatar">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
              </svg>
            </div>
            <div class="skill-title">
              <h3>{{ s.name }}</h3>
              <div class="skill-desc">{{ s.description || '（无描述）' }}</div>
            </div>
            <span class="switch" :class="{ on: s.enabled }" :title="s.enabled ? '点击停用' : '点击启用'" @click="s.enabled = !s.enabled"></span>
          </div>
          <div class="skill-prompt">
            <span class="skill-prompt-tag">PROMPT</span>
            {{ s.prompt }}
          </div>
          <div class="skill-card-foot">
            <span :class="['skill-status', { on: s.enabled }]"><i></i>{{ s.enabled ? '已启用' : '未启用' }}</span>
            <div class="skill-ops">
              <button class="skill-op-btn" @click="edit(s)">编辑</button>
              <button class="skill-op-btn danger" @click="del(s)">删除</button>
            </div>
          </div>
        </article>
      </div>

      <div v-if="!state.skills.length" class="empty-state skills-empty">
        <div class="empty-icon">🧩</div>
        <div>还没有技能，点击右上角「新建技能」创建</div>
      </div>
    </div>

    <!-- 编辑弹窗 -->
    <transition name="dlg">
      <div v-if="editing" class="skill-modal-mask" @click.self="editing = null">
        <div class="skill-modal card">
          <div class="skill-modal-head">
            <div>
              <h3>{{ editing.id ? '编辑技能' : '新建技能' }}</h3>
              <p>启用后会注入对话的 System 提示，描述这个技能的角色与规则</p>
            </div>
            <button class="side-del" title="关闭" @click="editing = null">✕</button>
          </div>
          <div class="row">
            <div class="field">
              <label>技能名称</label>
              <input class="input" v-model="editing.name" placeholder="如：SEO 文案助手" />
            </div>
            <div class="field">
              <label>一句话描述</label>
              <input class="input" v-model="editing.description" placeholder="这个技能做什么" />
            </div>
          </div>
          <div class="field">
            <label>提示词内容（启用后会注入对话的 System 提示）</label>
            <textarea class="textarea" rows="7" v-model="editing.prompt" placeholder="写清楚 AI 应扮演的角色、遵循的规则和输出格式…"></textarea>
          </div>
          <div class="skill-modal-foot">
            <button class="btn" @click="editing = null">取消</button>
            <button class="btn btn-primary" :disabled="!editing.name.trim() || !editing.prompt.trim()" @click="save">保存</button>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { state } from '../store/app.js'
import { uid } from '../lib/storage.js'
import { confirmDialog, toast } from '../lib/dialog.js'

const editing = ref(null)
const enabledCount = computed(() => state.skills.filter((s) => s.enabled).length)

function startNew() {
  editing.value = { id: '', name: '', description: '', prompt: '', enabled: false }
}
function edit(s) {
  editing.value = { ...s }
}
function save() {
  if (editing.value.id) {
    const target = state.skills.find((x) => x.id === editing.value.id)
    if (target) Object.assign(target, editing.value)
  } else {
    state.skills.push({ ...editing.value, id: uid() })
  }
  editing.value = null
}
async function del(s) {
  if (!(await confirmDialog({ title: '删除技能', message: `「${s.name}」将被移除。如需找回，可重新导入。`, confirmText: '删除' }))) return
  const i = state.skills.findIndex((x) => x.id === s.id)
  state.skills.splice(i, 1)
}

function exportSkills() {
  const blob = new Blob([JSON.stringify(state.skills, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'ai-workbench-skills.json'
  a.click()
  URL.revokeObjectURL(a.href)
}
async function importSkills(e) {
  const file = e.target.files[0]
  if (!file) return
  try {
    const arr = JSON.parse(await file.text())
    if (!Array.isArray(arr)) throw new Error('not array')
    let count = 0
    for (const s of arr) {
      if (s && s.name && s.prompt) {
        state.skills.push({ id: uid(), name: s.name, description: s.description || '', prompt: s.prompt, enabled: false })
        count++
      }
    }
    toast(`成功导入 ${count} 个技能（默认为停用状态）`, 'ok')
  } catch {
    toast('导入失败：请选择包含技能数组的 JSON 文件', 'err')
  }
  e.target.value = ''
}
</script>
