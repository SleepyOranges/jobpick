/* 桌面端交互：列表、详情、队列、设置、弹层 */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const STATUS_COLORS = {
  new: '#A7AFBB',
  applied: '#2A5784',
  interview: '#B27C16',
  offer: '#1B6248',
  rejected: '#B93A24',
  archived: '#C2C8D2',
};
const STATUS_ORDER = ['new', 'applied', 'interview', 'offer', 'rejected', 'archived'];

const state = {
  view: 'list',
  status: 'all',
  collection: 'all',
  city: '',
  source: '',
  query: '',
  sort: 'captured',
  selected: new Set(),
  activeId: null,
  tab: 'fields',
  pending: 3,
  menuColl: null,
  editingColl: null,
  deletingColl: null,
};

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtDate(iso) {
  return String(iso || '').replace('T', ' ').slice(5, 16);
}
function fmtK(n) {
  if (!n) return '—';
  const k = n / 1000;
  return Number.isInteger(k) ? String(k) : k.toFixed(1);
}
function salaryText(job) {
  if (!job.salaryMin && !job.salaryMax) return '面议';
  if (job.salaryMin === job.salaryMax) return `${fmtK(job.salaryMin)}K`;
  return `${fmtK(job.salaryMin)}–${fmtK(job.salaryMax)}K`;
}
function pct(n) { return Math.max(0, Math.min(100, (n / 60000) * 100)); }

function toast(message, kind = 'ok') {
  const wrap = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.kind = kind;
  el.innerHTML = `<span class="ico">${kind === 'error'
    ? '<svg viewBox="0 0 24 24"><path d="M12 4l9 16H3zM12 10v4M12 17v.1"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>'}</span>
    <span>${esc(message)}</span>`;
  wrap.appendChild(el);
  setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 220); }, 2600);
}

async function copyText(text, label = '已复制') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(label); } catch { toast('复制失败，请手动选中', 'error'); }
    ta.remove();
  }
}

/* ---------- 导航 ---------- */
function collName(id) {
  if (!id) return '未归类';
  return COLLECTIONS.find((c) => c.id === id)?.name || '未归类';
}
function countInColl(id) {
  return JOBS.filter((j) => (j.collectionId || null) === (id || null)).length;
}

function renderNav() {
  const all = JOBS.length;
  const counts = { all };
  STATUS_ORDER.forEach((s) => { counts[s] = JOBS.filter((j) => j.status === s).length; });
  const onList = state.view === 'list';

  $('#collNav').innerHTML = `
    <div class="nav-item ${onList && state.collection === 'all' ? 'is-active' : ''}" data-coll="all" role="button" tabindex="0">
      <span class="ni-label"><svg class="ico"><use href="#i-folder"/></svg>全部目录</span>
      <span class="count">${all}</span>
    </div>
    ${COLLECTIONS.map((c) => `
      <div class="nav-item ${onList && state.collection === c.id ? 'is-active' : ''}" data-coll="${esc(c.id)}" role="button" tabindex="0">
        <span class="ni-label"><svg class="ico"><use href="#i-folder"/></svg><span class="ni-text">${esc(c.name)}</span></span>
        <span class="count">${countInColl(c.id)}</span>
        <button class="coll-more" data-coll-open="${esc(c.id)}" aria-label="${esc(c.name)} 的操作" title="重命名或删除">⋯</button>
      </div>`).join('')}
    <div class="nav-item ${onList && state.collection === 'none' ? 'is-active' : ''}" data-coll="none" role="button" tabindex="0">
      <span class="ni-label"><svg class="ico"><use href="#i-inbox"/></svg>未归类</span>
      <span class="count">${countInColl(null)}</span>
    </div>`;

  $('#statusNav').innerHTML = `
    <button class="nav-item ${onList && state.status === 'all' ? 'is-active' : ''}" data-status="all">
      <span class="ni-label">不限状态</span><span class="count">${counts.all}</span>
    </button>
    ${STATUS_ORDER.map((s) => `
      <button class="nav-item ${onList && state.status === s ? 'is-active' : ''}" data-status="${s}">
        <span class="ni-label"><span class="nav-dot" style="background:${STATUS_COLORS[s]}"></span>${STATUS[s].label}</span>
        <span class="count">${counts[s]}</span>
      </button>`).join('')}`;

  $('#pendingCount').textContent = state.pending;
  $('#pendingStrip').hidden = state.pending === 0;
  if (state.pending) {
    $('#pendingStrip').querySelector('b').textContent = `${state.pending} 条采集待处理`;
  }
  $('#pendingNav').classList.toggle('is-active', state.view === 'pending');
  $$('.sidebar [data-view="settings"]').forEach((b) => b.classList.toggle('is-active', state.view === 'settings'));
}

function currentList() {
  let rows = JOBS.slice();
  if (state.collection === 'none') rows = rows.filter((j) => !j.collectionId);
  else if (state.collection !== 'all') rows = rows.filter((j) => j.collectionId === state.collection);
  if (state.status !== 'all') rows = rows.filter((j) => j.status === state.status);
  if (state.city) rows = rows.filter((j) => j.city === state.city);
  if (state.source) rows = rows.filter((j) => j.source === state.source);
  if (state.query) {
    const q = state.query.toLowerCase();
    rows = rows.filter((j) =>
      [j.company, j.title, j.city, j.district, j.skills.join(' '), j.notes]
        .join(' ').toLowerCase().includes(q));
  }
  if (state.sort === 'captured') rows.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  if (state.sort === 'salary') rows.sort((a, b) => (b.salaryMax || 0) - (a.salaryMax || 0));
  if (state.sort === 'company') rows.sort((a, b) => a.company.localeCompare(b.company, 'zh'));
  return rows;
}

/* ---------- 筛选 ---------- */
function initFilters() {
  const cities = [...new Set(JOBS.map((j) => j.city))];
  const sources = [...new Set(JOBS.map((j) => j.source))];
  $('#cityFilter').innerHTML = '<option value="">全部城市</option>' +
    cities.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('#sourceFilter').innerHTML = '<option value="">全部来源</option>' +
    sources.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
}
function renderFilterChips() {
  const chips = [];
  if (state.collection !== 'all') {
    chips.push(['collection', collName(state.collection === 'none' ? null : state.collection)]);
  }
  if (state.status !== 'all') chips.push(['status', STATUS[state.status].label]);
  if (state.city) chips.push(['city', state.city]);
  if (state.source) chips.push(['source', state.source]);
  if (state.query) chips.push(['query', `“${state.query}”`]);

  $('#activeFilters').innerHTML = chips.map(([key, label]) => `
    <span class="filter-tag">${esc(label)}
      <button data-clear="${key}" aria-label="移除筛选">✕</button>
    </span>`).join('');
  $('#resetFilters').hidden = chips.length === 0;
}

/* ---------- 列表 ---------- */
function fillBatchCollections() {
  const sel = $('#batchCollection');
  if (!sel) return;
  sel.innerHTML = '<option value="">目录…</option><option value="none">未归类</option>' +
    COLLECTIONS.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  sel.value = '';
}

function renderTable() {
  const rows = currentList();
  const total = JOBS.length;

  const inColl = state.collection !== 'all';
  const collLabel = inColl ? collName(state.collection === 'none' ? null : state.collection) : '';
  const title = state.status === 'all'
    ? (collLabel || '全部岗位')
    : (collLabel ? `${collLabel} · ${STATUS[state.status].label}` : STATUS[state.status].label);
  $('#listTitle').textContent = title;
  $('#listCount').textContent = rows.length === total ? `${total} 条` : `${rows.length} / ${total} 条`;
  $('#tableSummary').textContent = rows.length === total
    ? `已显示全部 ${total} 条`
    : `已显示 ${rows.length} 条，共 ${total} 条`;

  const searchEl = $('#searchInput');
  if (document.activeElement !== searchEl && searchEl.value !== state.query) {
    searchEl.value = state.query;
  }

  $('#cityFilter').value = state.city;
  $('#sourceFilter').value = state.source;
  $('#sortFilter').value = state.sort;
  fillBatchCollections();
  renderFilterChips();

  if (!rows.length) {
    $('#tableWrap').innerHTML = `
      <div class="empty">
        <span class="glyph"><svg class="ico" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.2"/><path d="M15.2 15.2L20 20"/></svg></span>
        <h3>没有匹配的岗位</h3>
        <p>换个关键词，或者清空筛选看看全部 ${total} 条记录。</p>
        <button class="btn btn-sm" data-action="reset-all">清空筛选</button>
      </div>`;
    $('#checkAll')?.remove();
    updateBatchBar();
    return;
  }

  const allSelected = rows.every((j) => state.selected.has(j.id));
  const someSelected = rows.some((j) => state.selected.has(j.id));

  $('#tableWrap').innerHTML = `
    <table class="jobs">
      <thead>
        <tr>
          <th class="col-check"><input type="checkbox" class="check" id="checkAll" aria-label="选择全部" ${allSelected ? 'checked' : ''}></th>
          <th class="col-company">公司</th>
          <th>岗位</th>
          <th class="col-salary">月薪</th>
          <th class="col-city">城市</th>
          <th class="col-status">状态</th>
          <th class="col-date">采集时间</th>
          <th class="col-more"></th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((j) => rowHtml(j)).join('')}
      </tbody>
    </table>`;

  const checkAll = $('#checkAll');
  if (checkAll) { checkAll.checked = allSelected; checkAll.indeterminate = !allSelected && someSelected; }
  updateBatchBar();
}

function rowHtml(j) {
  const sel = state.selected.has(j.id);
  const salary = j.salaryMin
    ? `<div class="salary-line"><span class="salary-val num">${salaryText(j)}</span>${j.salaryMonths ? `<span class="salary-months">${j.salaryMonths} 薪</span>` : ''}</div>
       <div class="ruler" data-type="month"><span class="track"></span><span class="fill" style="left:${pct(j.salaryMin)}%;width:${Math.max(2, pct(j.salaryMax) - pct(j.salaryMin))}%"></span></div>`
    : `<div class="salary-line"><span class="salary-negotiable">${esc(j.salaryRaw || '面议')}</span></div>`;

  return `
    <tr data-id="${j.id}" class="${sel ? 'is-selected' : ''}">
      <td><input type="checkbox" class="check row-check" data-id="${j.id}" aria-label="选择 ${esc(j.title)}" ${sel ? 'checked' : ''}></td>
      <td>
        <div class="cell-company">
          <span class="co-name">${esc(j.company)}</span>
          <span class="co-source">${esc(j.source)}</span>
        </div>
      </td>
      <td>
        <div class="cell-job">
          <div class="job-title">${esc(j.title)}</div>
          <div class="job-sub">${esc(j.experience || '经验不限')} · ${esc(j.education || '学历不限')}${j.duplicateOf ? ' · <span class="dup">疑似重复</span>' : ''}</div>
        </div>
      </td>
      <td><div class="cell-salary">${salary}</div></td>
      <td><div class="cell-city">${esc(j.city)}<div class="district">${esc(j.district || '')}</div></div></td>
      <td>${statusCell(j)}</td>
      <td><div class="cell-date">${fmtDate(j.capturedAt)}</div></td>
      <td>
        <button class="row-more" data-detail="${j.id}" aria-label="查看详情">
          <svg class="ico" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>
        </button>
      </td>
    </tr>`;
}

function statusCell(j) {
  return `<div class="status-cell" data-status="${j.status}">
    <span class="dot"></span>
    <select data-status-id="${j.id}" aria-label="修改状态">
      ${STATUS_ORDER.map((s) => `<option value="${s}" ${j.status === s ? 'selected' : ''}>${STATUS[s].label}</option>`).join('')}
    </select>
  </div>`;
}

function updateBatchBar() {
  const count = state.selected.size;
  const bar = $('#batchBar');
  bar.hidden = count === 0;
  $('#selCount').textContent = count;
  $('#exportSelectedCount').textContent = count;
}

/* ---------- 详情 ---------- */
function openDetail(id) {
  state.activeId = id;
  state.tab = 'fields';
  setView('detail');
}

function confLabel(conf) {
  return { high: '高', medium: '中', low: '低', manual: '人工' }[conf] || '低';
}

function fieldHtml(job, field) {
  const value = job[field.key];
  const conf = job.confidence[field.key] || 'low';
  const quote = job.evidence[field.key];
  const missing = value == null || value === '';
  let evidence;

  if (conf === 'manual') {
    evidence = `<p class="evidence is-manual">已人工填写，保存后保持「人工」标记</p>`;
  } else if (quote) {
    const short = quote.length > 78 ? `${quote.slice(0, 78)}…` : quote;
    evidence = `<p class="evidence"><span class="ev-quote">原文「${esc(short)}」</span></p>`;
  } else if (conf === 'medium') {
    evidence = `<p class="evidence is-meta">来自页面元数据或链接，正文中未出现</p>`;
  } else {
    evidence = `<p class="evidence is-missing">原文中未找到，已置空 · 仅保留置信度供排查</p>`;
  }

  let control;
  const labelId = `lbl-${field.key}`;
  if (field.type === 'textarea') {
    control = `<textarea class="textarea" data-field="${field.key}" aria-labelledby="${labelId}" placeholder="${esc(field.placeholder || '原文未提供')}">${esc(value || '')}</textarea>`;
  } else if (field.type === 'tags') {
    const tags = Array.isArray(value) ? value : [];
    control = `<div class="tag-editor" data-field="${field.key}" data-type="tags" role="group" aria-labelledby="${labelId}">
      ${tags.map((t) => `<span class="tag">${esc(t)}<button data-remove-tag aria-label="移除标签">✕</button></span>`).join('')}
      <input type="text" placeholder="添加标签…" aria-label="添加标签">
    </div>`;
  } else {
    control = `<input class="input" data-field="${field.key}" aria-labelledby="${labelId}" type="${field.type === 'number' ? 'number' : 'text'}"
      value="${esc(value ?? '')}" placeholder="${esc(field.placeholder || '原文未提供')}">`;
  }

  return `<div class="field ${field.half ? 'half' : ''}" data-field-wrap="${field.key}">
    <div class="field-head">
      <span class="field-label" id="${labelId}">${esc(field.label)}</span>
      <span class="conf" data-conf="${conf}">${confLabel(conf)}</span>
    </div>
    ${control}
    ${evidence}
  </div>`;
}

function dupCard(job) {
  const orig = JOBS.find((j) => j.id === job.duplicateOf);
  if (!orig) return '';
  return `<section class="rail-card is-dup">
    <h3><svg class="ico"><use href="#i-alert"/></svg>疑似重复</h3>
    <p class="dup-text">与「${esc(orig.company)} · ${esc(orig.title)}」的公司、岗位与城市相同。原记录采集自 ${esc(orig.source)}，字段更完整。</p>
    <div class="dup-actions">
      <button class="btn btn-sm btn-primary" data-action="merge-dup">合并</button>
      <button class="btn btn-sm" data-action="open-original">查看原记录</button>
      <button class="btn btn-sm btn-ghost" data-action="ignore-dup">忽略</button>
    </div>
  </section>`;
}

function renderDetail() {
  const job = JOBS.find((j) => j.id === state.activeId);
  if (!job) { setView('list'); return; }

  const statusHtml = `<div class="status-cell" data-status="${job.status}">
      <span class="dot"></span>
      <select id="detailStatus" aria-label="修改状态">
        ${STATUS_ORDER.map((s) => `<option value="${s}" ${job.status === s ? 'selected' : ''}>${STATUS[s].label}</option>`).join('')}
      </select>
    </div>`;

  const salaryBlock = job.salaryMin
    ? `<div class="salary-big num">${salaryText(job)}<span class="per">/ 月</span></div>
       <div class="salary-sub">${job.salaryMonths ? `${job.salaryMonths} 薪 · ` : ''}年包 <span class="num">${job.annualMin}–${job.annualMax}</span> 万</div>
       <div class="salary-raw">原文 <q>${esc(job.salaryRaw)}</q></div>`
    : `<div class="salary-unparsed">${esc(job.salaryRaw || '未提供薪资')}</div>
       <div class="salary-raw">未能从原文解析数值，保留原文</div>`;

  const groups = FIELD_GROUPS.map((g) => `
    <section class="fgroup">
      <div class="fgroup-head"><h2>${esc(g.title)}</h2><span>${g.fields.length} 个字段</span></div>
      <div class="fgrid">${g.fields.map((f) => fieldHtml(job, f)).join('')}</div>
    </section>`).join('');

  const evidenceCount = Object.keys(job.evidence).length;
  const fieldCount = FIELD_GROUPS.reduce((n, g) => n + g.fields.length, 0);

  const detailBody = state.tab === 'fields' ? `
    <div class="detail-body">
      <div class="field-col">${groups}</div>
      <aside class="rail">
        ${job.duplicateOf ? dupCard(job) : ''}
        <section class="rail-card">
          <h3>跟进</h3>
          <div class="rail-field">
            <span class="label">目录</span>
            <select class="select coll-select" id="detailCollection" aria-label="修改目录">
              <option value="none" ${!job.collectionId ? 'selected' : ''}>未归类</option>
              ${COLLECTIONS.map((c) => `<option value="${esc(c.id)}" ${job.collectionId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="rail-field">
            <span class="label">状态</span>
            ${statusHtml}
          </div>
          <div class="rail-field">
            <span class="label">标签</span>
            <div class="rail-taglist tag-editor" data-field="tags" data-type="tags">
              ${(job.tags || []).map((t) => `<span class="tag">${esc(t)}<button data-remove-tag>✕</button></span>`).join('')}
              <input type="text" placeholder="添加标签…" aria-label="添加标签">
            </div>
          </div>
          <div class="rail-field">
            <span class="label">备注</span>
            <textarea class="textarea" data-field="notes" placeholder="记下面试时间、内推人、薪资谈判…">${esc(job.notes || '')}</textarea>
          </div>
        </section>

        <section class="rail-card">
          <h3>薪资解析</h3>
          <div class="kv">
            <div><dt>原文</dt><dd>${esc(job.salaryRaw || '—')}</dd></div>
            <div><dt>月薪</dt><dd class="num">${job.salaryMin ? `${job.salaryMin.toLocaleString()} – ${job.salaryMax.toLocaleString()}` : '—'}</dd></div>
            <div><dt>薪月数</dt><dd class="num">${job.salaryMonths || '—'}</dd></div>
            <div><dt>年包</dt><dd class="num">${job.annualMin ? `${job.annualMin} – ${job.annualMax} 万` : '—'}</dd></div>
          </div>
          <p class="rail-note">数值由 salary.ts 从原文计算，不采用模型返回的值。</p>
        </section>

        <section class="rail-card">
          <h3>采集信息</h3>
          <div class="kv">
            <div><dt>来源</dt><dd>${esc(job.source)}</dd></div>
            <div><dt>采集时间</dt><dd class="num">${fmtDate(job.capturedAt)}</dd></div>
            <div><dt>采集 ID</dt><dd class="mono">${esc(job.captureId.slice(0, 8))}…</dd></div>
            <div><dt>原文长度</dt><dd class="${job.sourceExpired ? 'is-expired' : 'num'}">${job.sourceExpired ? '已过期' : `${job.raw.length.toLocaleString()} 字符`}</dd></div>
            <div><dt>抽取方式</dt><dd>${job.extract === 'jsonld' ? 'JSON-LD 快路径' : '模型抽取'}</dd></div>
          </div>
          <div class="provenance">
            <svg class="ico"><use href="#i-spark"/></svg>
            <span>${job.extract === 'jsonld' ? '未调用模型 · 结构化结果来自页面结构' : 'deepseek-chat · 6.2 秒 · temperature 0'}</span>
          </div>
          <button class="link-btn rail-link" data-action="open-external" style="margin-top:9px">
            <svg class="ico"><use href="#i-external"/></svg>${esc(new URL(job.sourceUrl).hostname)}
          </button>
        </section>

        <section class="rail-card">
          <h3>附件 <span class="count">${job.attachments.length}</span></h3>
          ${job.attachments.length
            ? job.attachments.map((a) => `<div class="attachment"><svg class="ico"><use href="#i-file"/></svg><span>${esc(a)}</span><span class="size">PDF</span></div>`).join('')
            : '<p class="rail-empty">采集时未发现附件链接</p>'}
        </section>
      </aside>
    </div>` : sourceHtml(job);

  $('#view-detail').innerHTML = `
    <div class="detail-top">
      <button class="link-btn back" data-view="list"><svg class="ico"><use href="#i-arrow-left"/></svg>岗位库</button>
      <div class="detail-actions">
        <button class="btn btn-primary" data-action="save">保存</button>
        ${job.sourceExpired
          ? `<button class="btn is-disabled" data-action="reextract" aria-disabled="true" title="原文已过期（保留 180 天），无法重新抽取"><svg class="ico"><use href="#i-refresh"/></svg>重新抽取</button>`
          : `<button class="btn" data-action="reextract" title="用保存的原文重跑，不重新访问网页"><svg class="ico"><use href="#i-refresh"/></svg>重新抽取</button>`}
        <button class="btn" data-action="open-external"><svg class="ico"><use href="#i-external"/></svg>在浏览器打开</button>
        <button class="btn btn-icon" data-action="delete" aria-label="删除岗位" title="删除岗位">
          <svg class="ico"><use href="#i-trash"/></svg>
        </button>
      </div>
    </div>

    <header class="detail-head">
      <div>
        <div class="dh-kicker">
          <span class="co">${esc(job.company)}</span>
          <span class="stamp" data-status="${job.status}">${STATUS[job.status].label}</span>
          <span class="dotsep"></span>
          <span>采集于 ${fmtDate(job.capturedAt)}</span>
          <span class="dotsep"></span>
          <span>${esc(job.source)}</span>
        </div>
        <h1 class="dh-title">${esc(job.title)}</h1>
        <dl class="meta-grid">
          <div class="meta-item"><dt>城市</dt><dd>${esc(job.city)}${job.district ? ` · ${esc(job.district)}` : ''}</dd></div>
          <div class="meta-item"><dt>经验</dt><dd>${esc(job.experience || '不限')}</dd></div>
          <div class="meta-item"><dt>学历</dt><dd>${esc(job.education || '不限')}</dd></div>
          <div class="meta-item"><dt>招聘</dt><dd>${job.headcount ? `${job.headcount} 人` : '未说明'}</dd></div>
          <div class="meta-item"><dt>类型</dt><dd>${esc(job.jobType || '未说明')}</dd></div>
        </dl>
      </div>
      <div class="dh-salary">${salaryBlock}</div>
    </header>

    <div class="detail-tabs">
      <button class="tab ${state.tab === 'fields' ? 'is-active' : ''}" data-tab="fields">字段</button>
      <button class="tab ${state.tab === 'source' ? 'is-active' : ''}" data-tab="source">原文与证据</button>
      <span class="tab-meta">${evidenceCount} / ${fieldCount} 个字段有原文证据</span>
    </div>

    ${detailBody}`;
}

function sourceHtml(job) {
  if (job.sourceExpired) {
    return `
      <div class="source-wrap">
        <div class="source-expired">
          <span class="se-glyph"><svg class="ico"><use href="#i-clock"/></svg></span>
          <h3>原文已过期</h3>
          <p>正文超过保留天数（默认 180 天），已从 <code>captures.jsonl</code> 清理。字段、证据与状态都还在，只是没法再对照原文，也不能重新抽取。</p>
          <button class="btn btn-sm" data-view="settings">调整保留天数</button>
        </div>
      </div>`;
  }
  let html = esc(job.raw);
  const quotes = [...new Set(Object.values(job.evidence))]
    .filter((q) => q && q.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const q of quotes) {
    const eq = esc(q);
    html = html.split(eq).join(`<mark>${eq}</mark>`);
  }
  return `
    <div class="source-wrap">
      <div class="source-bar">
        <span class="source-badge ${job.extract === 'jsonld' ? '' : 'model'}">
          <svg class="ico"><use href="#i-spark"/></svg>
          ${job.extract === 'jsonld' ? 'JSON-LD 快路径 · 未调用模型' : '模型抽取 · deepseek-chat'}
        </span>
        <span class="source-badge ${job.truncated ? 'truncated' : ''}">
          ${job.truncated ? '已截断至 12,000 字符' : `${job.raw.length.toLocaleString()} 字符 · 未截断`}
        </span>
        <span class="grow"></span>
        <button class="btn btn-sm" data-action="copy-raw"><svg class="ico"><use href="#i-copy"/></svg>复制原文</button>
      </div>
      <div class="paper"><pre class="rawtext">${html}</pre></div>
      <div class="source-legend"><span class="swatch"></span>高亮处是模型给出的 evidence，逐字回查原文；对不上的字段已置空。</div>
      <p class="source-hint">「重新抽取」会用这段保存下来的原文重跑，不会重新访问网页。换模型、改提示词后可以直接验证效果；原文默认保留 180 天。</p>
    </div>`;
}

/* ---------- 队列 ---------- */
function queueStateLabel(item) {
  if (item.state === 'processing') return `<span class="spinner"></span><span>抽取中</span><span class="tiny muted">${item.progress}%</span>`;
  if (item.state === 'queued') return `<svg class="ico"><use href="#i-clock"/></svg><span>${item.note.split(' · ')[0]}</span>`;
  if (item.state === 'failed') return `<svg class="ico" style="color:var(--red)"><use href="#i-alert"/></svg><span style="color:var(--red)">抽取失败</span>`;
  return `<svg class="ico" style="color:var(--green)"><use href="#i-check"/></svg><span style="color:var(--green)">已入库</span>`;
}

function renderQueue() {
  const pending = PENDING.filter((p) => p.state === 'processing' || p.state === 'queued').length;
  const failed = PENDING.filter((p) => p.state === 'failed').length;
  state.pending = pending;
  $('#pendingCount').textContent = pending;
  $('#queueCount').textContent = `${pending} 条排队${failed ? ` · ${failed} 条失败` : ''}`;
  $('#pendingStrip').hidden = pending === 0;
  if (pending) $('#pendingStrip').querySelector('b').textContent = `${pending} 条采集待处理`;

  $('#queue').innerHTML = PENDING.map((item) => `
    <div class="qrow ${item.state === 'processing' ? 'is-processing' : ''} ${item.state === 'failed' ? 'is-failed' : ''}" data-qid="${item.id}">
      <div class="q-time">${item.at}</div>
      <div class="q-main">
        <div class="q-title">
          <span>${esc(item.title)}</span>
          ${item.jsonLd ? '<span class="q-badge l0">JSON-LD</span>' : ''}
          <span class="q-badge">${esc(item.source)}</span>
        </div>
        <div class="q-sub">
          <span class="u">${esc(item.url)}</span>
          <span>·</span>
          <span>${item.size.toLocaleString()} 字符</span>
        </div>
        ${item.state === 'failed' ? `<div class="q-error">${esc(item.note)}</div>` : ''}
      </div>
      <div class="q-state">
        ${queueStateLabel(item)}
        ${item.state === 'processing' ? `<span class="qbar"><i style="width:${item.progress}%"></i></span>` : ''}
      </div>
      <div class="q-actions">
        ${item.state === 'failed'
          ? `<button class="btn" data-retry="${item.id}">重试</button><button class="btn btn-icon" data-drop="${item.id}" title="丢弃"><svg class="ico"><use href="#i-trash"/></svg></button>`
          : item.state === 'done'
            ? `<button class="btn" data-open-job="j-01">查看</button>`
            : `<button class="btn" data-raw="${item.id}">原文</button>`}
      </div>
    </div>`).join('');
}

function retryItem(id) {
  const item = PENDING.find((p) => p.id === id);
  if (!item) return;
  item.state = 'queued';
  item.note = '排队第 1 位 · 已重新加入队列';
  item.progress = 0;
  renderQueue();
  toast('已重新加入队列');
  setTimeout(() => {
    item.state = 'processing'; item.progress = 24; item.note = '模型抽取中'; renderQueue();
    setTimeout(() => {
      item.state = 'done'; item.progress = 100; item.note = '已入库 · 用时 3.8 秒'; renderQueue();
      toast('抽取完成，已入库');
    }, 1600);
  }, 700);
}

/* ---------- 视图切换 ---------- */
function setView(view, { hash = true } = {}) {
  state.view = view;
  ['list', 'detail', 'pending', 'settings'].forEach((v) => {
    const el = $(`#view-${v}`);
    if (el) el.hidden = v !== view;
  });
  if (view === 'list') {
    renderTable();
    renderNav();
  }
  if (view === 'detail') {
    renderDetail();
    $('#view-detail').scrollTop = 0;
    renderNav();
  }
  if (view === 'pending') { renderQueue(); renderNav(); }
  if (view === 'settings') { renderNav(); }
  if (hash && location.hash !== `#${view}`) {
    history.replaceState(null, '', `#${view}`);
  }
}

/* ---------- 弹层 ---------- */
function openModal(id) {
  closeModals();
  $('#scrim').classList.add('is-open');
  $(`#${id}`).classList.add('is-open');
  const focusable = $(`#${id}`).querySelector('input:not([type=hidden]), textarea, select')
    || $(`#${id}`).querySelector('button');
  if (focusable) setTimeout(() => focusable.focus(), 120);
}
function closeModals() {
  $('#scrim').classList.remove('is-open');
  $$('.modal').forEach((m) => m.classList.remove('is-open'));
}

/* ---------- 事件 ---------- */
document.addEventListener('click', (e) => {
  const t = e.target;

  if (!t.closest('#collMenu') && !t.closest('.coll-more')) closeCollMenu();

  const viewBtn = t.closest('[data-view]');
  if (viewBtn) { setView(viewBtn.dataset.view); return; }

  const collMore = t.closest('.coll-more');
  if (collMore) { openCollMenu(collMore, collMore.dataset.collOpen); return; }

  const collItem = t.closest('#collNav [data-coll]');
  if (collItem) {
    state.collection = collItem.dataset.coll;
    state.selected.clear();
    closeCollMenu();
    setView('list');
    return;
  }

  const collAction = t.closest('[data-coll-action]');
  if (collAction) {
    const coll = COLLECTIONS.find((c) => c.id === state.menuColl);
    closeCollMenu();
    if (!coll) return;
    if (collAction.dataset.collAction === 'rename') openCollectionModal(coll);
    else openCollectionDelete(coll);
    return;
  }

  const statusNav = t.closest('#statusNav [data-status]');
  if (statusNav) {
    state.status = statusNav.dataset.status;
    state.selected.clear();
    setView('list');
    return;
  }

  const action = t.closest('[data-action]')?.dataset.action;
  if (action) {
    if (action === 'paste') OPEN_PASTE();
    if (action === 'pairing') openModal('modal-pairing');
    if (action === 'export') openExport();
    if (action === 'export-selected') { openExport('selected'); }
    if (action === 'do-export') doExport();
    if (action === 'save') saveDetail();
    if (action === 'reextract') {
      const job = JOBS.find((j) => j.id === state.activeId);
      if (job?.sourceExpired) toast('原文已过期，无法重新抽取', 'error');
      else toast('已重新加入待处理，使用保存的原文重跑');
    }
    if (action === 'new-collection') openCollectionModal(null);
    if (action === 'submit-collection') submitCollection();
    if (action === 'confirm-collection-del') confirmCollectionDelete();
    if (action === 'open-original') {
      const job = JOBS.find((j) => j.id === state.activeId);
      if (job?.duplicateOf) openDetail(job.duplicateOf);
    }
    if (action === 'merge-dup') {
      const idx = JOBS.findIndex((j) => j.id === state.activeId);
      if (idx >= 0) JOBS.splice(idx, 1);
      setView('list');
      renderNav();
      toast('已合并到原记录，保留字段更完整的一条');
    }
    if (action === 'ignore-dup') {
      const job = JOBS.find((j) => j.id === state.activeId);
      if (job) delete job.duplicateOf;
      renderDetail();
      renderTable();
      toast('已忽略重复提示');
    }
    if (action === 'open-external') { toast('已在系统浏览器中打开原网页'); }
    if (action === 'delete') openModal('modal-delete');
    if (action === 'confirm-delete') deleteCurrent();
    if (action === 'copy-token') copyText($('#tokenValue').textContent.trim(), 'Token 已复制');
    if (action === 'copy-ext-path') copyText('D:\\projects\\智能拉取招聘信息\\ext', '扩展目录已复制');
    if (action === 'copy-raw') {
      const job = JOBS.find((j) => j.id === state.activeId);
      if (!job?.raw) toast('原文已过期，没有可复制的正文', 'error');
      else copyText(job.raw, '原文已复制');
    }
    if (action === 'test-model') testModel();
    if (action === 'toggle-key') toggleKey();
    if (action === 'backup') toast('备份已生成：岗位拾取-备份-2025-03-11.zip');
    if (action === 'open-dir') toast('已打开数据目录');
    if (action === 'save-settings') toast('设置已保存');
    if (action === 'submit-paste') submitPaste();
    if (action === 'reset-all') resetFilters();
    if (action === 'clear-selection') { state.selected.clear(); renderTable(); }
    if (action === 'retry-all') {
      const failed = PENDING.filter((p) => p.state === 'failed');
      if (!failed.length) toast('没有失败的采集');
      else { failed.forEach((p) => retryItem(p.id)); }
    }
    if (action === 'do-export') return;
    return;
  }

  if (t.closest('[data-close]')) { closeModals(); return; }

  if (t.closest('#scrim')) { closeModals(); return; }

  const retryBtn = t.closest('[data-retry]');
  if (retryBtn) { retryItem(retryBtn.dataset.retry); return; }
  const dropBtn = t.closest('[data-drop]');
  if (dropBtn) {
    const i = PENDING.findIndex((p) => p.id === dropBtn.dataset.drop);
    PENDING.splice(i, 1);
    renderQueue();
    toast('已丢弃这条采集');
    return;
  }
  if (t.closest('[data-open-job]')) { setView('list'); openDetail('j-01'); return; }
  if (t.closest('[data-raw]')) { toast('原文保存在 captures.jsonl，可在设置里打开数据目录'); return; }

  const preset = t.closest('[data-preset]');
  if (preset) {
    if (preset.dataset.preset === 'deepseek') {
      $('#baseURL').value = 'https://api.deepseek.com/v1';
      $('#modelName').value = 'deepseek-chat';
      toast('已填入 DeepSeek 预设');
    } else {
      $('#baseURL').value = 'http://127.0.0.1:11434/v1';
      $('#modelName').value = 'qwen2.5:7b';
      toast('已填入本地 Ollama 预设，正文不会离开这台电脑');
    }
    return;
  }

  const clear = t.closest('[data-clear]');
  if (clear) {
    const key = clear.dataset.clear;
    if (key === 'collection') state.collection = 'all';
    else if (key === 'status') state.status = 'all';
    else if (key === 'city') state.city = '';
    else if (key === 'source') state.source = '';
    else if (key === 'query') state.query = '';
    renderTable(); renderNav();
    return;
  }

  if (t.closest('#resetFilters')) { resetFilters(); return; }

  // 行内状态
  if (t.matches('[data-remove-tag]')) {
    t.closest('.tag').remove();
    return;
  }

  const detailBtn = t.closest('[data-detail]');
  if (detailBtn) { openDetail(detailBtn.dataset.detail); return; }

  const row = t.closest('tr[data-id]');
  if (row) {
    if (t.closest('select, input, button, a, .status-cell')) return;
    openDetail(row.dataset.id);
    return;
  }

  const tab = t.closest('[data-tab]');
  if (tab) {
    state.tab = tab.dataset.tab;
    renderDetail();
    $('#view-detail').scrollTop = 0;
    return;
  }

  const addTag = t.closest('.tag-add');
  if (addTag) { addTag.parentElement.querySelector('input')?.focus(); return; }
});

function resetFilters() {
  state.status = 'all';
  state.city = '';
  state.source = '';
  state.query = '';
  renderTable();
  renderNav();
}

/* 表头 / 行内勾选 */
document.addEventListener('change', (e) => {
  const t = e.target;

  if (t.id === 'checkAll') {
    const rows = currentList();
    if (t.checked) rows.forEach((j) => state.selected.add(j.id));
    else rows.forEach((j) => state.selected.delete(j.id));
    renderTable();
    return;
  }

  if (t.classList.contains('row-check')) {
    if (t.checked) state.selected.add(t.dataset.id);
    else state.selected.delete(t.dataset.id);
    const row = t.closest('tr');
    row.classList.toggle('is-selected', t.checked);
    const rows = currentList();
    const all = rows.every((j) => state.selected.has(j.id));
    const some = rows.some((j) => state.selected.has(j.id));
    const ca = $('#checkAll');
    if (ca) { ca.checked = all; ca.indeterminate = !all && some; }
    updateBatchBar();
    return;
  }

  if (t.matches('[data-status-id]')) {
    const job = JOBS.find((j) => j.id === t.dataset.statusId);
    if (job) {
      job.status = t.value;
      renderTable();
      renderNav();
      toast(`状态已改为「${STATUS[t.value].label}」`);
    }
    return;
  }

  if (t.id === 'detailStatus') {
    const job = JOBS.find((j) => j.id === state.activeId);
    if (job) {
      job.status = t.value;
      renderDetail();
      renderNav();
      toast(`状态已改为「${STATUS[t.value].label}」`);
    }
    return;
  }

  if (t.id === 'batchStatus' && t.value) {
    const nextStatus = t.value;
    const label = STATUS[nextStatus].label;
    const n = state.selected.size;
    state.selected.forEach((id) => {
      const job = JOBS.find((j) => j.id === id);
      if (job) job.status = nextStatus;
    });
    state.selected.clear();
    t.value = '';
    renderTable();
    renderNav();
    toast(`${n} 条记录已改为「${label}」`);
    return;
  }

  if (t.id === 'detailCollection') {
    const job = JOBS.find((j) => j.id === state.activeId);
    if (job) {
      job.collectionId = t.value === 'none' ? null : t.value;
      renderDetail();
      renderNav();
      toast(`已归入「${collName(job.collectionId)}」`);
    }
    return;
  }

  if (t.id === 'batchCollection' && t.value) {
    const target = t.value === 'none' ? null : t.value;
    const n = state.selected.size;
    state.selected.forEach((id) => {
      const job = JOBS.find((j) => j.id === id);
      if (job) job.collectionId = target;
    });
    state.selected.clear();
    t.value = '';
    renderTable();
    renderNav();
    toast(`${n} 条记录已归入「${collName(target)}」`);
    return;
  }
});

/* 输入筛选 */
$('#searchInput').addEventListener('input', (e) => {
  state.query = e.target.value.trim();
  renderTable();
});
$('#cityFilter').addEventListener('change', (e) => { state.city = e.target.value; renderTable(); });
$('#sourceFilter').addEventListener('change', (e) => { state.source = e.target.value; renderTable(); });
$('#sortFilter').addEventListener('change', (e) => { state.sort = e.target.value; renderTable(); });

/* 标签编辑器：回车添加 */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#collMenu').hidden) { closeCollMenu(); return; }
    if ($('.modal.is-open')) { closeModals(); return; }
    if (state.view !== 'list') { setView('list'); }
    return;
  }
  if (e.key === 'Enter' && e.target.id === 'collName') {
    e.preventDefault();
    submitCollection();
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('#collNav [data-coll]')) {
    e.preventDefault();
    e.target.click();
    return;
  }
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
    e.preventDefault();
    if (state.view !== 'list') setView('list');
    $('#searchInput').focus();
    return;
  }
  if (e.key === 'Enter' && e.target.matches('.tag-editor input')) {
    e.preventDefault();
    const value = e.target.value.trim();
    if (!value) return;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.innerHTML = `${esc(value)}<button data-remove-tag>✕</button>`;
    e.target.closest('.tag-editor').insertBefore(tag, e.target);
    e.target.value = '';
  }
});

/* ---------- 保存详情 ---------- */
function saveDetail() {
  const job = JOBS.find((j) => j.id === state.activeId);
  if (!job) return;
  let changed = 0;
  $$('#view-detail [data-field]').forEach((el) => {
    const key = el.dataset.field;
    let next;
    if (el.dataset.type === 'tags') {
      next = $$('.tag', el).map((t) => t.childNodes[0].textContent.trim());
    } else {
      next = el.value.trim();
    }
    const prev = Array.isArray(job[key]) ? job[key].join('\u0001') : String(job[key] ?? '');
    const compare = Array.isArray(next) ? next.join('\u0001') : next;
    if (compare !== prev) {
      changed += 1;
      job[key] = Array.isArray(next) ? next : (next || null);
      job.confidence[key] = 'manual';
      if (key === 'tags') job.tags = next;
    }
  });
  renderDetail();
  renderTable();
  toast(changed ? `已保存，${changed} 个字段标记为人工` : '没有需要保存的修改');
}

/* ---------- 删除 ---------- */
function deleteCurrent() {
  const index = JOBS.findIndex((j) => j.id === state.activeId);
  if (index >= 0) JOBS.splice(index, 1);
  closeModals();
  setView('list');
  renderNav();
  toast('已删除岗位记录，原始捕获仍保留');
}

/* ---------- 粘贴 ---------- */
function OPEN_PASTE() {
  $('#pasteText').value = '';
  $('#pasteUrl').value = '';
  $('#pasteCount').textContent = '0 字符';
  $('#pasteSubmit').disabled = true;
  openModal('modal-paste');
}
$('#pasteText').addEventListener('input', (e) => {
  const n = e.target.value.length;
  $('#pasteCount').textContent = `${n.toLocaleString()} 字符${n > 12000 ? ' · 将截断' : ''}`;
  $('#pasteSubmit').disabled = n < 20;
});
function submitPaste() {
  const text = $('#pasteText').value.trim();
  if (!text) return;
  state.pending += 1;
  PENDING.unshift({
    id: `c-${4830 + PENDING.length}`, title: '粘贴的岗位文本', source: '粘贴',
    url: $('#pasteUrl').value.trim() || '本机粘贴', size: text.length,
    state: 'queued', progress: 0, at: '14:36', jsonLd: false, note: '排队第 1 位',
  });
  closeModals();
  renderQueue();
  renderNav();
  toast('已加入待处理，正在结构化');
}

/* ---------- 导出 ---------- */
function openExport(scope = 'all') {
  $('#exportAllCount').textContent = JOBS.length;
  $('#exportFilteredCount').textContent = currentList().length;
  $('#exportSelectedCount').textContent = state.selected.size;
  const radio = document.querySelector(`input[name="exportScope"][value="${scope}"]`);
  if (radio) radio.checked = true;
  openModal('modal-export');
}
function doExport() {
  const scope = document.querySelector('input[name="exportScope"]:checked')?.value || 'all';
  const n = scope === 'all' ? JOBS.length : scope === 'filtered' ? currentList().length : state.selected.size;
  if (!n) { toast('没有可导出的记录', 'error'); return; }
  closeModals();
  toast(`已导出 ${n} 条到 岗位拾取-2025-03-11.csv`);
}

/* ---------- 设置 ---------- */
function toggleKey() {
  const input = $('#apiKey');
  const btn = document.querySelector('[data-action="toggle-key"]');
  const hidden = input.type === 'password';
  input.type = hidden ? 'text' : 'password';
  btn.textContent = hidden ? '隐藏' : '显示';
}
function testModel() {
  const hint = $('#modelTestHint');
  hint.textContent = '正在请求 ' + ($('#baseURL').value || '…') + ' …';
  hint.style.color = 'var(--ink-3)';
  setTimeout(() => {
    hint.textContent = `连接正常 · 模型 ${$('#modelName').value} 可用 · 延迟 320 ms`;
    hint.style.color = 'var(--green)';
    toast('模型连接正常');
  }, 900);
}

/* ---------- 目录 ---------- */
function openCollMenu(anchor, collId, x, y) {
  const menu = $('#collMenu');
  state.menuColl = collId;
  menu.hidden = false;
  menu.style.left = '0px';
  menu.style.top = '0px';
  const box = $('#app').getBoundingClientRect();
  const rect = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = (x ?? rect.left) - box.left;
  let top = (y ?? rect.bottom + 4) - box.top;
  left = Math.max(6, Math.min(left, box.width - mw - 8));
  top = Math.max(6, Math.min(top, box.height - mh - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}
function closeCollMenu() {
  const menu = $('#collMenu');
  if (menu && !menu.hidden) menu.hidden = true;
}

document.addEventListener('contextmenu', (e) => {
  const item = e.target.closest('#collNav [data-coll]');
  if (!item) return;
  const id = item.dataset.coll;
  if (id === 'all' || id === 'none') return;
  e.preventDefault();
  openCollMenu(item, id, e.clientX, e.clientY);
});

function openCollectionModal(coll) {
  state.editingColl = coll ? coll.id : null;
  $('#collTitle').textContent = coll ? '重命名目录' : '新建目录';
  $('#collSubmit').textContent = coll ? '保存' : '创建';
  $('#collName').value = coll ? coll.name : '';
  $('#collNameHint').textContent = '最多 24 个字符，允许重名，判定只认 id。';
  openModal('modal-collection');
}

function submitCollection() {
  const name = $('#collName').value.trim();
  if (!name) {
    $('#collNameHint').textContent = '名称不能为空';
    $('#collName').focus();
    return;
  }
  if (state.editingColl) {
    const coll = COLLECTIONS.find((c) => c.id === state.editingColl);
    if (coll) coll.name = name;
    state.editingColl = null;
    closeModals();
    renderNav(); renderTable();
    if (state.view === 'detail') renderDetail();
    toast(`已重命名为「${name}」`);
  } else {
    COLLECTIONS.push({ id: `col-${Date.now().toString(36)}`, name, order: COLLECTIONS.length });
    closeModals();
    renderNav(); renderTable();
    toast(`已创建目录「${name}」，抓取时右键图标可以选它`);
  }
}

function openCollectionDelete(coll) {
  state.deletingColl = coll.id;
  const n = countInColl(coll.id);
  $('#collDelTitle').textContent = `删除目录「${coll.name}」？`;
  $('#collDelText').textContent = n
    ? `目录里的 ${n} 条记录不会删除，会回到未归类。`
    : '这个目录里还没有记录。';
  openModal('modal-collection-del');
}

function confirmCollectionDelete() {
  const idx = COLLECTIONS.findIndex((c) => c.id === state.deletingColl);
  state.deletingColl = null;
  if (idx < 0) { closeModals(); return; }
  const { id, name } = COLLECTIONS[idx];
  const moved = JOBS.filter((j) => j.collectionId === id).length;
  JOBS.forEach((j) => { if (j.collectionId === id) j.collectionId = null; });
  COLLECTIONS.splice(idx, 1);
  if (state.collection === id) state.collection = 'all';
  closeModals();
  renderNav(); renderTable();
  if (state.view === 'detail') renderDetail();
  toast(moved
    ? `已删除目录「${name}」，${moved} 条记录回到未归类`
    : `已删除目录「${name}」`);
}

/* ---------- 启动 ---------- */
function boot() {
  initFilters();
  renderNav();
  renderTable();
  renderQueue();
  const hash = location.hash.replace('#', '');
  if (['list', 'detail', 'pending', 'settings'].includes(hash)) {
    if (hash === 'detail') { state.activeId = 'j-01'; }
    setView(hash, { hash: false });
  }
}
boot();
