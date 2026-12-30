// 全局弹窗与通知：替代浏览器原生 confirm()/alert()，统一应用视觉
// 用法：await confirmDialog({ title: '删除对话', message: '「xx」删除后不可恢复。', danger: true })
//      toast('已复制', 'ok')
import { reactive } from 'vue'

export const dialogState = reactive({
  confirm: null, // { title, message, confirmText, danger, input?, resolve }
  toasts: [], // { id, text, type }
})

/** 精美确认弹窗：Promise 化，resolve(true)=确认 / resolve(false)=取消（含 ESC、点遮罩） */
export function confirmDialog(opts) {
  const o = typeof opts === 'string' ? { message: opts } : opts
  return new Promise((resolve) => {
    if (dialogState.confirm) dialogState.confirm.resolve(false)
    dialogState.confirm = {
      title: o.title || '确认操作',
      message: o.message || '',
      confirmText: o.confirmText || '确认',
      danger: o.danger !== false, // 默认按危险操作渲染（删除类是唯一调用方）
      resolve,
    }
  })
}

/** 精美输入弹窗（替代原生 prompt）：resolve(输入值)=确认 / resolve(null)=取消 */
export function promptDialog(opts) {
  const o = typeof opts === 'string' ? { message: opts } : opts
  return new Promise((resolve) => {
    if (dialogState.confirm) dialogState.confirm.resolve(null)
    dialogState.confirm = {
      title: o.title || '输入',
      message: o.message || '',
      confirmText: o.confirmText || '确定',
      danger: false,
      input: o.initial ?? '', // 带 input 字段即渲染为输入型弹窗
      resolve,
    }
  })
}

function settleConfirm(v) {
  if (!dialogState.confirm) return
  const { resolve } = dialogState.confirm
  dialogState.confirm = null
  resolve(v)
}
export { settleConfirm }

/** 轻量 toast：顶部居中浮出，2.6s 自动消失 */
export function toast(text, type = 'info') {
  const id = Math.random().toString(36).slice(2)
  dialogState.toasts.push({ id, text, type })
  setTimeout(() => {
    const i = dialogState.toasts.findIndex((t) => t.id === id)
    if (i >= 0) dialogState.toasts.splice(i, 1)
  }, 2600)
}
