// 操作流运行引擎：按顺序执行步骤（纯 LLM 调用链），支持 {{输入}} / {{上一步输出}} / {{步骤名}} 变量。
// 手动运行（WorkflowView）与定时运行（scheduler.js）共用本引擎，行为一致。
import { chatStream } from './llm.js'
import { state } from '../store/app.js'

/** 模板填充：{{输入}}=运行输入 · {{上一步输出}}=上一步结果 · {{步骤名}}=指定步骤（须已完成）的输出 */
export function fillTemplate(tpl, input, results, lastOutput) {
  return String(tpl || '').replace(/\{\{([^{}]+)\}\}/g, (raw, name) => {
    name = name.trim()
    if (name === '输入') return input || ''
    if (name === '上一步输出') return lastOutput || ''
    const hit = results.find((r) => r.name === name && r.status === 'done')
    return hit ? hit.output : raw
  })
}

/** 运行一个操作流：按 steps 顺序逐步调模型，任一步失败/中止即停。
 *  回调：onStepStart(r)（状态变更前）· onDelta(r, full)（流式增量）· onDone(results)。
 *  返回 results：[{ name, status: 'done'|'error'|'pending', output, error }] */
export async function runWorkflow(wf, { signal, onStepStart, onDelta, onDone } = {}) {
  const s = state.settings
  const results = []
  let lastOutput = ''
  for (const step of wf.steps || []) {
    const r = { name: step.name, status: 'pending', output: '', error: '' }
    results.push(r)
    if (onStepStart) onStepStart(r, results)
    r.status = 'running'
    if (onStepStart) onStepStart(r, results) // 再次通知：视图层同步 running 态
    const prompt = fillTemplate(step.prompt, wf.input || '', results, lastOutput)
    try {
      await chatStream({
        baseUrl: s.baseUrl,
        apiKey: s.apiKey,
        model: s.model,
        temperature: Number(s.temperature) || 0.7,
        messages: [{ role: 'user', content: prompt }],
        signal,
        onDelta: (d, full) => {
          r.output = full
          if (onDelta) onDelta(r, full)
        },
      })
      r.status = 'done'
      lastOutput = r.output
    } catch (e) {
      r.status = 'error'
      r.error = e.name === 'AbortError' ? '已停止' : e.message || String(e)
      break
    }
  }
  if (onDone) onDone(results)
  return results
}
