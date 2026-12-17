/** 设置视图：模型、我的简历、采集与配对、存储、导出、隐私。全部输入变更走 updateSettings。 */

import type { ResumeImportPayload, ResumeSource } from '../../lib/ipc'
import type { Settings } from '../../lib/schema'
import { byButton, byId, byInput, byTextarea, copyText, fmtBytes, fmtDateTime, fmtNum } from './dom'
import { apiKeySet, ctx, dataDir, needApi, retainDays, resume, service, settings, stats, ui } from './state'

const PRESET_DEEPSEEK = 'https://api.deepseek.com/v1'
const PRESET_OLLAMA = 'http://127.0.0.1:11434/v1'

let wired = false

export function wireSettings(): void {
  if (wired) return
  wired = true

  const baseURL = byInput('setBaseURL')
  if (baseURL) {
    baseURL.addEventListener('change', () => {
      void patchSettings({ baseURL: baseURL.value.trim() }, '接口地址已保存')
    })
  }

  byButton('presetDeepSeek')?.addEventListener('click', () => applyPreset(PRESET_DEEPSEEK))
  byButton('presetOllama')?.addEventListener('click', () => applyPreset(PRESET_OLLAMA))

  byButton('saveApiKey')?.addEventListener('click', () => {
    void saveApiKey()
  })

  const modelName = byInput('setModelName')
  if (modelName) {
    modelName.addEventListener('change', () => {
      void patchSettings({ modelName: modelName.value.trim() }, '模型名已保存')
    })
  }

  byButton('testModelBtn')?.addEventListener('click', () => {
    void testModel()
  })

  const resumeText = byTextarea('resumeText')
  if (resumeText) {
    resumeText.addEventListener('input', () => syncResume())
  }
  byButton('resumeImport')?.addEventListener('click', () => {
    void importResume()
  })
  wireResumeDrop()
  byButton('resumeSave')?.addEventListener('click', () => {
    void saveResume()
  })

  const port = byInput('setPort')
  if (port) {
    port.addEventListener('change', () => {
      const value = Number.parseInt(port.value.trim(), 10)
      if (!Number.isFinite(value) || value < 1024 || value > 65535) {
        ctx().toast('端口需在 1024–65535 之间', 'error')
        port.value = String(settings()?.port ?? 17890)
        return
      }
      void patchSettings({ port: value })
    })
  }

  byButton('copyTokenBtn')?.addEventListener('click', () => {
    void copyToken()
  })
  byButton('testServerBtn')?.addEventListener('click', () => {
    void testServer()
  })
  byButton('openDirBtn')?.addEventListener('click', () => {
    void openDir()
  })

  const retain = byInput('setRetainDays')
  if (retain) {
    retain.addEventListener('change', () => {
      const value = Number.parseInt(retain.value.trim(), 10)
      if (!Number.isFinite(value) || value < 0 || value > 3650) {
        ctx().toast('保留天数需在 0–3650 之间', 'error')
        retain.value = String(retainDays())
        return
      }
      void patchSettings({ retainCaptureDays: value }, `原文保留 ${value} 天`)
    })
  }

  byButton('pruneBtn')?.addEventListener('click', () => {
    void prune()
  })

  const budget = byInput('setTextBudget')
  if (budget) {
    budget.addEventListener('change', () => {
      const value = Number.parseInt(budget.value.trim(), 10)
      if (!Number.isFinite(value) || value < 1000 || value > 60000) {
        ctx().toast('字符预算需在 1000–60000 之间', 'error')
        budget.value = String(settings()?.textBudget ?? 12000)
        return
      }
      void patchSettings({ textBudget: value }, `送模型预算 ${value} 字符`)
    })
  }

  const jsonLd = byInput('setJsonLd')
  if (jsonLd) {
    jsonLd.addEventListener('change', () => {
      void patchSettings(
        { enableJsonLd: jsonLd.checked },
        jsonLd.checked ? '已启用 JSON-LD 快路径' : '已关闭 JSON-LD 快路径',
      )
    })
  }

  bindExportDefault('exportRawTextSet', 'includeRawText')
  bindExportDefault('exportEvidenceSet', 'includeEvidence')
  bindExportDefault('exportConfidenceSet', 'includeConfidence')
}

function bindExportDefault(
  id: string,
  key: 'includeRawText' | 'includeEvidence' | 'includeConfidence',
): void {
  const node = byInput(id)
  if (!node) return
  node.addEventListener('change', () => {
    ui.exportDefaults[key] = node.checked
  })
}

export function renderSettings(): void {
  const current = settings()
  const svc = service()

  setInput('setBaseURL', current?.baseURL ?? '')
  setInput('setModelName', current?.modelName ?? '')
  setInput('setPort', current ? String(current.port) : '')
  setInput('setRetainDays', current ? String(current.retainCaptureDays) : '')
  setInput('setTextBudget', current ? String(current.textBudget) : '')

  const keyState = byId('apiKeyState')
  if (keyState) keyState.textContent = apiKeySet() ? '已配置' : '未配置'
  const keyInput = byInput('setApiKey')
  if (keyInput && document.activeElement !== keyInput) {
    keyInput.placeholder = apiKeySet() ? '已配置，重新填写可覆盖' : 'sk-…'
  }

  const token = byId('tokenValue')
  if (token) token.textContent = current?.token ? current.token : '尚未生成'

  const dir = dataDir()
  const dirValue = byId('dataDirValue')
  if (dirValue) {
    dirValue.textContent = dir || '—'
    dirValue.title = dir
  }

  const running = svc.running
  setStateText('serverState', running ? '运行中' : '未运行', running)
  setDot('serverStateDot', running)
  setStateText('portState', running ? '监听正常' : '未监听', running)
  setDot('portStateDot', running)

  const portHint = byId('setPortHint')
  if (portHint) {
    const changed = !!current && svc.port > 0 && current.port !== svc.port
    portHint.textContent = changed
      ? `端口已改为 ${current.port}，当前仍在 ${svc.port} 上监听；重启应用后生效。`
      : '端口被占用时会明确报错，不会静默换端口；改动后需要重启应用。'
    portHint.classList.toggle('is-warn', changed)
  }

  const usage = byId('usageLine')
  const numbers = stats()
  if (usage) {
    if (!numbers) {
      usage.textContent = '—'
      usage.classList.remove('is-warn')
    } else {
      const over = numbers.jobsBytes > 30 * 1024 * 1024 || numbers.records > 5000
      const base = `${numbers.records} 条岗位 · ${numbers.captures} 条原始捕获 · ${numbers.collections} 个目录 · jobs.json ${fmtBytes(numbers.jobsBytes)}`
      usage.textContent = over
        ? `${base} · 已过换库阈值（5000 条 / 30 MB），建议归档旧记录或换成 SQLite`
        : `${base} · 换库阈值 5000 条 / 30 MB`
      usage.classList.toggle('is-warn', over)
    }
  }

  setChecked('exportRawTextSet', ui.exportDefaults.includeRawText)
  setChecked('exportEvidenceSet', ui.exportDefaults.includeEvidence)
  setChecked('exportConfidenceSet', ui.exportDefaults.includeConfidence)
  setChecked('setJsonLd', current?.enableJsonLd ?? true)
  syncResume()
}

/* ---------- 我的简历 ---------- */

const RESUME_KIND_LABELS: Record<ResumeSource['kind'], string> = {
  pdf: 'PDF',
  docx: 'Word',
  doc: 'Word 97-2003',
  txt: '文本',
}

/** 「来自 张川-简历.pdf（PDF · 68 KB · 11-26 15:20）」或「手工填写 · 保存于 …」。 */
function sourceText(source: ResumeSource | null, updatedAt: string | null): string {
  if (source) {
    const at = source.importedAt ? ` · ${fmtDateTime(source.importedAt)} 导入` : ''
    return `来自 ${source.name}（${RESUME_KIND_LABELS[source.kind]} · ${fmtBytes(source.bytes)}${at}）`
  }
  return updatedAt ? `手工填写 · 保存于 ${fmtDateTime(updatedAt)}` : '尚未填写'
}

function syncResume(): void {
  const saved = resume()
  const area = byTextarea('resumeText')
  if (area && document.activeElement !== area) area.value = saved?.text ?? ''
  const value = (area?.value ?? saved?.text ?? '').trim()
  const savedText = (saved?.text ?? '').trim()

  const count = byId('resumeCount')
  if (count) count.textContent = `${fmtNum(value.length)} 字符`
  const source = byId('resumeSource')
  if (source) source.textContent = sourceText(saved?.source ?? null, saved?.updatedAt ?? null)

  const save = byButton('resumeSave')
  if (save) {
    save.disabled = value === savedText
    save.textContent = value ? '保存简历' : '清空简历'
  }

  const hint = byId('resumeHint')
  if (hint) {
    const modelReady = !!settings()?.baseURL.trim() && !!settings()?.modelName.trim()
    hint.textContent = !value
      ? '导入 PDF / Word 后会自动解析成纯文本；也可以直接粘贴。简历越具体越好：技术栈、项目产出、量化结果，以及期望城市与薪资。'
      : modelReady
        ? '已经可以算匹配度：在列表里点「算匹配」格子，或勾选多条后在底部批量条选「算匹配度」。'
        : '还差「模型服务」里的 Base URL 与模型名，填好才能算匹配度。'
    hint.classList.toggle('is-warn', value.length > 0 && !modelReady)
  }
}

function wireResumeDrop(): void {
  const zone = byId('resumeDrop')
  if (!zone) return
  const idleHint = '把 PDF / Word / TXT 文件拖到这里，或点下方「导入文件…」；扫描件（图片版 PDF）读不出文字，需要换一份可选中文字的版本。'

  zone.addEventListener('dragover', (event) => {
    event.preventDefault()
    zone.classList.add('is-over')
    const hint = byId('resumeDropHint')
    if (hint) hint.textContent = '松手导入这份文档'
  })
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('is-over')
    const hint = byId('resumeDropHint')
    if (hint) hint.textContent = idleHint
  })
  zone.addEventListener('drop', (event) => {
    event.preventDefault()
    zone.classList.remove('is-over')
    const hint = byId('resumeDropHint')
    if (hint) hint.textContent = idleHint

    const file = event.dataTransfer?.files?.[0]
    if (!file) return
    void (async () => {
      try {
        // 走渲染层读字节而不是把路径传给主进程：拖进来的文件没有可信路径
        const data = await file.arrayBuffer()
        await importResume({ name: file.name, data })
      } catch (error) {
        ctx().toast(`读取文件失败：${String(error)}`, 'error')
      }
    })()
  })
}

/** 解析在 1 秒到几秒之间，按 PDF 页数走；解析期间禁用按钮，避免连点读两遍。 */
async function importResume(payload?: ResumeImportPayload): Promise<void> {
  const button = byButton('resumeImport')
  const idle = button?.textContent ?? '导入文件…'
  if (button) {
    button.disabled = true
    button.textContent = '解析中…'
  }
  try {
    const result = await needApi().importResume(payload)
    if (result.canceled) return
    if (!result.ok || !result.resume) {
      ctx().toast(result.error ?? '导入失败', 'error')
      return
    }
    const name = result.resume.source?.name ?? '文件'
    ctx().toast(`已导入 ${name}，${fmtNum(result.resume.text.length)} 字，可直接编辑后再保存`)
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`导入失败：${String(error)}`, 'error')
  } finally {
    if (button) {
      button.disabled = false
      button.textContent = idle
    }
  }
}

/* ---------- 动作 ---------- */

async function patchSettings(patch: Partial<Settings>, message?: string): Promise<void> {
  try {
    await needApi().updateSettings(patch)
    if (message) ctx().toast(message)
  } catch (error) {
    ctx().toast(`设置保存失败：${String(error)}`, 'error')
    return
  }
  await ctx().refresh()
}

function applyPreset(url: string): void {
  const input = byInput('setBaseURL')
  if (input) input.value = url
  void patchSettings({ baseURL: url }, '已填入预设地址，Key 不动')
}

async function saveApiKey(): Promise<void> {
  const input = byInput('setApiKey')
  if (!input) return
  const value = input.value.trim()
  if (!value) {
    ctx().toast('请先填写 API Key', 'error')
    return
  }
  try {
    await needApi().setApiKey(value)
    input.value = ''
    ctx().toast('API Key 已加密保存')
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`保存 Key 失败：${String(error)}`, 'error')
  }
}

async function testModel(): Promise<void> {
  setHint('modelTestHint', '正在请求模型服务…', null)
  try {
    const result = await needApi().testModel()
    setHint('modelTestHint', result.message, result.ok ? 'ok' : 'error')
    ctx().toast(result.message, result.ok ? 'ok' : 'error')
  } catch (error) {
    setHint('modelTestHint', `测试失败：${String(error)}`, 'error')
  }
}

/** 简历是纯文本，整段覆盖保存：没有增量合并的语义，也会让「清空」变得含糊。 */
async function saveResume(): Promise<void> {
  const area = byTextarea('resumeText')
  if (!area) return
  const text = area.value.trim()
  const save = byButton('resumeSave')
  if (save) save.disabled = true
  try {
    await needApi().saveResume(text)
    ctx().toast(text ? `简历已保存（${fmtNum(text.length)} 字符）` : '简历已清空，匹配度不会再用它评估')
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`保存简历失败：${String(error)}`, 'error')
    syncResume()
  }
}

async function testServer(): Promise<void> {
  setHint('serverTestHint', '正在请求 /api/health…', null)
  try {
    const result = await needApi().testServer()
    setHint('serverTestHint', result.message, result.ok ? 'ok' : 'error')
    ctx().toast(result.message, result.ok ? 'ok' : 'error')
  } catch (error) {
    setHint('serverTestHint', `测试失败：${String(error)}`, 'error')
  }
}

async function copyToken(): Promise<void> {
  const token = settings()?.token ?? ''
  if (!token) {
    ctx().toast('还没有生成 Token，重启应用后再试', 'error')
    return
  }
  const ok = await copyText(token)
  ctx().toast(ok ? '配对 Token 已复制' : '复制失败，请手动选中', ok ? 'ok' : 'error')
}

async function openDir(): Promise<void> {
  try {
    await needApi().openDataDir()
  } catch (error) {
    ctx().toast(`打开文件夹失败：${String(error)}`, 'error')
  }
}

async function prune(): Promise<void> {
  try {
    const removed = await needApi().pruneCaptures()
    setHint('pruneHint', removed ? `已清理 ${removed} 条过期原文。` : '没有需要清理的原文。', removed ? 'ok' : null)
    ctx().toast(removed ? `已清理 ${removed} 条过期原文` : '没有需要清理的原文')
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`清理失败：${String(error)}`, 'error')
  }
}

/* ---------- 小工具 ---------- */

function setInput(id: string, value: string): void {
  const node = byInput(id)
  if (!node) return
  if (document.activeElement === node) return
  node.value = value
}

function setChecked(id: string, checked: boolean): void {
  const node = byInput(id)
  if (!node) return
  if (node.checked !== checked) node.checked = checked
}

function setStateText(id: string, text: string, ok: boolean): void {
  const node = byId(id)
  if (!node) return
  node.textContent = text
  node.classList.toggle('is-ok', ok)
  node.classList.toggle('is-off', !ok)
}

function setDot(id: string, on: boolean): void {
  byId(id)?.classList.toggle('is-off', !on)
}

function setHint(id: string, text: string, tone: 'ok' | 'error' | null): void {
  const node = byId(id)
  if (!node) return
  node.textContent = text
  node.classList.toggle('is-ok', tone === 'ok')
  node.classList.toggle('is-error', tone === 'error')
}
