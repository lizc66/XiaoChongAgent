// 全局调度器：页面打开期间每 20 秒扫描一次，到达定时（每天 HH:mm）且今天未运行过的操作流自动执行。
// 浏览器应用的天然限制：页面/应用关闭后定时不会触发——UI 上已提示"保持应用打开"。
import { state } from '../store/app.js'
import { runWorkflow } from './flowRunner.js'
import { toast } from './dialog.js'

const running = new Set() // 正在自动运行的操作流 id（防重复触发）
let timer = null

function hhmm(d) {
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

async function runScheduled(wf) {
  running.add(wf.id)
  try {
    const results = await runWorkflow(wf, {})
    const last = results[results.length - 1]
    const ok = !!last && last.status === 'done'
    wf.lastRunAt = new Date().toISOString()
    wf.lastRunOk = ok
    wf.lastRunAuto = true
    wf.lastRunOutput = results
      .filter((r) => r.output)
      .map((r) => r.output)
      .join('\n\n——\n\n')
      .slice(0, 4000)
    toast(ok ? `⏰ 操作流「${wf.name}」定时运行完成` : `操作流「${wf.name}」定时运行失败，可到操作流页查看`, ok ? 'ok' : 'err')
  } catch (e) {
    wf.lastRunAt = new Date().toISOString()
    wf.lastRunOk = false
    wf.lastRunAuto = true
    toast('操作流「' + wf.name + '」定时运行出错：' + (e.message || e), 'err')
  } finally {
    running.delete(wf.id)
  }
}

export function startScheduler() {
  if (timer) return
  timer = setInterval(() => {
    const now = new Date()
    for (const wf of state.workflows || []) {
      const sch = wf.schedule
      if (!sch || !sch.enabled || !sch.time || running.has(wf.id)) continue
      if (sch.time !== hhmm(now)) continue
      // 同一天只跑一次（lastRunAt 记录的是上次运行时间；手动运行也计数，避免当天定时又跑一遍）
      const last = wf.lastRunAt ? new Date(wf.lastRunAt) : null
      if (last && sameDay(last, now)) continue
      runScheduled(wf)
    }
  }, 20000)
}
