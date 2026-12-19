import * as L from './logic.js';
import { createStore } from './store.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  open: [], rules: [], view: 'days', today: L.ymd(new Date()),
  history: [], historyAll: false, historyLoaded: false, editing: null, checked: new Set(),
};
let store, swReg = null, sortables = [];

// ---------------------------------------------------------------- formatting

const fmtDay = (d) => L.parseYmd(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtMonth = (ym) => L.parseYmd(`${ym}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const windowDates = () => L.dateRange(state.today, L.DAYS_AHEAD + 1);
function dayLabel(d) {
  if (d === state.today) return 'Today';
  if (d === L.addDays(state.today, 1)) return 'Tomorrow';
  if (d === L.addDays(state.today, -1)) return 'Yesterday';
  return '';
}

function taskHtml(t, { showDate = false, virtual = false } = {}) {
  const cls = ['task', t.maybe && 'maybe', t.status === 'done' && 'done', virtual && 'virtual'].filter(Boolean).join(' ');
  const datePart = showDate && t.date ? `<span class="time">${Number(t.date.slice(8))}</span>` : '';
  return `<li class="${cls}" data-id="${esc(t.id || '')}">
    ${virtual ? '<span class="check" style="visibility:hidden"></span>' : '<button class="check" aria-label="Done"></button>'}
    <div class="body">${datePart}${t.time ? `<span class="time">${esc(t.time)}</span>` : ''}<span class="text">${esc(t.text)}</span>${
      t.kind === 'think' ? '<span class="tag">think</span>' : ''}${t.ruleId || virtual ? '<span class="tag">↻</span>' : ''}${
      t.note ? `<div class="note">${esc(t.note)}</div>` : ''}</div>
  </li>`;
}

// ---------------------------------------------------------------- views

function render() {
  sortables.forEach((s) => s.destroy()); sortables = [];
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
  $('#add').classList.toggle('hidden', state.view === 'history');
  $('#search-bar').classList.toggle('hidden', state.view !== 'history');
  if (state.view === 'days') renderDays();
  else if (state.view === 'months') renderMonths();
  else renderHistory();
}

function renderDays() {
  const byDate = new Map();
  for (const t of state.open) if (t.date) (byDate.get(t.date) || byDate.set(t.date, []).get(t.date)).push(t);
  const overdue = [...byDate.keys()].filter((d) => d < state.today).sort();
  const section = (d, extra) => {
    const list = L.sortTasks(byDate.get(d) || []);
    const lbl = dayLabel(d);
    return `<section class="day ${extra}" data-date="${d}">
      <h2 data-target="${d}"><span>${lbl ? `${lbl} · ` : ''}${fmtDay(d)}</span>${extra === 'overdue' ? '<span class="sub">not done</span>' : ''}</h2>
      <ul class="list" data-date="${d}">${list.map((t) => taskHtml(t)).join('')}</ul></section>`;
  };
  $('#view').innerHTML = overdue.map((d) => section(d, 'overdue')).join('') +
    windowDates().map((d) => section(d, d === state.today ? 'today' : '')).join('');

  if (window.Sortable) {
    document.querySelectorAll('#view ul.list').forEach((ul) => sortables.push(new Sortable(ul, {
      group: 'days', animation: 120, delay: 200, delayOnTouchOnly: true, ghostClass: 'sortable-ghost',
      filter: '.check', preventOnFilter: false, onEnd: onDrop,
    })));
  }
}

async function onDrop(evt) {
  const date = evt.to.dataset.date;
  const moved = evt.item.dataset.id;
  const ids = [...evt.to.children].map((li) => li.dataset.id).filter(Boolean);
  const updates = ids.map((id, i) => ({ id, patch: { order: (i + 1) * 1000 } }));
  const m = updates.find((u) => u.id === moved);
  if (m && evt.from !== evt.to) Object.assign(m.patch, { date, month: L.monthOf(date), notified: false });
  await store.updateMany(updates);
}

function renderMonths() {
  const first = L.monthOf(state.today);
  const lastWindow = L.addDays(state.today, L.DAYS_AHEAD);
  let html = '';
  for (let i = 0; i < 12; i++) {
    const ym = L.addMonths(first, i);
    const undated = L.sortTasks(state.open.filter((t) => !t.date && t.month === ym));
    // days inside the Days window are already shown there
    const dated = state.open.filter((t) => t.date && t.date > lastWindow && L.monthOf(t.date) === ym);
    const virtual = [];
    for (const r of state.rules) {
      for (const d of L.ruleDatesInMonth(r, ym)) if (d > lastWindow) virtual.push({ ...r, id: '', date: d, ruleId: r.id });
    }
    const datedAll = [...dated.map((t) => ({ t, v: false })), ...virtual.map((t) => ({ t, v: true }))]
      .sort((a, b) => a.t.date.localeCompare(b.t.date) || (a.t.time || '').localeCompare(b.t.time || ''));
    html += `<section class="day ${i === 0 ? 'today' : ''}">
      <h2 data-target="m:${ym}"><span>${fmtMonth(ym)}</span></h2>
      <ul class="list">${undated.map((t) => taskHtml(t)).join('')}${
        datedAll.map(({ t, v }) => taskHtml(t, { showDate: true, virtual: v })).join('')}</ul></section>`;
  }
  const later = state.open.filter((t) => (t.date ? L.monthOf(t.date) : t.month) > L.addMonths(first, 11));
  if (later.length) html += `<section class="day"><h2><span>Later</span></h2><ul class="list">${
    later.map((t) => taskHtml(t, { showDate: true })).join('')}</ul></section>`;
  const noWhen = state.open.filter((t) => !t.date && !t.month);
  if (noWhen.length) html += `<section class="day"><h2><span>Someday</span></h2><ul class="list">${noWhen.map((t) => taskHtml(t)).join('')}</ul></section>`;
  $('#view').innerHTML = html;
}

async function renderHistory() {
  if (!state.historyLoaded) {
    $('#view').innerHTML = '<p class="muted">Loading…</p>';
    state.history = await store.loadHistory();
    state.historyAll = state.history.length < 200;
    state.historyLoaded = true;
  }
  const q = $('#search').value.trim().toLowerCase();
  if (q && !state.historyAll) {
    // search needs everything
    while (!state.historyAll) await loadOlder(false);
  }
  const items = state.history.filter((t) => !q || `${t.text}\n${t.note}`.toLowerCase().includes(q));
  const groups = new Map();
  for (const t of items) {
    const d = L.ymd(new Date(t.doneAt));
    (groups.get(d) || groups.set(d, []).get(d)).push(t);
  }
  let html = '';
  for (const [d, list] of groups) {
    html += `<section class="day"><h2><span>${dayLabel(d) ? dayLabel(d) + ' · ' : ''}${fmtDay(d)} ${d.slice(0, 4)}</span><span class="sub">${list.length} done</span></h2>
      <ul class="list">${list.map((t) => {
        const at = new Date(t.doneAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const planned = t.date && t.date !== d ? ` · planned ${fmtDay(t.date)}` : '';
        return taskHtml({ ...t, note: [t.note, `done ${at}${planned}`].filter(Boolean).join('\n') });
      }).join('')}</ul></section>`;
  }
  if (!items.length) html = `<p class="muted">${q ? 'Nothing found.' : 'Nothing done yet.'}</p>`;
  if (!state.historyAll && !q) html += '<button class="more" id="older">Load older</button>';
  $('#view').innerHTML = html;
}

async function loadOlder(rerender = true) {
  const last = state.history.at(-1);
  const more = await store.loadHistory(last ? last.doneAt : null);
  state.history.push(...more);
  if (more.length < 200) state.historyAll = true;
  if (rerender) renderHistory();
}

// ---------------------------------------------------------------- add bar

function fillTargets() {
  const sel = $('#add-target');
  const keep = sel.value;
  const days = windowDates().map((d) => `<option value="${d}">${dayLabel(d) || fmtDay(d)}</option>`);
  const months = Array.from({ length: 12 }, (_, i) => L.addMonths(L.monthOf(state.today), i))
    .map((ym) => `<option value="m:${ym}">${fmtMonth(ym)} (no day)</option>`);
  sel.innerHTML = `<optgroup label="Day">${days.join('')}</optgroup><optgroup label="Month">${months.join('')}</optgroup>`;
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : state.today;
}

async function quickAdd(e) {
  e.preventDefault();
  const input = $('#add-text');
  let raw = input.value.trim();
  if (!raw) return;
  let target = $('#add-target').value;
  // "10.03 text" or "10.03.2027 text" sets an explicit date
  const dm = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+(.+)$/.exec(raw);
  if (dm) {
    const [, dd, mm, yy, rest] = dm;
    let y = yy ? Number(yy) : Number(state.today.slice(0, 4));
    let d = `${y}-${L.pad(mm)}-${L.pad(dd)}`;
    if (!yy && d < state.today) d = `${y + 1}-${L.pad(mm)}-${L.pad(dd)}`;
    if (!isNaN(L.parseYmd(d))) { target = d; raw = rest; }
  }
  const p = L.parseTaskText(raw);
  if (!p.text) return;
  const task = { ...p, note: '' };
  if (target.startsWith('m:')) { task.month = target.slice(2); task.order = Date.now(); }
  else {
    task.date = target; task.month = L.monthOf(target);
    task.order = L.orderForNew(state.open.filter((t) => t.date === target), p.time);
  }
  input.value = '';
  await store.addTask(task);
  if (target !== state.today && !target.startsWith('m:')) toast(`Added to ${dayLabel(target) || fmtDay(target)}`);
  else if (target.startsWith('m:')) toast(`Added to ${fmtMonth(target.slice(2))}`);
}

// ---------------------------------------------------------------- actions

async function complete(id, li) {
  li?.classList.add('leaving');
  await new Promise((r) => setTimeout(r, 150));
  const doneAt = Date.now();
  await store.updateTask(id, { status: 'done', doneAt });
  state.historyLoaded = false;
  toast('Done', 'Undo', async () => { await store.updateTask(id, { status: 'open', doneAt: null }); state.historyLoaded = false; });
}

function findTask(id) {
  return state.open.find((t) => t.id === id) || state.history.find((t) => t.id === id);
}

function openEditor(id) {
  const t = findTask(id);
  if (!t) return;
  state.editing = t;
  $('#e-text').value = t.text;
  $('#e-note').value = t.note || '';
  $('#e-date').value = t.date || '';
  $('#e-time').value = t.time || '';
  $('#e-month').value = t.month || '';
  $('#e-maybe').checked = !!t.maybe;
  $('#e-think').checked = t.kind === 'think';
  $('#e-month-field').classList.toggle('hidden', !!t.date);
  $('#e-reopen').classList.toggle('hidden', t.status !== 'done');
  $('#e-delete').classList.toggle('hidden', t.status === 'done');
  const created = t.createdAt ? new Date(t.createdAt).toLocaleString('en-GB') : '';
  $('#e-meta').textContent = [created && `Created ${created}`, t.ruleId && 'From a recurring rule'].filter(Boolean).join(' · ');
  $('#editor').showModal();
}

async function saveEditor(e) {
  e.preventDefault();
  const t = state.editing;
  if (!t) return;
  const date = $('#e-date').value || null;
  const time = $('#e-time').value || null;
  const patch = {
    text: $('#e-text').value.trim() || t.text,
    note: $('#e-note').value.replace(/\s+$/, ''),
    date, time,
    month: date ? L.monthOf(date) : ($('#e-month').value || null),
    maybe: $('#e-maybe').checked,
    kind: $('#e-think').checked ? 'think' : 'task',
  };
  if (date !== t.date || time !== t.time) patch.notified = false;
  if (date && date !== t.date && t.status === 'open') {
    patch.order = L.orderForNew(state.open.filter((x) => x.date === date && x.id !== t.id), time);
  }
  $('#editor').close();
  await store.updateTask(t.id, patch);
  if (t.status === 'done') { Object.assign(t, patch); renderIfHistory(); }
}
const renderIfHistory = () => { if (state.view === 'history') renderHistory(); };

function setEditorDate(d) { $('#e-date').value = d; $('#e-month-field').classList.add('hidden'); }

// ---------------------------------------------------------------- settings

function renderRules() {
  const rules = [...state.rules].sort((a, b) => (a.month || 0) - (b.month || 0) || a.day - b.day);
  $('#s-rules').innerHTML = rules.map((r) => `<li><span>${esc(L.formatRule(r))}</span>
    <button class="muted" data-del-rule="${esc(r.id)}" aria-label="Delete rule">✕</button></li>`).join('') ||
    '<li class="muted small">No recurring items yet.</li>';
}

let importPreview = null;
function previewImport() {
  const kind = $('#s-import-kind').value;
  const text = $('#s-import-text').value;
  let lines = [];
  if (kind === 'rules') {
    const rules = L.parseRules(text);
    importPreview = { kind, rules };
    lines = rules.map(L.formatRule);
  } else {
    const items = kind === 'today' ? L.parseTodayTxt(text, state.today) : L.parseCalendarTxt(text, state.today, state.rules);
    importPreview = { kind, items };
    lines = items.map((t) => `${t.date ? fmtDay(t.date) + ' ' + t.date.slice(0, 4) : fmtMonth(t.month)}  ${t.time ? t.time + ' ' : ''}${t.maybe ? '?' : ''}${t.kind === 'think' ? 'think: ' : ''}${t.text}${t.note ? '  [+note]' : ''}`);
  }
  const pre = $('#s-import-preview');
  pre.classList.remove('hidden');
  pre.textContent = `${lines.length} item(s)\n\n${lines.join('\n')}`;
  $('#s-import').disabled = !lines.length;
}

async function doImport() {
  if (!importPreview) return;
  const btn = $('#s-import');
  btn.disabled = true;
  if (importPreview.kind === 'rules') {
    for (const r of importPreview.rules) await store.addRule(r);
    toast(`Imported ${importPreview.rules.length} recurring item(s)`);
  } else {
    // keep the file order inside each day/month
    const counters = new Map();
    const list = importPreview.items.map((t) => {
      const key = t.date || `m:${t.month}`;
      const n = (counters.get(key) || 0) + 1; counters.set(key, n);
      return { ...t, order: n * 1000 };
    });
    await store.addTasks(list);
    toast(`Imported ${list.length} item(s)`);
  }
  importPreview = null;
  $('#s-import-text').value = '';
  $('#s-import-preview').classList.add('hidden');
}

async function enableNotifications() {
  const status = $('#s-notify-status');
  status.textContent = 'Working…';
  try {
    swReg = swReg || await navigator.serviceWorker.ready;
    await store.enableNotifications(swReg);
    localStorage.setItem('notify-enabled', '1');
    status.textContent = 'Enabled on this device.';
  } catch (err) {
    status.textContent = err.message || String(err);
  }
}

async function testNotification() {
  const status = $('#s-notify-status');
  try {
    if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') {
      status.textContent = 'Permission not granted.'; return;
    }
    swReg = swReg || await navigator.serviceWorker.ready;
    await swReg.showNotification('Test · 18:00 call grandma', { body: 'Silent notification test', silent: true, tag: 'test', icon: 'icons/icon-192.png', badge: 'icons/badge.png' });
    status.textContent = 'Sent. It should appear without sound or vibration.';
  } catch (err) { status.textContent = err.message || String(err); }
}

// ---------------------------------------------------------------- toast

let toastTimer;
function toast(msg, label, fn) {
  const el = $('#toast');
  $('#toast-msg').textContent = msg;
  const btn = $('#toast-btn');
  btn.textContent = label || '';
  btn.classList.toggle('hidden', !label);
  btn.onclick = async () => { el.style.display = 'none'; await fn?.(); };
  el.style.display = 'flex';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, label ? 5000 : 2200);
}

// ---------------------------------------------------------------- rules -> task instances

async function syncInstances() {
  const openIds = new Set(state.open.map((t) => t.id));
  const todo = L.ruleInstances(state.rules, windowDates())
    .filter((i) => !openIds.has(i.id) && !state.checked.has(i.id));
  todo.forEach((i) => state.checked.add(i.id));
  if (!todo.length) return;
  // put timed instances in time order, untimed at the end of the day
  for (const i of todo) i.order = L.orderForNew(state.open.filter((t) => t.date === i.date), i.time);
  await store.ensureInstances(todo);
}

function checkNewDay() {
  const now = L.ymd(new Date());
  if (now === state.today) return;
  state.today = now;
  fillTargets(); render(); syncInstances();
}

// ---------------------------------------------------------------- wiring

function wire() {
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view; render(); window.scrollTo(0, 0);
  }));
  $('#add').addEventListener('submit', quickAdd);
  $('#search').addEventListener('input', () => { clearTimeout(wire.t); wire.t = setTimeout(renderHistory, 200); });

  $('#view').addEventListener('click', (e) => {
    const h = e.target.closest('h2[data-target]');
    if (h) { $('#add-target').value = h.dataset.target; $('#add-text').focus(); return; }
    if (e.target.id === 'older') { loadOlder(); return; }
    const li = e.target.closest('li.task');
    if (!li || !li.dataset.id) return;
    if (e.target.closest('.check')) {
      const t = findTask(li.dataset.id);
      if (t?.status === 'done') reopen(t); else complete(li.dataset.id, li);
    } else if (e.target.closest('.body')) openEditor(li.dataset.id);
  });

  $('#editor-form').addEventListener('submit', saveEditor);
  $('#e-cancel').addEventListener('click', () => $('#editor').close());
  $('#e-today').addEventListener('click', () => setEditorDate(state.today));
  $('#e-tomorrow').addEventListener('click', () => setEditorDate(L.addDays(state.today, 1)));
  $('#e-date').addEventListener('input', (e) => $('#e-month-field').classList.toggle('hidden', !!e.target.value));
  $('#e-delete').addEventListener('click', async () => {
    const t = state.editing; $('#editor').close();
    await store.updateTask(t.id, { status: 'deleted', deletedAt: Date.now() });
    toast('Deleted', 'Undo', () => store.updateTask(t.id, { status: 'open', deletedAt: null }));
  });
  $('#e-reopen').addEventListener('click', async () => { $('#editor').close(); await reopen(state.editing); });

  $('#open-settings').addEventListener('click', () => { renderRules(); $('#settings').showModal(); });
  $('#s-close').addEventListener('click', () => $('#settings').close());
  $('#s-notify').addEventListener('click', enableNotifications);
  $('#s-test').addEventListener('click', testNotification);
  $('#s-rule-add').addEventListener('click', async () => {
    const r = L.parseRuleLine($('#s-rule').value);
    if (!r) { toast('Format: monthly 25 | text  or  yearly 10.03 | text'); return; }
    await store.addRule(r); $('#s-rule').value = '';
  });
  $('#s-rules').addEventListener('click', async (e) => {
    const id = e.target.dataset?.delRule;
    if (id && confirm('Delete this recurring item? Already created days stay.')) await store.deleteRule(id);
  });
  $('#s-preview').addEventListener('click', previewImport);
  $('#s-import-kind').addEventListener('change', () => { importPreview = null; $('#s-import').disabled = true; });
  $('#s-import').addEventListener('click', doImport);
  $('#s-signout').addEventListener('click', () => store.signOut());

  $('#login-btn').addEventListener('click', async () => {
    $('#login-err').textContent = '';
    try { await store.signIn($('#login-email').value.trim(), $('#login-pw').value); }
    catch (err) { $('#login-err').textContent = err.code === 'auth/invalid-credential' ? 'Wrong email or password.' : (err.message || String(err)); }
  });
  $('#login-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#login-btn').click(); });

  setInterval(checkNewDay, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkNewDay(); });
}

async function reopen(t) {
  await store.updateTask(t.id, { status: 'open', doneAt: null });
  state.history = state.history.filter((x) => x.id !== t.id);
  renderIfHistory();
}

async function main() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then((r) => { swReg = r; }).catch(() => {});
  }
  store = await createStore();
  wire();
  fillTargets();
  if (store.mode === 'demo') $('#demo-banner').classList.remove('hidden');
  let unsub = [];
  store.onAuth((user) => {
    unsub.forEach((u) => u()); unsub = [];
    $('#login').classList.toggle('hidden', !!user);
    $('#app').classList.toggle('hidden', !user);
    if (!user) return;
    $('#s-user').textContent = user.email || '';
    let gotOpen = false, gotRules = false;
    unsub.push(store.watchOpen((list) => {
      state.open = list; gotOpen = true;
      if (state.view !== 'history') render();
      if (gotRules) syncInstances();
    }));
    unsub.push(store.watchRules((list) => {
      state.rules = list; gotRules = true;
      if ($('#settings').open) renderRules();
      if (state.view === 'months') render();
      if (gotOpen) syncInstances();
    }));
  });
}

main();
