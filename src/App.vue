<template>
  <div class="app">
    <!-- 移动端顶栏：仅小屏显示（CSS 控制），汉堡按钮拉出对话抽屉 -->
    <header class="mobile-bar">
      <button class="mobile-menu" title="菜单" @click="drawerOpen = !drawerOpen">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" /></svg>
      </button>
      <span class="mobile-title">{{ views.find((v) => v.key === state.activeView)?.label || '对话' }}</span>
    </header>
    <div v-if="drawerOpen" class="mobile-backdrop" @click="drawerOpen = false"></div>

    <!-- 左侧功能栏：桌面端竖排；移动端由 CSS 重排为底部标签栏 -->
    <aside class="rail">
      <div class="logo">Agent</div>
      <button
        v-for="v in views"
        :key="v.key"
        :class="['rail-btn', { active: state.activeView === v.key }]"
        :title="v.label"
        @click="state.activeView = v.key"
      >
        <!-- 统一 24 viewBox / 1.8 线宽的线性图标，替代 emoji，观感更专业 -->
        <svg v-if="v.key === 'chat'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        <svg v-else-if="v.key === 'workflow'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
          <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
        </svg>
        <svg v-else-if="v.key === 'skills'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" />
          <line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" />
          <line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" />
          <line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" />
        </svg>
        <span>{{ v.label }}</span>
      </button>
    </aside>

    <!-- 侧边栏：移动端由 CSS 变为左侧抽屉（class 透传到根元素 aside.sidebar） -->
    <Sidebar :class="{ 'drawer-open': drawerOpen }" />

    <!-- 主区域 -->
    <main class="main">
      <ChatView v-if="state.activeView === 'chat'" />
      <WorkflowView v-else-if="state.activeView === 'workflow'" />
      <SkillsView v-else-if="state.activeView === 'skills'" />
      <SettingsView v-else />
    </main>

    <!-- 全局确认弹窗：替代浏览器原生 confirm()（dlg 为 dialog.confirm 的计算别名） -->
    <transition name="dlg">
      <div v-if="dlg" class="dlg-backdrop" @click="settle(false)">
        <div :class="['dlg-card', { danger: dlg.danger }]" @click.stop>
          <div :class="['dlg-icon', { danger: dlg.danger }]">
            <svg v-if="dlg.danger" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14z" />
              <line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <div class="dlg-title">{{ dlg.title }}</div>
          <div class="dlg-message">{{ dlg.message }}</div>
          <!-- 输入型弹窗（替代原生 prompt） -->
          <input
            v-if="dlg.input !== undefined"
            ref="inputEl"
            v-model="inputVal"
            class="dlg-input"
            spellcheck="false"
            @keydown.enter.prevent="settle(inputVal)"
            @keydown.esc="settle(null)"
          />
          <div class="dlg-actions">
            <button class="dlg-btn dlg-cancel" @click="settle(false)">取消</button>
            <button :class="['dlg-btn', 'dlg-ok', { danger: dlg.danger }]" @click="settle(true)">{{ dlg.confirmText }}</button>
          </div>
        </div>
      </div>
    </transition>

    <!-- 全局 toast 通知：替代原生 alert() -->
    <div class="toast-wrap">
      <transition-group name="toast">
        <div v-for="t in dialogState.toasts" :key="t.id" :class="['toast', t.type]">{{ t.text }}</div>
      </transition-group>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { state } from './store/app.js'
import { dialogState, settleConfirm } from './lib/dialog.js'
import { startScheduler } from './lib/scheduler.js'
import Sidebar from './components/Sidebar.vue'
import ChatView from './views/ChatView.vue'
import WorkflowView from './views/WorkflowView.vue'
import SkillsView from './views/SkillsView.vue'
import SettingsView from './views/SettingsView.vue'

const views = [
  { key: 'chat', icon: '💬', label: '对话' },
  { key: 'workflow', icon: '🧭', label: '操作流' },
  { key: 'skills', icon: '🧩', label: '技能' },
  { key: 'settings', icon: '⚙️', label: '设置' },
]

// 移动端抽屉：选对话/切视图后自动收起
const drawerOpen = ref(false)
watch(
  () => [state.activeConversationId, state.activeView],
  () => {
    drawerOpen.value = false
  }
)

// 弹窗结算 + ESC 关闭 + 输入型弹窗的值管理
const dlg = computed(() => dialogState.confirm) // 当前弹窗状态（null=关闭）
const inputEl = ref(null)
const inputVal = ref('')
function settle(v) {
  // 输入型弹窗：确认时把输入值传回 resolve；ESC/取消传 null
  if (dlg.value && dlg.value.input !== undefined) {
    settleConfirm(v === true ? inputVal.value : null)
    return
  }
  settleConfirm(v)
}
watch(dlg, (d) => {
  if (d && d.input !== undefined) {
    inputVal.value = d.input
    nextTick(() => inputEl.value?.focus())
  }
})
function onEsc(e) {
  if (e.key === 'Escape' && dlg.value) settle(false)
}
onMounted(() => {
  window.addEventListener('keydown', onEsc)
  startScheduler() // 操作流定时运行：页面打开期间每 20s 扫描一次
})
onUnmounted(() => window.removeEventListener('keydown', onEsc))
</script>
