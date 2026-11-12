/** 待处理视图：采集服务状态 + 串行队列（排队 / 抽取中 / 失败）。 */

import type { JobRecord } from '../../lib/schema'
import { byId, clear, el, fmtDate, icon, shortId } from './dom'
import { queue, records, retainDays, service } from './state'

type RowKind = 'running' | 'pending' | 'failed'

export function renderPending(): void {
  const status = queue()
  const pending = status?.pending ?? []
  const failed = status?.failed ?? []
  const running = status?.running ?? null
  const waiting = pending.length + (running ? 1 : 0)
  const total = waiting + failed.length

  const count = byId('queueCount')
  if (count) {
    count.textContent = `${waiting} 条排队${failed.length ? ` · ${failed.length} 条失败` : ''}`
  }

  const svc = service()
  const dot = byId('queueServiceDot')
  if (dot) dot.classList.toggle('is-off', !svc.running)
  const label = byId('queueService')
  if (label) label.textContent = svc.running ? '采集服务运行中' : '采集服务未启动'
  const meta = byId('queueServiceMeta')
  if (meta) {
    meta.textContent = svc.running
      ? `127.0.0.1:${svc.port}`
      : '服务没在监听：扩展会先把采集留在本地 outbox，桌面端起来后自动补传'
  }
  const waitingLabel = byId('queuePendingCount')
  if (waitingLabel) waitingLabel.textContent = total ? `待处理 ${total} 条` : '队列已空'
  const retain = byId('queueRetain')
  if (retain) retain.textContent = String(retainDays())

  const host = byId('queue')
  if (!host) return
  clear(host)

  if (!total) {
    host.appendChild(emptyQueue())
    return
  }

  if (running) host.appendChild(row('running', running, null))
  pending.forEach((captureId, index) => {
    host.appendChild(row('pending', captureId, index + 1))
  })
  for (const item of failed) {
    host.appendChild(row('failed', item.captureId, null, item.error))
  }
}

function row(kind: RowKind, captureId: string, position: number | null, error?: string): HTMLElement {
  const record = findRecord(captureId)
  const node = el('div', {
    cls: `qrow${kind === 'running' ? ' is-processing' : ''}${kind === 'failed' ? ' is-failed' : ''}`,
  })

  node.appendChild(el('div', { cls: 'q-time', text: record ? fmtDate(record.capturedAt) : '—' }))

  const main = el('div', { cls: 'q-main' })
  const title = el('div', { cls: 'q-title' })
  title.appendChild(el('span', { text: record?.title ?? record?.pageTitle ?? '未入库的采集' }))
  title.appendChild(el('span', { cls: 'q-badge', text: record?.sourceName ?? '待抽取' }))
  title.appendChild(el('span', { cls: 'q-id', text: shortId(captureId) }))
  main.appendChild(title)

  const sub = el('div', { cls: 'q-sub' })
  sub.appendChild(el('span', { cls: 'u', text: captureId }))
  main.appendChild(sub)

  if (error) {
    main.appendChild(el('div', { cls: 'q-error', text: error }))
    main.appendChild(
      el('p', {
        cls: 'q-note',
        text: '清除提示：没有重试接口，修好模型配置后重新采集这一页即可；这条提示会在下次抽取成功或重启应用后消失。',
      }),
    )
  }
  node.appendChild(main)

  const state = el('div', { cls: 'q-state' })
  if (kind === 'running') {
    state.appendChild(el('span', { cls: 'spinner' }))
    state.appendChild(el('span', { text: '抽取中' }))
  } else if (kind === 'pending') {
    state.appendChild(icon('clock'))
    state.appendChild(el('span', { text: position ? `第 ${position} 位` : '排队中' }))
  } else {
    state.appendChild(icon('alert'))
    state.appendChild(el('span', { cls: 'is-off', text: '抽取失败' }))
  }
  node.appendChild(state)

  node.appendChild(el('div', { cls: 'q-actions' }))
  return node
}

function findRecord(captureId: string): JobRecord | null {
  return records().find((record) => record.captureId === captureId) ?? null
}

function emptyQueue(): HTMLElement {
  const box = el('div', { cls: 'empty' })
  box.appendChild(el('span', { cls: 'glyph' }, [icon('check')]))
  box.appendChild(el('h3', { text: '队列已清空' }))
  box.appendChild(
    el('p', {
      text: '采集送达后会自动出现在这里；桌面端没开时扩展会先把采集留在本地 outbox，起来之后自动补传。',
    }),
  )
  return box
}
