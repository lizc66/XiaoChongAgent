// 打字机平滑输出缓冲器
// 无论网络吐多大的块，前端都按稳定节奏匀速"吐字"，
// 积压越多吐字越快（追赶），但单帧有上限，视觉上始终平滑。

// 节奏说明：frameMs=16ms/帧，baseChars=2 起步，积压按 1/20 提速，单帧封顶 8 字
// → 最高约 500 字/秒：300 字的回答约 1 秒吐完，打字感肉眼可见，又不至于等太久
export function createTypewriter({ render, frameMs = 16, baseChars = 2, maxChars = 8, catchupDivisor = 20 }) {
  let target = ''
  let shown = 0
  let closed = false
  let timer = null
  let drained = null // finish() 的 resolve 回调

  function step() {
    const backlog = target.length - shown
    if (backlog > 0) {
      // 追赶式匀速：基础速度 + 按积压量提速，单帧封顶
      const speed = Math.max(baseChars, Math.ceil(backlog / catchupDivisor))
      shown = Math.min(target.length, shown + Math.min(speed, maxChars))
      render(target.slice(0, shown))
    }
    if (closed && shown >= target.length) {
      stop()
      if (drained) {
        const r = drained
        drained = null
        r()
      }
    }
  }

  function start() {
    if (timer == null) timer = setInterval(step, frameMs)
  }
  function stop() {
    if (timer != null) {
      clearInterval(timer)
      timer = null
    }
  }

  return {
    /** 流式追加一段文本 */
    push(delta) {
      if (!delta) return
      target += delta
      start()
    },
    /** 立即追平全部内容（用于出错/中止时把已收到的字吐完） */
    flush() {
      shown = target.length
      render(target)
      stop()
      closed = true
      if (drained) {
        const r = drained
        drained = null
        r()
      }
    },
    /** 流结束后调用，返回 Promise，等缓冲全部吐完才 resolve */
    finish() {
      closed = true
      if (shown >= target.length) {
        stop()
        return Promise.resolve()
      }
      return new Promise((resolve) => {
        drained = resolve
      })
    },
    reset() {
      target = ''
      shown = 0
      closed = false
      drained = null
      stop()
    },
  }
}
