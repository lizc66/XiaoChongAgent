<template>
  <div class="skills-view">
    <!-- 编辑器 -->
    <div v-if="editing" class="card skill-editor">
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
        <textarea class="textarea" rows="6" v-model="editing.prompt" placeholder="写清楚 AI 应扮演的角色、遵循的规则和输出格式…"></textarea>
      </div>
      <div style="display: flex; gap: 10px">
        <button class="btn btn-primary" :disabled="!editing.name.trim() || !editing.prompt.trim()" @click="save">保存</button>
        <button class="btn" @click="editing = null">取消</button>
      </div>
    </div>

    <!-- 列表 -->
    <div class="skills-head">
      <h2>🧩 技能插件（{{ state.skills.length }}）</h2>
      <div class="ops">
        <button class="btn btn-sm" @click="exportSkills">导出</button>
        <button class="btn btn-sm" @click="$refs.fileInput.click()">导入</button>
        <input ref="fileInput" type="file" accept=".json" style="display: none" @change="importSkills" />
        <button v-if="!editing" class="btn btn-primary btn-sm" @click="startNew">＋ 新建技能</button>
      </div>
    </div>

    <div class="skills-grid">
      <div v-for="s in state.skills" :key="s.id" :class="['card', 'skill-card', { enabled: s.enabled }]">
        <div class="skill-card-head">
          <h3>{{ s.name }}</h3>
          <span class="switch" :class="{ on: s.enabled }" :title="s.enabled ? '点击停用' : '点击启用'" @click="s.enabled = !s.enabled"></span>
        </div>
        <div class="skill-desc">{{ s.description || '（无描述）' }}</div>
        <div class="skill-prompt">{{ s.prompt }}</div>
        <div class="skill-ops">
          <button class="btn btn-sm" @click="edit(s)">编辑</button>
          <button class="btn btn-sm btn-danger" @click="del(s)">删除</button>
        </div>
      </div>
    </div>
    <div v-if="!state.skills.length" class="empty-state" style="padding: 60px 0">
      <div class="empty-icon">🧩</div>
      <div>还没有技能，点击右上角「新建技能」创建</div>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { state } from '../store/app.js'
import { uid } from '../lib/storage.js'
import { confirmDialog, toast } from '../lib/dialog.js'

const editing = ref(null)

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
