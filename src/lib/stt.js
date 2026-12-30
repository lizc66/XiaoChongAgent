// 云端语音识别（语音转文字）：MediaRecorder 录音 → OpenAI 兼容 /audio/transcriptions 上传识别。
// 默认走 SiliconFlow 的 SenseVoiceSmall（免费额度、中文识别准、秒级返回）；
// 请求经本地 /proxy 转发，规避浏览器 CORS 与直连拦截。

/** 识别服务支持的音频封装：按浏览器支持度选 MediaRecorder 输出格式 */
function pickMime() {
  if (typeof MediaRecorder === 'undefined') return ''
  return (
    ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t)) || ''
  )
}

/**
 * 开始录音。返回控制器：stop() 停止并返回音频 Blob；abort() 丢弃录音。
 * 调用方需处理 getUserMedia 权限失败（无麦克风/拒绝授权）。
 */
export async function startRecording() {
  if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
    throw new Error('当前浏览器不支持录音（需要 MediaRecorder 支持）')
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const mime = pickMime()
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
  const chunks = []
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data)
  }
  rec.start()
  const stopped = new Promise((resolve, reject) => {
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop()) // 释放麦克风（熄灭浏览器标签页的录音红点）
      resolve(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' }))
    }
    rec.onerror = (e) => {
      stream.getTracks().forEach((t) => t.stop())
      reject(new Error('录音失败：' + (e.error && e.error.name ? e.error.name : 'unknown')))
    }
  })
  return {
    stop: async () => {
      if (rec.state !== 'inactive') rec.stop()
      return stopped
    },
    abort: () => {
      if (rec.state !== 'inactive') rec.stop()
      stream.getTracks().forEach((t) => t.stop())
    },
  }
}

/** 由 Blob 类型推断文件扩展名（识别服务按扩展名解析封装格式） */
function extOf(blobType) {
  if (/mp4|m4a/.test(blobType)) return 'm4a'
  if (/ogg/.test(blobType)) return 'ogg'
  return 'webm'
}

/**
 * 上传识别：音频 Blob → FormData → /audio/transcriptions，返回识别文本。
 * OpenAI 兼容格式： SiliconFlow / 各厂商转写端点均可（地址在设置页配置）。
 */
export async function transcribe({ baseUrl, apiKey, model, blob, language, signal }) {
  if (!apiKey) throw new Error('尚未配置语音识别 API Key，请到「设置」页填写')
  const fd = new FormData()
  fd.append('file', blob, 'voice.' + extOf(blob.type))
  fd.append('model', model || 'FunAudioLLM/SenseVoiceSmall')
  if (language) fd.append('language', language)
  const base = String(baseUrl || 'https://api.siliconflow.cn/v1').trim().replace(/\/+$/, '')
  const url = '/proxy?target=' + encodeURIComponent(base + '/audio/transcriptions')
  const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + apiKey }, body: fd, signal })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    // 常见状态码翻译成人话
    const FRIENDLY = {
      401: '语音识别 API Key 无效或未授权（401），请到「设置」页检查。',
      403: '无访问权限（403），请确认 Key 已开通语音识别模型。',
      429: '语音识别配额耗尽或触发限流（429），请稍后再试。',
    }
    throw new Error((FRIENDLY[res.status] || '识别服务返回 ' + res.status) + (text ? '（' + text.slice(0, 200) + '）' : ''))
  }
  const json = await res.json()
  return String(json.text || '').trim()
}
