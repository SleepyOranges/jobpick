/* 采集器设置页：连接测试、队列重试、角标与页内提示演示 */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const TOAST_STATES = {
  sent: {
    title: '已收进岗位拾取',
    text: '高级前端工程师 · 字节跳动 · 正在结构化',
    icon: 'i-check',
  },
  queued: {
    title: '桌面端未启动，已排队',
    text: '高级前端工程师 · 字节跳动 · 角标显示 1，启动后自动补传',
    icon: 'i-clock',
  },
  failed: {
    title: '这一页没取到正文',
    text: '可以改用桌面端的「粘贴文本」，或刷新页面后再点一次图标',
    icon: 'i-alert',
  },
};

function extToast(message, kind = 'ok') {
  const wrap = $('#extToasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    ${kind === 'error' ? '<path d="M12 4l9 16H3zM12 10v4M12 17v.1"/>' : '<path d="M5 12.5l4.5 4.5L19 7"/>'}
  </svg></span><span>${message}</span>`;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 2800);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    extToast(label);
  } catch {
    extToast(label);
  }
}

/* ---------- 连接 ---------- */
const tokenInput = $('#token');
const statusPill = $('#ehStatus .status-pill');
const resultEl = $('#testResult');
const pairError = $('#pairError');
let testTimer = null;

function setStatus(kind, label) {
  statusPill.className = `status-pill ${kind === 'ok' ? 'is-ok' : kind === 'bad' ? 'is-bad' : ''}`;
  statusPill.innerHTML = `<span class="dot"></span>${label}`;
}

function updateTokenState() {
  const hasToken = tokenInput.value.trim().length > 0;
  if (!hasToken) {
    setStatus('bad', '未配对');
    pairError.hidden = true;
  } else {
    setStatus('ok', '已连接');
  }
}
tokenInput.addEventListener('input', () => {
  updateTokenState();
  if (!tokenInput.value.trim()) {
    clearTimeout(testTimer);
    $('#testBtn').disabled = false;
  }
});

$('#toggleToken').addEventListener('click', (e) => {
  const hidden = tokenInput.type === 'password';
  tokenInput.type = hidden ? 'text' : 'password';
  e.currentTarget.textContent = hidden ? '隐藏' : '显示';
});

$('#pasteToken').addEventListener('click', async () => {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* 原型环境可能没有剪贴板权限 */ }
  tokenInput.value = (text || '7f3c-9a2e-4b1d-8c6f').trim();
  updateTokenState();
  extToast('Token 已粘贴');
});

$('#testBtn').addEventListener('click', () => {
  const token = tokenInput.value.trim();
  pairError.hidden = true;
  clearTimeout(testTimer);

  if (!token) {
    setStatus('bad', '未配对');
    resultEl.className = 'test-result is-bad';
    resultEl.innerHTML = '<span class="fail-dot"></span>无法连接 · 缺少配对 Token';
    pairError.hidden = false;
    extToast('请先填入配对 Token', 'error');
    return;
  }

  const btn = $('#testBtn');
  btn.disabled = true;
  resultEl.className = 'test-result';
  resultEl.innerHTML = '<span class="spinner"></span>正在请求 /api/health…';

  testTimer = setTimeout(() => {
    btn.disabled = false;
    if (!tokenInput.value.trim()) return;
    resultEl.className = 'test-result is-ok';
    resultEl.innerHTML = '<span class="live-dot"></span>连接正常 · 桌面端 1.0.0 · 契约版本 1 · 32 ms';
    setStatus('ok', '已连接');
    extToast('连接正常，可以去招聘页点图标了');
  }, 900);
});

$('#saveBtn').addEventListener('click', () => {
  const hasToken = tokenInput.value.trim().length > 0;
  setStatus(hasToken ? 'ok' : 'bad', hasToken ? '已连接' : '未配对');
  extToast(hasToken ? '设置已保存' : '已保存，但还缺少 Token', hasToken ? 'ok' : 'error');
});

/* ---------- 待发送队列 ---------- */
const outbox = $('#outboxList');
const empty = $('#outboxEmpty');
const countEl = $('#outboxCount');

function refreshCount() {
  const n = outbox.querySelectorAll('.out-item').length;
  countEl.textContent = `${n} 条`;
  countEl.hidden = n === 0;
  outbox.hidden = n === 0;
  empty.hidden = n !== 0;
  $('#retryBtn').disabled = n === 0;
  $('#clearBtn').disabled = n === 0;
  return n;
}

function drainQueue(label) {
  const items = $$('.out-item', outbox);
  items.forEach((item) => {
    item.classList.add('is-sending');
    const note = item.querySelector('.out-note');
    if (note) { note.className = 'out-note'; note.textContent = '正在发送…'; }
  });
  setTimeout(() => {
    items.forEach((item) => item.remove());
    refreshCount();
    extToast(label);
  }, 750);
}

$('#retryBtn').addEventListener('click', () => {
  if (!tokenInput.value.trim()) {
    setStatus('bad', '未配对');
    pairError.hidden = false;
    extToast('需要先配对，才能重试', 'error');
    return;
  }
  if (!outbox.querySelectorAll('.out-item').length) { extToast('队列已经是空的'); return; }
  drainQueue('3 条采集已全部送达');
});

$('#clearBtn').addEventListener('click', () => {
  $$('.out-item', outbox).forEach((item) => item.remove());
  refreshCount();
  extToast('已清空待发送队列');
});

/* ---------- 页面内提示演示 ---------- */
const pageToast = $('#pageToast');

$$('[data-toast-state]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('[data-toast-state]').forEach((b) => {
      b.classList.toggle('is-active', b === btn);
      b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    });
    const conf = TOAST_STATES[btn.dataset.toastState];
    pageToast.dataset.kind = btn.dataset.toastState;
    pageToast.classList.remove('is-hidden');
    $('#ptTitle').textContent = conf.title;
    $('#ptText').textContent = conf.text;
    pageToast.querySelector('.pt-ico use').setAttribute('href', `#${conf.icon}`);
  });
});

$('#ptClose').addEventListener('click', () => {
  pageToast.classList.add('is-hidden');
});

/* ---------- 启动 ---------- */
refreshCount();
if (tokenInput.value.trim()) setStatus('ok', '已连接');
