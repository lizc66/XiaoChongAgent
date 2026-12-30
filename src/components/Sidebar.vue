<template>
  <aside class="sidebar">
    <!-- 对话列表 -->
    <template v-if="state.activeView === 'chat'">
      <div class="side-head">
        <button class="side-new" @click="newConversation">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
          新建对话
        </button>
      </div>
      <div class="side-list">
        <div
          v-for="c in state.conversations"
          :key="c.id"
          :class="['side-item', { active: c.id === state.activeConversationId }]"
          @click="state.activeConversationId = c.id"
          @dblclick="renameConversation(c)"
        >
          <svg class="side-ico" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
          <span class="side-title">{{ c.title }}</span>
          <button class="side-del" title="删除对话" @click.stop="delConversation(c)">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <div v-if="!state.conversations.length" class="side-info">还没有对话<br />点击上方按钮开始</div>
      </div>
    </template>

    <!-- 操作流列表 -->
    <template v-else-if="state.activeView === 'workflow'">
      <div class="side-head">
        <button class="side-new" @click="newWorkflow">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
          新建操作流
        </button>
      </div>
      <div class="side-list">
        <div
          v-for="w in state.workflows"
          :key="w.id"
          :class="['side-item', { active: w.id === state.activeWorkflowId }]"
          @click="state.activeWorkflowId = w.id"
          @dblclick="renameWorkflow(w)"
        >
          <svg class="side-ico" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
            <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
          </svg>
          <span class="side-title">{{ w.name }}</span>
          <button class="side-del" title="删除操作流" @click.stop="delWorkflow(w)">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <div v-if="!state.workflows.length" class="side-info">还没有操作流<br />点击上方按钮创建</div>
      </div>
    </template>

    <!-- 其他视图 -->
    <template v-else>
      <div class="side-info">
        <template v-if="state.activeView === 'skills'">
          🧩 <strong>技能插件</strong><br />
          技能是一段可复用的提示词。启用后自动注入对话的 System 提示中，可自由编写、导入、导出。
        </template>
        <template v-else>
          ⚙️ <strong>设置</strong><br />
          配置 API 地址、Key 和模型。所有数据仅保存在本机浏览器中。
        </template>
      </div>
    </template>
  </aside>
</template>

<script setup>
import { state, newConversation, newWorkflow } from '../store/app.js'
import { confirmDialog, promptDialog } from '../lib/dialog.js'

async function renameConversation(c) {
  const t = await promptDialog({ title: '重命名对话', initial: c.title, confirmText: '确定' })
  if (t && t.trim()) c.title = t.trim()
}
async function delConversation(c) {
  if (!(await confirmDialog({ title: '删除对话', message: `「${c.title}」将被永久删除，此操作不可恢复。`, confirmText: '删除' }))) return
  const i = state.conversations.findIndex((x) => x.id === c.id)
  state.conversations.splice(i, 1)
  if (state.activeConversationId === c.id) state.activeConversationId = state.conversations[0]?.id || null
}
async function renameWorkflow(w) {
  const t = await promptDialog({ title: '重命名操作流', initial: w.name, confirmText: '确定' })
  if (t && t.trim()) w.name = t.trim()
}
async function delWorkflow(w) {
  if (!(await confirmDialog({ title: '删除操作流', message: `「${w.name}」将被永久删除，此操作不可恢复。`, confirmText: '删除' }))) return
  const i = state.workflows.findIndex((x) => x.id === w.id)
  state.workflows.splice(i, 1)
  if (state.activeWorkflowId === w.id) state.activeWorkflowId = state.workflows[0]?.id || null
}
</script>
