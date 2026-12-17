/**
 * 简历 × 岗位匹配度：列表格子、详情页签、右栏卡，以及「算匹配度」的编排。
 *
 * 呈现的是招聘 HR 的初筛结论：综合分、结论等级、HR 评语、硬性条件逐条核对、
 * 评分构成、亮点 / 短板 / 风险，以及按优先级排序的简历修改建议。
 *
 * 一次只跑一批：主进程按条调用模型，渲染层逐条刷新，
 * 这样列表里的分数是一条条落下来的，而不是等十几秒才整片出现。
 */

import {
  MATCH_PRIORITY_LABELS,
  MATCH_RECOMMENDATION_LABELS,
  matchBand,
  matchSummary,
  recommendationOf,
  type MatchCheckStatus,
  type MatchResult,
} from '../../lib/match'
import type { JobRecord } from '../../lib/schema'
import { button, copyText, el, fmtDateTime, icon } from './dom'
import { ctx, needApi, resume, settings, ui } from './state'

export function matchOf(record: JobRecord): MatchResult | null {
  return record.match ?? null
}

export function isMatching(id: string): boolean {
  return ui.matching.has(id)
}

/** 算匹配度的前置条件；返回 null 表示可以算，否则是给用户看的一句话。 */
export function matchBlockedReason(): string | null {
  if (!(resume()?.text ?? '').trim()) return '还没有填写简历：设置 → 我的简历'
  const current = settings()
  if (!current?.baseURL.trim() || !current?.modelName.trim()) return '还没有配置模型服务（设置页）'
  return null
}

/* ---------- 编排 ---------- */

/**
 * 逐条计算。第一条失败就停：九成是简历或模型配置的问题，
 * 后面每条都会一样失败，别继续白花 token。
 */
export async function computeMatch(ids: readonly string[]): Promise<void> {
  const targets = ids.filter((id) => !ui.matching.has(id))
  if (!targets.length || ui.matchRun) return

  const blocked = matchBlockedReason()
  if (blocked) {
    ctx().toast(blocked, 'error')
    return
  }

  ui.matchRun = { total: targets.length, done: 0 }
  ctx().render()

  let done = 0
  let last: MatchResult | null = null
  let failure = ''
  try {
    for (const id of targets) {
      ui.matching.add(id)
      ctx().render()
      try {
        const result = await needApi().matchRecord(id)
        if (result.ok && result.match) {
          done += 1
          last = result.match
        } else {
          failure = result.error ?? '计算失败'
        }
      } catch (error) {
        failure = String(error)
      }
      ui.matching.delete(id)
      ui.matchRun.done += 1
      await ctx().refresh()
      if (failure) break
    }
  } finally {
    ui.matching.clear()
    ui.matchRun = null
    ctx().render()
  }

  if (failure) {
    ctx().toast(`${failure}${done ? `（已经算好 ${done} 条）` : ''}`, 'error')
    return
  }
  if (targets.length === 1 && last) {
    const level = MATCH_RECOMMENDATION_LABELS[recommendationOf(last)]
    ctx().toast(`${level} · ${last.score} 分：${matchSummary(last)}`)
    return
  }
  ctx().toast(`已算完 ${done} 条匹配度，按「匹配度」排序看差距`)
}

/* ---------- 列表格子 ---------- */

export function matchCell(record: JobRecord): HTMLTableCellElement {
  const cell = el('td')

  if (isMatching(record.id)) {
    cell.appendChild(
      el('div', { cls: 'match-cell is-busy' }, [el('span', { cls: 'spinner' }), el('span', { text: '计算' })]),
    )
    return cell
  }

  const match = matchOf(record)
  const chip = button({
    cls: 'match-chip',
    ariaLabel: match ? `匹配度 ${match.score}，点击重新计算` : '计算匹配度',
  })

  if (match) {
    const band = matchBand(match.score)
    const level = MATCH_RECOMMENDATION_LABELS[recommendationOf(match)]
    chip.dataset.band = band
    chip.appendChild(el('b', { cls: 'num', text: String(match.score) }))
    chip.appendChild(el('span', { cls: 'mc-band', text: level }))
    chip.title = `${level} · ${matchSummary(match)}\n算于 ${fmtDateTime(match.at)} · 点击重新计算`
  } else {
    chip.classList.add('is-empty')
    chip.appendChild(el('span', { text: '算匹配' }))
    chip.title = '用当前简历和模型服务算这条岗位的匹配度'
  }

  chip.addEventListener('click', (event) => {
    event.stopPropagation()
    void computeMatch([record.id])
  })
  cell.appendChild(chip)
  return cell
}

/* ---------- 详情页签 ---------- */

const CHECK_MARKS: Record<MatchCheckStatus, string> = { pass: '✓', fail: '✕', unknown: '?' }
const CHECK_FALLBACK: Record<MatchCheckStatus, string> = { pass: '满足', fail: '不满足', unknown: '简历未写' }

export function matchTab(record: JobRecord): HTMLElement {
  const host = el('div', { cls: 'match-body' })
  const match = matchOf(record)

  if (!match) {
    const blocked = matchBlockedReason()
    host.appendChild(
      blocked
        ? emptyState('还算不了匹配度', blocked, { label: '去设置', onClick: () => ctx().setView('settings') })
        : emptyState(
            '还没有算这条岗位',
            '按招聘 HR 的初筛口径算一次：硬性门槛逐条核对、五维评分、HR 评语，以及按优先级排的简历修改建议。',
            { label: '开始计算', onClick: () => void computeMatch([record.id]) },
          ),
    )
    return host
  }

  const recommendation = recommendationOf(match)
  const band = matchBand(match.score)
  const current = resume()

  const hero = el('section', { cls: 'match-hero', attrs: { 'data-band': band } })
  const scoreBox = el('div', { cls: 'mh-score' })
  scoreBox.appendChild(el('b', { cls: 'num', text: String(match.score) }))
  scoreBox.appendChild(el('span', { cls: 'mh-outof', text: '/100' }))
  hero.appendChild(scoreBox)

  const main = el('div', { cls: 'mh-main' })
  main.appendChild(el('div', { cls: 'mh-band', text: MATCH_RECOMMENDATION_LABELS[recommendation] }))
  main.appendChild(el('p', { cls: 'mh-verdict', text: matchSummary(match) }))
  main.appendChild(
    el('p', {
      cls: 'mh-meta',
      text: `模型 ${match.model} · 算于 ${fmtDateTime(match.at)}${current?.updatedAt ? ` · 简历更新于 ${fmtDateTime(current.updatedAt)}` : ''}`,
    }),
  )
  hero.appendChild(main)

  hero.appendChild(
    button({
      cls: 'btn btn-sm',
      iconName: 'refresh',
      text: isMatching(record.id) ? '计算中…' : '重新计算',
      disabled: isMatching(record.id),
      onClick: () => void computeMatch([record.id]),
    }),
  )
  host.appendChild(hero)

  if (current?.hash && match.resumeHash && current.hash !== match.resumeHash) {
    host.appendChild(
      el('div', { cls: 'match-stale' }, [
        icon('alert'),
        el('span', { text: '简历改过了：这条结果是基于旧简历算的，点「重新计算」才会按新简历评估。' }),
      ]),
    )
  }

  if (match.hrComment) {
    const block = section('HR 评语', '招聘初筛视角')
    const quote = el('div', { cls: 'hr-comment' })
    quote.appendChild(el('p', { text: match.hrComment }))
    block.appendChild(quote)
    host.appendChild(block)
  }

  const checks = match.checks ?? []
  if (checks.length) {
    const passed = checks.filter((check) => check.status === 'pass').length
    const failed = checks.filter((check) => check.status === 'fail').length
    const meta = [`${passed}/${checks.length} 满足`]
    if (failed) meta.push(`${failed} 条不符`)
    const block = section('硬性条件核对', meta.join(' · '))

    const rows = el('div', { cls: 'checks' })
    for (const check of checks) {
      const row = el('div', { cls: 'check-row', attrs: { 'data-status': check.status } })
      row.appendChild(el('span', { cls: 'check-mark', text: CHECK_MARKS[check.status] }))
      row.appendChild(el('span', { cls: 'check-label', text: check.label }))
      row.appendChild(el('span', { cls: 'check-note', text: check.note || CHECK_FALLBACK[check.status] }))
      rows.appendChild(row)
    }
    block.appendChild(rows)
    host.appendChild(block)
  }

  if (match.dimensions.length) {
    const block = section('评分构成', '五项相加即总分')
    const rows = el('div', { cls: 'md-rows' })
    for (const dimension of match.dimensions) {
      const row = el('div', { cls: 'md-row' })
      row.appendChild(el('span', { cls: 'md-label', text: dimension.label }))
      const bar = el('span', { cls: 'md-bar' })
      const fill = el('i')
      fill.style.width = `${Math.round((dimension.score / dimension.max) * 100)}%`
      bar.appendChild(fill)
      row.appendChild(bar)
      row.appendChild(el('span', { cls: 'md-score num', text: `${dimension.score}/${dimension.max}` }))
      row.appendChild(el('span', { cls: dimension.note ? 'md-note' : 'md-note is-empty', text: dimension.note || '—' }))
      rows.appendChild(row)
    }
    block.appendChild(rows)
    host.appendChild(block)
  }

  if (match.matched.length || match.missing.length) {
    const block = section('要求对照', `${match.matched.length} 命中 / ${match.missing.length} 未覆盖`)
    if (match.matched.length) block.appendChild(chipBlock('命中', match.matched, false))
    if (match.missing.length) block.appendChild(chipBlock('未覆盖', match.missing, true))
    host.appendChild(block)
  }

  if (match.highlights?.length) {
    host.appendChild(pointsSection('亮点', '可以带进面试的实证', match.highlights, 'ok'))
  }
  if (match.gaps.length) {
    host.appendChild(pointsSection('短板', '岗位要 X，简历只有 Y', match.gaps, 'warn'))
  }
  if (match.risks?.length) {
    host.appendChild(pointsSection('风险', 'HR 会追问的地方', match.risks, 'risk'))
  }

  const suggestions = section('简历修改建议', `${match.suggestions.length} 条 · 按优先级`)
  if (!match.suggestions.length) {
    suggestions.appendChild(el('p', { cls: 'rail-empty', text: '模型这次没给出建议，点「重新计算」通常会有。' }))
  }
  for (const suggestion of match.suggestions) {
    const priority = suggestion.priority ?? 'should'
    const card = el('article', { cls: 'sg', attrs: { 'data-priority': priority } })
    const headRow = el('div', { cls: 'sg-head' })
    headRow.appendChild(el('span', { cls: 'sg-priority', text: MATCH_PRIORITY_LABELS[priority] }))
    headRow.appendChild(el('span', { cls: 'sg-target', text: suggestion.target }))
    if (suggestion.example) {
      headRow.appendChild(
        button({
          cls: 'link-btn sg-copy',
          iconName: 'copy',
          text: '复制示例',
          onClick: () => void copyExample(suggestion.example),
        }),
      )
    }
    card.appendChild(headRow)
    card.appendChild(el('p', { cls: 'sg-action', text: suggestion.action }))
    if (suggestion.example) card.appendChild(el('pre', { cls: 'sg-example', text: suggestion.example }))
    suggestions.appendChild(card)
  }
  host.appendChild(suggestions)

  host.appendChild(
    el('p', {
      cls: 'match-foot',
      text: '评定由模型按简历与岗位字段模拟 HR 初筛生成，分数用于排序与自查；硬性条件和薪资以岗位原文为准。',
    }),
  )
  return host
}

function section(title: string, meta?: string): HTMLElement {
  const block = el('section', { cls: 'match-block' })
  const head = el('div', { cls: 'match-block-head' })
  head.appendChild(el('h2', { text: title }))
  if (meta) head.appendChild(el('span', { text: meta }))
  block.appendChild(head)
  return block
}

function chipBlock(label: string, items: readonly string[], miss: boolean): HTMLElement {
  const wrap = el('div', { cls: 'mchip-row' })
  wrap.appendChild(el('span', { cls: 'mchip-label', text: label }))
  const chips = el('div', { cls: 'mchips' })
  for (const item of items) chips.appendChild(el('span', { cls: `mchip${miss ? ' is-miss' : ''}`, text: item }))
  wrap.appendChild(chips)
  return wrap
}

function pointsSection(
  title: string,
  meta: string,
  items: readonly string[],
  tone: 'ok' | 'warn' | 'risk',
): HTMLElement {
  const block = section(title, meta)
  const list = el('ul', { cls: 'match-points', attrs: { 'data-tone': tone } })
  for (const item of items) list.appendChild(el('li', { text: item }))
  block.appendChild(list)
  return block
}

function emptyState(
  title: string,
  body: string,
  action?: { label: string; onClick: () => void },
): HTMLElement {
  const box = el('div', { cls: 'match-empty' })
  box.appendChild(el('span', { cls: 'me-glyph' }, [icon('spark')]))
  box.appendChild(el('h3', { text: title }))
  box.appendChild(el('p', { text: body }))
  if (action) box.appendChild(button({ cls: 'btn btn-sm btn-primary', text: action.label, onClick: action.onClick }))
  return box
}

async function copyExample(text: string): Promise<void> {
  const ok = await copyText(text)
  ctx().toast(ok ? '改写示例已复制' : '复制失败，请手动选中', ok ? 'ok' : 'error')
}

/* ---------- 详情右栏 ---------- */

export function matchRailCard(record: JobRecord, onOpen: () => void): HTMLElement {
  const card = el('section', { cls: 'rail-card' })
  card.appendChild(el('h3', {}, [icon('spark'), '简历匹配']))

  if (isMatching(record.id)) {
    card.appendChild(
      el('div', { cls: 'rail-match is-busy' }, [el('span', { cls: 'spinner' }), el('span', { text: '正在计算…' })]),
    )
    return card
  }

  const match = matchOf(record)
  if (!match) {
    const blocked = matchBlockedReason()
    card.appendChild(el('p', { cls: 'rail-empty', text: blocked ?? '还没算这条岗位的匹配度。' }))
    card.appendChild(
      button({
        cls: 'btn btn-sm',
        text: blocked ? '去设置' : '算匹配度',
        onClick: blocked ? () => ctx().setView('settings') : () => void computeMatch([record.id]),
      }),
    )
    return card
  }

  const level = MATCH_RECOMMENDATION_LABELS[recommendationOf(match)]
  const line = el('div', { cls: 'rail-match', attrs: { 'data-band': matchBand(match.score) } })
  line.appendChild(el('b', { cls: 'num', text: String(match.score) }))
  line.appendChild(el('span', { cls: 'rail-match-unit', text: '/100' }))
  line.appendChild(el('span', { cls: 'rail-match-band', text: level }))
  card.appendChild(line)
  card.appendChild(el('p', { cls: 'rail-match-verdict', text: matchSummary(match) }))

  const checks = match.checks ?? []
  const failed = checks.filter((check) => check.status === 'fail').length
  const unknown = checks.filter((check) => check.status === 'unknown').length
  if (checks.length) {
    const bits: string[] = []
    if (failed) bits.push(`${failed} 条硬性条件不符`)
    if (unknown) bits.push(`${unknown} 条简历未写`)
    card.appendChild(
      el('p', {
        cls: 'rail-note',
        text: bits.length ? bits.join('，') : `${checks.length} 条硬性条件均满足`,
      }),
    )
  } else if (match.missing.length) {
    const chips = el('div', { cls: 'mchips rail-mchips' })
    for (const item of match.missing.slice(0, 3)) chips.appendChild(el('span', { cls: 'mchip is-miss', text: item }))
    card.appendChild(chips)
  }

  card.appendChild(
    button({
      cls: 'btn btn-sm rail-match-open',
      text: match.suggestions.length ? `看 ${match.suggestions.length} 条修改建议` : '看匹配详情',
      onClick: onOpen,
    }),
  )
  return card
}
