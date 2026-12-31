// 工具调用可观测统计：按工具名记录调用次数/成功率/耗时，持久化到 localStorage
import { reactive } from 'vue'

const KEY = 'ai-workbench-metrics'

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

export const metrics = reactive(load())

let timer = null
function persist() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(metrics))
    } catch {}
  }, 300)
}

/** 记录一次工具调用结果：{ ok, ms } */
export function recordTool(name, { ok, ms }) {
  if (!name) return
  const e = metrics[name] || (metrics[name] = { calls: 0, ok: 0, fail: 0, totalMs: 0, maxMs: 0, lastAt: 0 })
  e.calls++
  if (ok) e.ok++
  else e.fail++
  const dur = Math.max(0, Number(ms) || 0)
  e.totalMs += dur
  if (dur > e.maxMs) e.maxMs = dur
  e.lastAt = Date.now()
  persist()
}

export function resetMetrics() {
  for (const k of Object.keys(metrics)) delete metrics[k]
  persist()
}

/** 汇总：总数 / 成功 / 失败 / 平均耗时 */
export function metricsSummary() {
  let calls = 0
  let ok = 0
  let fail = 0
  let totalMs = 0
  for (const e of Object.values(metrics)) {
    calls += e.calls || 0
    ok += e.ok || 0
    fail += e.fail || 0
    totalMs += e.totalMs || 0
  }
  return { calls, ok, fail, avgMs: calls ? totalMs / calls : 0 }
}
