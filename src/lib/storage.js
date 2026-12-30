// 通用工具函数与本地持久化
export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export function nowStr() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
