/**
 * 工具栏角标（§5.5）：… / ✓ / 数字 / ! / 空。
 * 角标文本同时写进 chrome.action.setTitle，鼠标悬停能看到完整状态。
 *
 * service worker 与选项页都会调用，所以单独成一个模块。
 */

const COLORS = {
  busy: '#C79A26', // 琥珀：采集中
  ok: '#2E8B62', // 绿：已送达
  bad: '#C8402B', // 朱红：待发条数 / 需要处理
}

const DEFAULT_TITLE = '抓取当前页岗位'
const FLASH_MS = 3000

let clearTimer = null

function stopTimer() {
  if (clearTimer !== null) {
    clearTimeout(clearTimer)
    clearTimer = null
  }
}

/**
 * @param {string} text 角标文字（空字符串即清除）
 * @param {string} detail 写进 setTitle 的详情
 * @param {'busy'|'ok'|'bad'} tone
 */
export async function setBadge(text, detail, tone = 'busy') {
  stopTimer()
  const safe = String(text || '').slice(0, 4)
  try {
    await chrome.action.setBadgeText({ text: safe })
    if (safe) {
      await chrome.action.setBadgeBackgroundColor({ color: COLORS[tone] || COLORS.busy })
    }
  } catch {
    // 角标画不出来不影响采集本身
  }
  try {
    await chrome.action.setTitle({
      title: detail ? `岗位拾取 · 采集器 — ${detail}` : DEFAULT_TITLE,
    })
  } catch {
    // 同上
  }
}

export async function clearBadge() {
  await setBadge('', '')
}

/** ✓ 3 秒后自动清除。 */
export async function flashOk(detail) {
  await setBadge('✓', detail, 'ok')
  clearTimer = setTimeout(() => {
    clearTimer = null
    clearBadge()
  }, FLASH_MS)
}

/** 桌面端未启动：角标显示 outbox 待发条数。 */
export async function showCount(count, detail) {
  const n = Number(count) || 0
  if (n <= 0) {
    await clearBadge()
    return
  }
  await setBadge(n > 99 ? '99+' : String(n), detail, 'bad')
}

/** 注入失败 / 需重新配对 / 报文被拒。 */
export async function showError(detail) {
  await setBadge('!', detail, 'bad')
}
