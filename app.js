import * as L from './logic.js';
import { createStore } from './store.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  open: [], done: [], rules: [], view: 'days', today: L.ymd(new Date()), extraDays: 0,
  history: [], historyAll: false, historyLoaded: false, editing: null, checked: new Set(),
};
let store, swReg = null, sortables = [];

// ---------------------------------------------------------------- formatting

const fmtDay = (d) => L.parseYmd(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
// Days headers: "Monday - 04 January"
const fmtDayLong = (d) => {
  const x = L.parseYmd(d);
  return `${x.toLocaleDateString('en-GB', { weekday: 'long' })} - ${L.pad(x.getDate())} ${x.toLocaleDateString('en-GB', { month: 'long' })}`;
};
const fmtMonth = (ym) => L.parseYmd(`${ym}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
// Days shown: today + 21, plus 21 more per "Show 21 more days" press, never past the calendar end.
const LAST_DAY = L.WORK_CALENDAR_END;
function visibleEnd() {
  const end = L.addDays(state.today, L.DAYS_AHEAD + state.extraDays);
  return end < LAST_DAY ? end : LAST_DAY;
}
function rangeTo(end) {
  const out = [];
  for (let d = state.today; d <= end; d = L.addDays(d, 1)) out.push(d);
  return out;
}
const windowDates = () => rangeTo(visibleEnd());                       // Days view + recurring items
const baseDates = () => L.dateRange(state.today, L.DAYS_AHEAD + 1);   // the "Add to" menu stays short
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
    ${virtual ? '<span class="check" style="visibility:hidden"></span>' : `<button class="check" aria-label="${t.status === 'done' ? 'Mark not done' : 'Done'}"></button>`}
    <div class="body">${datePart}${t.time ? `<span class="time">${esc(t.time)}</span>` : ''}<span class="text">${esc(t.text)}</span>${
      t.kind === 'think' ? '<span class="tag">think</span>' : ''}${t.ruleId || virtual ? '<span class="tag">↻</span>' : ''}${
      t.note ? `<div class="note">${esc(t.note)}</div>` : ''}</div>
  </li>`;
}

// ---------------------------------------------------------------- views

function render() {
  sortables.forEach((s) => s.destroy()); sortables = [];
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
  $('#view').dataset.view = state.view;
  $('#add').classList.toggle('hidden', state.view === 'history');
  $('#search-bar').classList.toggle('hidden', state.view !== 'history');
  if (state.view === 'days') renderDays();
  else if (state.view === 'months') renderMonths();
  else renderHistory();
}

// What Days and Months show: open tasks + the ones done today (crossed out until midnight).
const listed = () => L.listedTasks(state.open, state.done, state.today);

function renderDays() {
  const byDate = new Map();
  for (const t of listed()) if (t.date) (byDate.get(t.date) || byDate.set(t.date, []).get(t.date)).push(t);
  const overdue = [...byDate.keys()].filter((d) => d < state.today).sort();
  const section = (d, extra) => {
    const list = L.sortListed(byDate.get(d) || []);
    const lbl = dayLabel(d);
    // weekends and official holidays in green (missed days stay red)
    const off = extra !== 'overdue' && ([0, 6].includes(L.weekday(d)) || L.HOLIDAYS_BG[d]) ? ' off' : '';
    return `<section class="day ${extra}${off}" data-date="${d}">
      <h2 data-target="${d}"><span>${lbl ? `${lbl} · ` : ''}${fmtDayLong(d)}</span>${extra === 'overdue' ? '<span class="sub">not done</span>' : ''}</h2>
      <ul class="list" data-date="${d}">${list.map((t) => taskHtml(t)).join('')}</ul></section>`;
  };
  const overdueCount = overdue.reduce((n, d) => n + byDate.get(d).length, 0);
  const bar = overdueCount ? `<div class="overdue-bar"><span>${overdueCount} not done from earlier days</span>
    <button class="btn" id="move-overdue">Move all to today</button></div>` : '';
  $('#view').innerHTML = bar + overdue.map((d) => section(d, 'overdue')).join('') +
    windowDates().map((d) => section(d, d === state.today ? 'today' : '')).join('') + moreDaysButton();

  markLate();
  if (window.Sortable) {
    document.querySelectorAll('#view ul.list').forEach((ul) => sortables.push(new Sortable(ul, {
      group: 'days', animation: 120, delay: 250, delayOnTouchOnly: true, touchStartThreshold: 6,
      // our own floating copy (same look on phone and PC), bright green while moving
      forceFallback: true, fallbackClass: 'drag-float', ghostClass: 'drag-ghost', chosenClass: 'drag-chosen',
      filter: '.check, .done', preventOnFilter: false, onEnd: onDrop,
    })));
  }
}

// Today's open tasks whose time has passed: red + clock + "late N min". Runs after every render,
// when the app comes back to the screen and every minute, touching only those rows (no full re-render, so drags and swipes are not interrupted).
const CLOCK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
function markLate() {
  if (state.view !== 'days') return;
  const d = new Date();
  const now = { date: L.ymd(d), minutes: d.getHours() * 60 + d.getMinutes() };
  document.querySelectorAll(`#view section[data-date="${now.date}"] li.task`).forEach((li) => {
    const t = state.open.find((x) => x.id === li.dataset.id);
    const late = t ? L.lateMinutes(t, now) : 0;
    const soon = !late && t ? L.soonMinutes(t, now) : 0; // starts within 10 min: yellow
    li.classList.toggle('late', late > 0);
    li.classList.toggle('soon', soon > 0);
    let badge = li.querySelector('.late-tag');
    if (!late && !soon) { badge?.remove(); return; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'late-tag';
      li.querySelector('.text').after(badge);
    }
    badge.innerHTML = `${CLOCK}${late ? L.formatLate(late) : `in ${soon} min`}`;
  });
}

function moreDaysButton() {
  const end = visibleEnd();
  if (end >= LAST_DAY) return `<p class="muted small" style="margin:20px 0">End of the calendar (${fmtDay(LAST_DAY)} ${LAST_DAY.slice(0, 4)}).</p>`;
  const left = Math.round((L.parseYmd(LAST_DAY) - L.parseYmd(end)) / 86400000);
  return `<button class="more" id="more-days">Show ${Math.min(L.DAYS_AHEAD, left)} more days</button>`;
}

async function showMoreDays() {
  state.extraDays += L.DAYS_AHEAD;
  render();
  syncInstances(); // recurring items (gym, phone, birthdays…) for the new days
}

async function onDrop(evt) {
  const date = evt.to.dataset.date;
  const moved = evt.item.dataset.id;
  // done tasks stay at the bottom and keep their own order
  const ids = [...evt.to.children].filter((li) => !li.classList.contains('done')).map((li) => li.dataset.id).filter(Boolean);
  const updates = ids.map((id, i) => ({ id, patch: { order: (i + 1) * 1000 } }));
  const m = updates.find((u) => u.id === moved);
  if (m && evt.from !== evt.to) Object.assign(m.patch, { date, month: L.monthOf(date), notified: false });
  const saved = store.updateMany(updates);
  // show the result now: a task dropped below the done ones goes back above them, even if nothing changed
  for (const { id, patch } of updates) Object.assign(state.open.find((t) => t.id === id) || {}, patch);
  render();
  await saved;
}

function renderMonths() {
  const all = listed();
  const first = L.monthOf(state.today);
  const lastWindow = L.addDays(state.today, L.DAYS_AHEAD);
  let html = '';
  // month-only tasks (no day) whose month is over and still not done
  const missed = L.sortTasks(state.open.filter((t) => !t.date && t.month && t.month < first))
    .sort((a, b) => a.month.localeCompare(b.month));
  if (missed.length) {
    html += `<div class="overdue-bar"><span>${missed.length} not done from earlier months</span>
      <button class="btn" id="move-overdue-months">Move to this month</button></div>
      <section class="day overdue"><h2><span>Earlier months</span><span class="sub">not done</span></h2>
      <ul class="list">${missed.map((t) => taskHtml({ ...t, note: [fmtMonth(t.month), t.note].filter(Boolean).join(' · ') })).join('')}</ul></section>`;
  }
  for (let i = 0; i < 12; i++) {
    const ym = L.addMonths(first, i);
    const undated = L.sortListed(all.filter((t) => !t.date && t.month === ym));
    // days inside the Days window are already shown there
    const workRules = new Set(state.rules.filter((r) => r.freq === 'workdays').map((r) => r.id));
    const dated = all.filter((t) => t.date && t.date > lastWindow && L.monthOf(t.date) === ym && !workRules.has(t.ruleId));
    const virtual = [];
    const everyWorkday = state.rules.filter((r) => r.freq === 'workdays' && L.ruleDatesInMonth(r, ym).length)
      .map((r) => taskHtml({ ...r, id: '', text: `Workdays · ${r.text}`, ruleId: r.id }, { virtual: true })).join('');
    for (const r of state.rules) {
      if (r.freq === 'workdays') continue;
      for (const d of L.ruleDatesInMonth(r, ym)) if (d > lastWindow) virtual.push({ ...r, id: '', date: d, ruleId: r.id });
    }
    const datedAll = [...dated.map((t) => ({ t, v: false })), ...virtual.map((t) => ({ t, v: true }))]
      .sort((a, b) => a.t.date.localeCompare(b.t.date) || (a.t.time || '').localeCompare(b.t.time || ''));
    html += `<section class="day ${i === 0 ? 'today' : ''}">
      <h2 data-target="m:${ym}"><span>${fmtMonth(ym)}</span></h2>
      <ul class="list">${everyWorkday}${undated.map((t) => taskHtml(t)).join('')}${
        datedAll.map(({ t, v }) => taskHtml(t, { showDate: true, virtual: v })).join('')}</ul></section>`;
  }
  const later = all.filter((t) => (t.date ? L.monthOf(t.date) : t.month) > L.addMonths(first, 11));
  if (later.length) html += `<section class="day"><h2><span>Later</span></h2><ul class="list">${
    later.map((t) => taskHtml(t, { showDate: true })).join('')}</ul></section>`;
  const noWhen = L.sortListed(all.filter((t) => !t.date && !t.month));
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
  const found = state.history.filter((t) => !q || `${t.text}\n${t.note}`.toLowerCase().includes(q));
  const items = found.filter((t) => !L.isDoneOn(t, state.today)); // today's are still in Days / Months
  const doneToday = found.length - items.length;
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
  if (!items.length) html = `<p class="muted">${doneToday ? `${doneToday} done today, moving here after midnight.` : q ? 'Nothing found.' : 'Nothing done yet.'}</p>`;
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

// The "Add to" target: 'YYYY-MM-DD' (a day) or 'm:YYYY-MM' (a month, no day). Picked from a calendar.
function targetLabel(v) {
  if (v.startsWith('m:')) return `${fmtMonth(v.slice(2))} (no day)`;
  return dayLabel(v) ? `${dayLabel(v)} · ${fmtDay(v)}` : `${fmtDay(v)}${v.slice(0, 4) !== state.today.slice(0, 4) ? ' ' + v.slice(0, 4) : ''}`;
}
function setTarget(v) {
  $('#add-target').value = v;
  $('#add-target-label').textContent = targetLabel(v);
}
function fillTargets() {
  // keep the chosen target unless it is now in the past (e.g. after midnight)
  const v = $('#add-target').value;
  const ok = v && (v.startsWith('m:') ? v.slice(2) >= L.monthOf(state.today) : v >= state.today) && v.replace('m:', '') <= LAST_DAY;
  setTarget(ok ? v : state.today);
}

// ---- calendar picker
const isOffDay = (d) => [0, 6].includes(L.weekday(d)) || !!L.HOLIDAYS_BG[d];
let calMonth = null;
function openCalendar() {
  const v = $('#add-target').value || state.today;
  calMonth = v.startsWith('m:') ? v.slice(2) : L.monthOf(v);
  renderCalendar();
  $('#cal').showModal();
}
function renderCalendar() {
  const ym = calMonth;
  const sel = $('#add-target').value;
  const [y, m] = ym.split('-').map(Number);
  const first = `${ym}-01`;
  const lead = (L.weekday(first) + 6) % 7; // Monday-first grid
  const withTasks = new Set(state.open.filter((t) => t.date && t.date.startsWith(ym)).map((t) => t.date));
  let html = '<span></span>'.repeat(lead);
  for (let day = 1; day <= L.daysInMonth(y, m); day++) {
    const d = `${ym}-${L.pad(day)}`;
    const cls = ['cal-day', isOffDay(d) && 'off', d === state.today && 'today', d === sel && 'sel', withTasks.has(d) && 'has']
      .filter(Boolean).join(' ');
    const off = d < state.today || d > LAST_DAY;
    const title = L.HOLIDAYS_BG[d] || (isOffDay(d) ? 'Weekend' : '');
    html += `<button type="button" class="${cls}" data-day="${d}" ${off ? 'disabled' : ''} title="${esc(title)}">${day}</button>`;
  }
  $('#cal-grid').innerHTML = html;
  $('#cal-title').textContent = fmtMonth(ym);
  $('#cal-prev').disabled = ym <= L.monthOf(state.today);
  $('#cal-next').disabled = ym >= L.monthOf(LAST_DAY);
  const hol = Object.entries(L.HOLIDAYS_BG).filter(([d]) => d.startsWith(ym));
  $('#cal-holidays').textContent = hol.map(([d, r]) => `${Number(d.slice(8))} · ${r}`).join('\n');
  $('#cal-holidays').style.whiteSpace = 'pre-line';
  $('#cal-month').classList.toggle('primary', sel === `m:${ym}`);
}
function pickTarget(v) {
  setTarget(v);
  $('#cal').close();
  $('#add-text').focus();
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

/** Push a task one day later (a task in the past goes to tomorrow). */
async function postpone(id) {
  const t = findTask(id);
  if (!t) return;
  const base = t.date && t.date > state.today ? t.date : state.today;
  const date = L.addDays(base, 1);
  const before = { date: t.date, month: t.month, order: t.order, notified: !!t.notified };
  const order = L.orderForNew(state.open.filter((x) => x.date === date), t.time);
  await store.updateTask(id, { date, month: L.monthOf(date), order, notified: false });
  toast(`Moved to ${dayLabel(date) || fmtDay(date)}`, 'Undo', () => store.updateTask(id, before));
}

async function moveOverdueMonths() {
  const first = L.monthOf(state.today);
  const missed = state.open.filter((t) => !t.date && t.month && t.month < first);
  if (!missed.length) return;
  await store.updateMany(missed.map((t) => ({ id: t.id, patch: { month: first } })));
  toast(`Moved ${missed.length} to ${fmtMonth(first)}`, 'Undo',
    () => store.updateMany(missed.map((t) => ({ id: t.id, patch: { month: t.month } }))));
}

async function moveOverdueToToday() {
  const overdue = state.open.filter((t) => t.date && t.date < state.today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.order ?? 0) - (b.order ?? 0));
  if (!overdue.length) return;
  const todayList = state.open.filter((t) => t.date === state.today);
  const updates = [], undo = [];
  for (const t of overdue) {
    const order = L.orderForNew(todayList, t.time);
    todayList.push({ ...t, order });
    updates.push({ id: t.id, patch: { date: state.today, month: L.monthOf(state.today), order, notified: false } });
    undo.push({ id: t.id, patch: { date: t.date, month: t.month, order: t.order ?? 0, notified: !!t.notified } });
  }
  await store.updateMany(updates);
  toast(`Moved ${overdue.length} to today`, 'Undo', () => store.updateMany(undo));
}

// Touch swipe on a task in Days: right = done, left = one day later.
const SWIPE_PX = 80;
let swipeJustHappened = null; // the li that was just swiped: swallow its click
function wireSwipe() {
  const view = $('#view');
  let s = null;
  const reset = (li) => { li.style.transform = ''; li.classList.remove('swiping', 'armed'); delete li.dataset.swipe; };
  view.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || state.view !== 'days') return;
    const li = e.target.closest('li.task');
    if (li?.dataset.id && !li.classList.contains('done')) s = { li, x: e.clientX, y: e.clientY, dx: 0, horizontal: false };
  });
  view.addEventListener('pointermove', (e) => {
    if (!s) return;
    if (s.li.classList.contains('drag-chosen')) { s = null; return; } // a drag started: no swipe
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.horizontal) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { s = null; return; }  // vertical scroll
      if (Math.abs(dx) < 12) return;
      s.horizontal = true; s.li.classList.add('swiping');
    }
    s.dx = dx;
    s.li.style.transform = `translateX(${dx}px)`;
    s.li.dataset.swipe = dx > 0 ? 'done' : 'later';
    s.li.classList.toggle('armed', Math.abs(dx) > SWIPE_PX);
  });
  const end = () => {
    if (!s) return;
    const { li, dx, horizontal } = s;
    s = null;
    if (!horizontal) return;
    swipeJustHappened = li; setTimeout(() => { swipeJustHappened = null; }, 350);
    reset(li);
    if (dx > SWIPE_PX) complete(li.dataset.id, li);
    else if (dx < -SWIPE_PX) postpone(li.dataset.id);
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', () => { if (s) { reset(s.li); s = null; } });
}

function findTask(id) {
  return state.open.find((t) => t.id === id) || state.done.find((t) => t.id === id) || state.history.find((t) => t.id === id);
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
    // Fit into what each day already has: "!" lines go first, timed ones by time, the rest at the end
    // (in file order).
    const byKey = new Map();
    const dayOf = (key) => byKey.get(key) || byKey.set(key, state.open.filter((x) =>
      key.startsWith('m:') ? !x.date && x.month === key.slice(2) : x.date === key)).get(key);
    const pinned = new Map();
    const list = importPreview.items.map(({ pin, ...t }) => {
      const key = t.date || `m:${t.month}`;
      const day = dayOf(key);
      let order;
      if (pin) {
        const n = (pinned.get(key) || 0) + 1; pinned.set(key, n);
        const first = Math.min(1000, ...state.open.filter((x) => (t.date ? x.date === t.date : false)).map((x) => x.order ?? 0));
        order = first - 100000 + n; // before everything, pinned lines keep file order
      } else {
        order = L.orderForNew(day, t.time);
      }
      const item = { ...t, order };
      day.push(item);
      return item;
    });
    await store.addTasks(list);
    toast(`Imported ${list.length} item(s)`);
  }
  importPreview = null;
  $('#s-import-text').value = '';
  $('#s-import-preview').classList.add('hidden');
}

// Top bar, left of the settings button: when GitHub last checked for notifications.
async function showLastCheck() {
  const el = $('#last-check');
  if (!el || document.hidden) return;
  try {
    const at = await store.lastCheck();
    if (!at) { el.textContent = 'no checks yet'; el.classList.add('stale'); return; }
    const d = new Date(at);
    const ago = Math.round((Date.now() - at) / 60000);
    el.textContent = `checked ${L.pad(d.getHours())}:${L.pad(d.getMinutes())}`;
    el.title = `GitHub last checked for notifications ${ago} min ago`;
    el.classList.toggle('stale', ago > 20); // red: cron-job.org is late or stopped
  } catch { /* offline: keep the last text */ }
}

async function showRunStatus() {
  const el = $('#s-runs');
  el.textContent = 'Last check: loading…';
  try {
    const { run, sent, devices } = await store.runStatus();
    const dev = devices == null ? '' : devices
      ? `Devices that get notifications: ${devices}`
      : 'Devices that get notifications: 0 — press “Enable on this device” on the phone/PC';
    el.textContent = [dev, L.describeRuns(run, sent, Date.now())].filter(Boolean).join('\n');
  } catch {
    el.textContent = 'Last check: unknown (needs internet).';
  }
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function backup(kind) {
  const status = $('#s-backup-status');
  status.textContent = 'Preparing…';
  try {
    const data = await store.exportAll();
    const stamp = L.ymd(new Date());
    if (kind === 'json') {
      download(`today-backup-${stamp}.json`,
        JSON.stringify({ app: 'today', version: 1, exportedAt: new Date().toISOString(), ...data }, null, 1), 'application/json');
    } else {
      download(`today-backup-${stamp}.txt`, L.backupToText(data.tasks, data.rules), 'text/plain;charset=utf-8');
    }
    status.textContent = `Saved: ${data.tasks.length} tasks, ${data.rules.length} recurring.`;
  } catch (err) {
    status.textContent = `Backup failed (needs internet): ${err.message || err}`;
  }
}

async function restore(file) {
  const status = $('#s-backup-status');
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'today' || !Array.isArray(data.tasks)) throw new Error('This is not a Today backup file.');
    if (!confirm(`Restore ${data.tasks.length} tasks and ${data.rules?.length || 0} recurring items? Tasks with the same id are overwritten; nothing is deleted.`)) return;
    status.textContent = 'Restoring…';
    await store.restore(data);
    state.historyLoaded = false;
    status.textContent = 'Restored.';
  } catch (err) {
    status.textContent = `Restore failed: ${err.message || err}`;
  }
}

async function enableNotifications() {
  const status = $('#s-notify-status');
  status.textContent = 'Working…';
  try {
    swReg = swReg || await navigator.serviceWorker.ready;
    await store.enableNotifications(swReg);
    localStorage.setItem('notify-enabled', '1');
    status.textContent = 'Enabled on this device.';
    showRunStatus();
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
    await swReg.showNotification('Test · 18:00 call grandma', { body: 'Test: in 30 min', silent: false, vibrate: [300, 150, 300], tag: 'test', icon: 'icons/icon-192.png', badge: 'icons/badge.png' });
    status.textContent = 'Sent. On the phone it should vibrate (sound, pop-up and lights follow the phone\'s settings).';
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

// One-time switch from the old separate "work" tasks (one per day, until 2027) to a single
// "workdays" rule. Runs only while such old open tasks exist from today on, so it never repeats.
let migratingWork = false;
async function migrateWorkDays() {
  // the old copies were created by the work-calendar button with ids work_<date> (or work_<date>_<n>)
  const old = state.open.filter((t) => !t.ruleId && t.date >= state.today && /^work_\d{4}-\d\d-\d\d(_\d+)?$/.test(t.id));
  if (migratingWork || !old.length) return;
  migratingWork = true;
  try {
    if (!state.rules.some((r) => r.freq === 'workdays')) {
      await store.setRule('workdays', { freq: 'workdays', day: null, month: null, maybe: false,
        time: old[0].time || null, text: old[0].text, note: '' });
    }
    const at = Date.now();
    await store.updateMany(old.map((t) => ({ id: t.id, patch: { status: 'deleted', deletedAt: at } })));
    toast(`Work is now one rule (Settings → Recurring) · ${old.length} old copies removed`);
  } catch (err) {
    console.warn('workdays migration failed, will retry:', err);
  } finally { migratingWork = false; }
}

async function syncInstances() {
  migrateWorkDays();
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
  $('#add-target-btn').addEventListener('click', openCalendar);
  $('#cal-prev').addEventListener('click', () => { calMonth = L.addMonths(calMonth, -1); renderCalendar(); });
  $('#cal-next').addEventListener('click', () => { calMonth = L.addMonths(calMonth, 1); renderCalendar(); });
  $('#cal-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b && !b.disabled) pickTarget(b.dataset.day); });
  $('#cal-month').addEventListener('click', () => pickTarget(`m:${calMonth}`));
  $('#cal-today').addEventListener('click', () => pickTarget(state.today));
  $('#cal-close').addEventListener('click', () => $('#cal').close());
  $('#cal').addEventListener('click', (e) => { if (e.target.id === 'cal') $('#cal').close(); }); // tap outside
  $('#search').addEventListener('input', () => { clearTimeout(wire.t); wire.t = setTimeout(renderHistory, 200); });

  wireSwipe();
  $('#view').addEventListener('click', (e) => {
    if (swipeJustHappened && swipeJustHappened.contains(e.target)) return;
    if (e.target.id === 'move-overdue') { moveOverdueToToday(); return; }
    if (e.target.id === 'move-overdue-months') { moveOverdueMonths(); return; }
    if (e.target.id === 'more-days') { showMoreDays(); return; }
    const h = e.target.closest('h2[data-target]');
    if (h) { setTarget(h.dataset.target); $('#add-text').focus(); return; }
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

  $('#open-settings').addEventListener('click', () => { renderRules(); showRunStatus(); $('#settings').showModal(); });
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
  $('#s-backup-json').addEventListener('click', () => backup('json'));
  $('#s-backup-txt').addEventListener('click', () => backup('txt'));
  $('#s-restore').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); });

  $('#login-btn').addEventListener('click', async () => {
    $('#login-err').textContent = '';
    try { await store.signIn($('#login-email').value.trim(), $('#login-pw').value); }
    catch (err) { $('#login-err').textContent = err.code === 'auth/invalid-credential' ? 'Wrong email or password.' : (err.message || String(err)); }
  });
  $('#login-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#login-btn').click(); });

  setInterval(checkNewDay, 60_000);
  setInterval(markLate, 60_000); // every minute (plus right away when the app is opened)
  setInterval(showLastCheck, 4 * 60_000);
  document.addEventListener('visibilitychange', showLastCheck);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkNewDay(); markLate(); } });
}

async function reopen(t) {
  await store.updateTask(t.id, { status: 'open', doneAt: null });
  state.history = state.history.filter((x) => x.id !== t.id);
  renderIfHistory();
}

async function main() {
  if ('serviceWorker' in navigator) {
    // When a new version is published, the new service worker takes over and the page reloads once,
    // so the app never keeps running old code. (Not on the very first install.)
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloading && !$('#editor').open && !$('#settings').open) { reloading = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
      swReg = r;
      // look for a new version whenever the app comes back to the screen
      document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); });
    }).catch(() => {});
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
    // already allowed notifications on this device: re-register quietly (no prompt)
    if (store.mode === 'firebase' && 'serviceWorker' in navigator && window.Notification?.permission === 'granted') {
      navigator.serviceWorker.ready.then((reg) => store.enableNotifications(reg, false))
        .catch((err) => console.warn('push setup failed:', err));
    }
    showLastCheck();
    let gotOpen = false, gotRules = false;
    unsub.push(store.watchOpen((list) => {
      state.open = list; gotOpen = true;
      if (state.view !== 'history') render();
      if (gotRules) syncInstances();
    }));
    // Everything done from today on; after midnight listed() drops yesterday's by itself.
    unsub.push(store.watchDone(L.parseYmd(state.today).getTime(), (list) => {
      state.done = list;
      state.historyLoaded = false; // also when it was done on another device
      if (state.view !== 'history') render();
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
