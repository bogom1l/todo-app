// Pure logic shared by the app (browser) and the notifier (Node). No I/O here.

export const DAYS_AHEAD = 21;        // today + 21 more days are shown
export const NOTIFY_LEAD_MIN = 30;   // notify this many minutes before a timed task
export const NOTIFY_LATE_MIN = 25;   // still notify if the cron is up to this late after start (late beats never)
export const CRON_EVERY_MIN = 5;     // .github/workflows/notify.yml runs every 5 minutes
export const TIME_ZONE = 'Europe/Sofia';

// ---------- dates (all as 'YYYY-MM-DD' strings, local calendar dates) ----------

export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
export const daysInMonth = (y, m) => new Date(y, m, 0).getDate(); // m is 1-12
export const monthOf = (dateStr) => dateStr.slice(0, 7);
export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
export function dateRange(start, count) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(addDays(start, i));
  return out;
}
export const weekday = (dateStr) => parseYmd(dateStr).getDay(); // 0 = Sunday

/** Current date + minutes-since-midnight in the given time zone. */
export function zonedNow(now = new Date(), timeZone = TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function timeToMinutes(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export function normTime(h, m) {
  h = Number(h); m = Number(m);
  if (h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

// ---------- recurring rules ----------
// rule: { id, text, note, freq: 'monthly'|'yearly'|'workdays', day, month (1-12, yearly only), time, maybe }
// workdays = Mon–Fri except official Bulgarian non-working days (HOLIDAYS_BG)

export const isWorkday = (dateStr) => weekday(dateStr) >= 1 && weekday(dateStr) <= 5 && !HOLIDAYS_BG[dateStr];

export function ruleOccursOn(rule, dateStr) {
  if (rule.freq === 'workdays') return isWorkday(dateStr);
  const [y, m, d] = dateStr.split('-').map(Number);
  if (rule.freq === 'yearly' && m !== Number(rule.month)) return false;
  // day 31 in a 30-day month -> last day of that month
  return d === Math.min(Number(rule.day), daysInMonth(y, m));
}

export const ruleInstanceId = (ruleId, dateStr) => `r_${ruleId}_${dateStr}`;

/** Rule instances (as task objects with ids) that fall on the given dates. */
export function ruleInstances(rules, dates) {
  const out = [];
  for (const date of dates) {
    for (const r of rules) {
      if (!ruleOccursOn(r, date)) continue;
      out.push({
        id: ruleInstanceId(r.id, date),
        text: r.text, note: r.note || '', date, month: monthOf(date),
        time: r.time || null, maybe: !!r.maybe, kind: 'task',
        status: 'open', ruleId: r.id, order: 0,
      });
    }
  }
  return out;
}

/** Dates of a month on which a rule occurs. */
export function ruleDatesInMonth(rule, ym) {
  const [y, m] = ym.split('-').map(Number);
  const dates = dateRange(`${ym}-01`, daysInMonth(y, m));
  return dates.filter((d) => ruleOccursOn(rule, d));
}

/** "monthly 25 | Phone Bill", "yearly 07.03 ? 09:00 | Ivan birthday", "workdays 09:00 | work" */
export function parseRuleLine(line) {
  const w = /^\s*workdays\s*(\?)?\s*(?:(\d{1,2}):(\d{2}))?\s*\|\s*(.+?)\s*$/i.exec(line);
  if (w) {
    const time = w[2] ? normTime(w[2], w[3]) : null;
    if (w[2] && !time) return null;
    return { freq: 'workdays', day: null, month: null, maybe: !!w[1], time, text: w[4], note: '' };
  }
  const m = /^\s*(monthly|yearly)\s+(\d{1,2})(?:\.(\d{1,2}))?\s*(\?)?\s*(?:(\d{1,2}):(\d{2}))?\s*\|\s*(.+?)\s*$/i.exec(line);
  if (!m) return null;
  const freq = m[1].toLowerCase();
  const day = Number(m[2]);
  const month = m[3] ? Number(m[3]) : null;
  if (day < 1 || day > 31) return null;
  if (freq === 'yearly' && !(month >= 1 && month <= 12)) return null;
  const time = m[5] ? normTime(m[5], m[6]) : null;
  if (m[5] && !time) return null;
  return { freq, day, month: freq === 'yearly' ? month : null, maybe: !!m[4], time, text: m[7], note: '' };
}
export function parseRules(text) {
  return text.split(/\r?\n/).map(parseRuleLine).filter(Boolean);
}
export function formatRule(r) {
  if (r.freq === 'workdays') return `workdays${r.maybe ? ' ?' : ''}${r.time ? ' ' + r.time : ''} | ${r.text}`;
  const when = r.freq === 'yearly' ? `${pad(r.day)}.${pad(r.month)}` : String(r.day);
  return `${r.freq} ${when}${r.maybe ? ' ?' : ''}${r.time ? ' ' + r.time : ''} | ${r.text}`;
}

// ---------- task text ----------

/**
 * Parse a quick-add / imported line: "-? 08:00 - text" -> { text, time, maybe, kind }.
 * "think: ..." -> kind 'think'.
 */
export function parseTaskText(raw) {
  let s = raw.trim().replace(/^-\s*/, '');
  let maybe = false, time = null, kind = 'task', pin = false;
  if (s.startsWith('!')) { pin = true; s = s.slice(1).trim(); } // import: first task of the day
  if (s.startsWith('?')) { maybe = true; s = s.slice(1).trim(); }
  const tm = /^(\d{1,2}):(\d{2})\s*(?:-\s*)?(.*)$/.exec(s);
  if (tm && normTime(tm[1], tm[2])) { time = normTime(tm[1], tm[2]); s = tm[3].trim(); }
  if (!maybe && s.startsWith('?')) { maybe = true; s = s.slice(1).trim(); }
  const th = /^think:\s*/i.exec(s);
  if (th) { kind = 'think'; s = s.slice(th[0].length); }
  return { text: s, time, maybe, kind, ...(pin ? { pin: true } : {}) };
}

// ---------- ordering ----------

export function sortTasks(list) {
  return [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

/** Order value that places a new task: timed tasks go after the last task with time <= theirs. */
export function orderForNew(dayTasks, time) {
  const sorted = sortTasks(dayTasks);
  if (!sorted.length) return 1000;
  if (time) {
    const t = timeToMinutes(time);
    let idx = -1; // insert after idx
    sorted.forEach((x, i) => { if (x.time && timeToMinutes(x.time) <= t) idx = i; });
    if (idx === -1) {
      // before the first timed task that is later, else at end
      const later = sorted.findIndex((x) => x.time && timeToMinutes(x.time) > t);
      if (later === -1) return (sorted.at(-1).order ?? 0) + 1000;
      const prev = later === 0 ? (sorted[0].order ?? 0) - 1000 : sorted[later - 1].order ?? 0;
      return (prev + (sorted[later].order ?? 0)) / 2;
    }
    const next = sorted[idx + 1];
    return next ? ((sorted[idx].order ?? 0) + (next.order ?? 0)) / 2 : (sorted[idx].order ?? 0) + 1000;
  }
  return (sorted.at(-1).order ?? 0) + 1000;
}

// ---------- notifications ----------

/** Minutes from `now` until the task starts (negative = already started), or null. */
export function minutesUntil(task, now) {
  const t = timeToMinutes(task.time);
  if (t == null || !task.date) return null;
  if (task.date === now.date) return t - now.minutes;
  if (task.date === addDays(now.date, 1)) return t + 1440 - now.minutes;
  return null;
}

/** Minutes a still-open task of TODAY is past its time (> 0), else 0. now = { date, minutes }. */
export function lateMinutes(task, now) {
  if (task.status !== 'open' || task.date !== now.date) return 0;
  const t = timeToMinutes(task.time);
  return t != null && t < now.minutes ? now.minutes - t : 0;
}
export const SOON_MIN = 10; // yellow when a task starts within this many minutes
/** Minutes until a task of today starts, if it is open and starts within SOON_MIN (1..10), else 0. */
export function soonMinutes(task, now) {
  if (task.status !== 'open' || task.date !== now.date) return 0;
  const t = timeToMinutes(task.time);
  if (t == null) return 0;
  const left = t - now.minutes;
  return left >= 0 && left <= SOON_MIN ? Math.max(left, 1) : 0;
}
export function formatLate(min) {
  if (min < 60) return `late ${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return `late ${h} h${m ? ` ${m} min` : ''}`;
}

export function shouldNotify(task, now, lead = NOTIFY_LEAD_MIN, late = NOTIFY_LATE_MIN) {
  if (task.status !== 'open' || task.notified) return false;
  const m = minutesUntil(task, now);
  return m != null && m <= lead && m >= -late;
}

// ---------- work days & official non-working days (Bulgaria) ----------
// Labour Code art. 154: when a holiday (except Easter) falls on Sat/Sun, the next working day(s) are off.
// The Council of Ministers can add extra days later; those are not known yet.
export const HOLIDAYS_BG = {
  '2026-12-24': 'Бъдни вечер',
  '2026-12-25': 'Коледа',
  '2026-12-26': 'Коледа (втори ден)',
  '2026-12-28': 'компенсация за 26.12 (Коледа, събота)',
  '2027-01-01': 'Нова година',
  '2027-03-03': 'Ден на Освобождението',
  '2027-04-30': 'Велики петък',
  '2027-05-01': 'Ден на труда + Велика събота',
  '2027-05-02': 'Великден',
  '2027-05-03': 'Великден (втори ден)',
  '2027-05-04': 'компенсация за 1 май (Ден на труда, събота)',
  '2027-05-06': 'Гергьовден, Ден на храбростта',
  '2027-05-24': 'Ден на светите Кирил и Методий, на азбуката, просветата и културата',
  '2027-09-06': 'Ден на Съединението',
  '2027-09-22': 'Ден на Независимостта',
  '2027-12-24': 'Бъдни вечер',
  '2027-12-25': 'Коледа',
  '2027-12-26': 'Коледа (втори ден)',
  '2027-12-27': 'компенсация за 25.12 (Коледа, събота)',
  '2027-12-28': 'компенсация за 26.12 (Коледа, неделя)',
};
export const WORK_TASK = { time: '09:00', text: 'work [laptop, keys]' };
export const WORK_CALENDAR_END = '2027-12-31';

/**
 * Tasks (with fixed ids, so adding twice changes nothing) for every date in [from, to]:
 * a holiday line as the FIRST task of the day, and the work task on other Mon–Fri days.
 */
export function workCalendarTasks(from, to, openTasks = []) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = openTasks.filter((t) => t.date === d);
    const reason = HOLIDAYS_BG[d];
    if (reason) {
      const first = day.length ? Math.min(...day.map((t) => t.order ?? 0)) : 1000;
      out.push({ id: `hol_${d}`, text: `Неработен (почивен) ден — ${reason}`, note: '', date: d, month: monthOf(d),
        time: null, maybe: false, kind: 'task', order: first - 1000 });
    } else if (weekday(d) >= 1 && weekday(d) <= 5) {
      out.push({ id: `work_${d}`, ...WORK_TASK, note: '', date: d, month: monthOf(d), maybe: false, kind: 'task',
        order: orderForNew(day, WORK_TASK.time) });
    }
  }
  return out;
}

/**
 * What the "Add work days & holidays" button should write, given ALL tasks from `from` on (any status).
 * A day counts as covered only while it has the same task OPEN (same id, or same text from a file
 * import). Deleted ones are brought back under their id; done ones stay in History and the day gets
 * a fresh open copy with a new id. Returns { add, restore, skipped }.
 */
export function planWorkCalendar(from, to, tasksFromDate) {
  const key = (t) => `${t.date}|${norm(t.text || '')}`;
  const open = tasksFromDate.filter((t) => t.status === 'open');
  const covered = new Set(open.flatMap((t) => [t.id, key(t)]));
  const deleted = new Set(tasksFromDate.filter((t) => t.status === 'deleted').map((t) => t.id));
  const taken = new Set(tasksFromDate.map((t) => t.id));
  const add = [], restore = [];
  let skipped = 0;
  for (const t of workCalendarTasks(from, to, open)) {
    if (covered.has(t.id) || covered.has(key(t))) { skipped++; continue; }
    if (deleted.has(t.id)) { restore.push(t); continue; }
    let id = t.id;
    for (let n = 2; taken.has(id); n++) id = `${t.id}_${n}`; // the id is used by a done copy
    taken.add(id);
    add.push({ ...t, id });
  }
  return { add, restore, skipped };
}

// ---------- check-run stats (how late GitHub runs the notifier) ----------

/** New meta/lastRun doc from the previous one. late = minutes beyond the expected 5-minute gap. */
export function nextRunStats(prev, nowMs, keep = 48) {
  const gap = prev?.at ? (nowMs - prev.at) / 60000 : null;
  const late = gap == null ? null : Math.max(0, Math.round(gap - CRON_EVERY_MIN));
  // a gap over 3 hours means the notifier was off (e.g. not set up) — not a GitHub delay
  const recent = [...(prev?.recent || []), ...(late != null && gap < 180 ? [late] : [])].slice(-keep);
  return { at: nowMs, gapMin: gap == null ? null : Math.round(gap), lateMin: late, recent };
}

export function describeRuns(run, sent, nowMs) {
  if (!run?.at) return 'No scheduled checks yet: GitHub has not started the 5-minute schedule (manual "Run workflow" runs are not counted here).';
  const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const ago = Math.round((nowMs - run.at) / 60000);
  const lines = [`Last check: ${hhmm(run.at)}${run.lateMin != null ? ` (${run.lateMin} min late)` : ''} · ${ago} min ago`];
  if (run.recent?.length) {
    const r = [...run.recent].sort((a, b) => a - b);
    const median = r[Math.floor(r.length / 2)];
    lines.push(`Last ${r.length} checks: usually ${median} min late, worst ${r.at(-1)} min`);
  }
  if (sent?.at) {
    lines.push(`Last notification: ${hhmm(sent.at)} · “${sent.title}”${sent.minsBefore != null ? ` · ${sent.minsBefore >= 0 ? `${sent.minsBefore} min before` : `${-sent.minsBefore} min after`} start` : ''}`);
  }
  return lines.join('\n');
}

// ---------- morning summary ----------

export const SUMMARY_FROM_MIN = 6 * 60 + 30; // 06:30 Sofia
export const SUMMARY_UNTIL_MIN = 9 * 60;     // give up if the cron is very late

export const inSummaryWindow = (now) => now.minutes >= SUMMARY_FROM_MIN && now.minutes < SUMMARY_UNTIL_MIN;
export const shouldSendSummary = (now, lastSentDate) => inSummaryWindow(now) && lastSentDate !== now.date;

const taskLine = (t) => `${t.time ? t.time + ' ' : ''}${t.maybe ? '? ' : ''}${t.text}`;

/** { title, body } for today's open tasks, or null when there is nothing to say. */
export function buildSummary(openTasks, today, maxLines = 8) {
  const todays = sortTasks(openTasks.filter((t) => t.status === 'open' && t.date === today));
  const overdue = openTasks.filter((t) => t.status === 'open' && t.date && t.date < today).length;
  if (!todays.length && !overdue) return null;
  const n = todays.length;
  const title = `Today · ${n} task${n === 1 ? '' : 's'}${overdue ? ` · ${overdue} overdue` : ''}`;
  const lines = todays.slice(0, maxLines).map(taskLine);
  if (n > maxLines) lines.push(`+${n - maxLines} more`);
  if (!n) lines.push('Nothing planned for today.');
  return { title, body: lines.join('\n') };
}

// ---------- backup as readable text ----------

export function backupToText(tasks, rules, generatedAt = new Date()) {
  const out = [`Today — backup ${ymd(generatedAt)}`, ''];
  const block = (t, prefix) => {
    out.push(`  ${prefix} ${taskLine(t)}${t.kind === 'think' ? '  [think]' : ''}`);
    if (t.note) for (const l of t.note.split('\n')) out.push(`      ${l}`);
  };
  out.push('== Recurring ==');
  for (const r of rules) out.push(`  ${formatRule(r)}`);
  out.push('', '== Open ==');
  const open = tasks.filter((t) => t.status === 'open')
    .sort((a, b) => (a.date || a.month || '9999').localeCompare(b.date || b.month || '9999') || (a.order ?? 0) - (b.order ?? 0));
  let head = null;
  for (const t of open) {
    const h = t.date || (t.month ? `${t.month} (no day)` : 'someday');
    if (h !== head) { out.push(h); head = h; }
    block(t, '○');
  }
  out.push('', '== Done (newest first) ==');
  head = null;
  for (const t of tasks.filter((x) => x.status === 'done' && x.doneAt).sort((a, b) => b.doneAt - a.doneAt)) {
    const d = new Date(t.doneAt);
    const h = ymd(d);
    if (h !== head) { out.push(h); head = h; }
    block(t, `✓ ${pad(d.getHours())}:${pad(d.getMinutes())}`);
  }
  return out.join('\n') + '\n';
}

// ---------- import: today.txt ----------

const WEEKDAYS = [
  [0, /^(ned|нед|sun)/i], [1, /^(pon|пон|mon)/i], [2, /^(vt|вт|tue)/i], [3, /^(sr|ср|wed)/i],
  [4, /^(chet|cht|чет|thu)/i], [5, /^(pet|пет|fri)/i], [6, /^(sub|sab|съб|sat)/i],
];
function weekdayOf(word) {
  for (const [n, re] of WEEKDAYS) if (re.test(word)) return n;
  return null;
}
function nextWeekday(from, wd, inclusive) {
  let d = inclusive ? from : addDays(from, 1);
  while (weekday(d) !== wd) d = addDays(d, 1);
  return d;
}
function dateFromDayMonth(dd, mm, refDate) {
  // pick the year that puts the date closest at/after (refDate - 7 days)
  const y = Number(refDate.slice(0, 4));
  for (const yy of [y, y + 1]) {
    const s = `${yy}-${pad(mm)}-${pad(dd)}`;
    if (s >= addDays(refDate, -7)) return s;
  }
  return `${y + 1}-${pad(mm)}-${pad(dd)}`;
}

/**
 * today.txt: sections "Pon::" ... "//". Every line is a task, except lines indented with a
 * tab or 2+ spaces, which become the note of the previous task. A header may carry a date:
 * "Pon 21.12::". Without one, dates follow the weekdays forward from `today`.
 */
export function parseTodayTxt(text, today) {
  const tasks = [];
  let date = null, prevDate = null, last = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed === '...') continue;
    if (/^\/\/+$/.test(trimmed)) { last = null; continue; }
    const h = /^([^\s:]+)\s*(\d{1,2}\.\d{1,2}(?:\.\d{4})?)?\.?\s*::\s*(.*)$/.exec(trimmed);
    if (h && weekdayOf(h[1]) != null) {
      const wd = weekdayOf(h[1]);
      if (h[2]) {
        const [dd, mm, yy] = h[2].split('.').map(Number);
        date = yy ? `${yy}-${pad(mm)}-${pad(dd)}` : dateFromDayMonth(dd, mm, today);
      } else {
        date = prevDate ? nextWeekday(prevDate, wd, false) : nextWeekday(today, wd, true);
      }
      prevDate = date; last = null;
      if (h[3].trim()) { last = { ...parseTaskText(h[3]), note: '', date }; tasks.push(last); }
      continue;
    }
    if (!date) continue;
    if (last && /^(\t| {2,})/.test(line)) {
      last.note = last.note ? `${last.note}\n${trimmed}` : trimmed;
      continue;
    }
    last = { ...parseTaskText(trimmed), note: '', date };
    if (last.text) tasks.push(last);
  }
  return tasks.map((t) => ({ ...t, month: monthOf(t.date) }));
}

// ---------- import: calendar ----------

const MONTHS = [
  /^(jan|януар|yanuar|januar)/i, /^(feb|феврр?уар|fevruar)/i, /^(mar|март|mart)/i, /^(apr|април)/i,
  /^(may|май|mai|maj)/i, /^(jun|юни|yuni|juni)/i, /^(jul|юли|yuli|juli)/i, /^(aug|август|avgust)/i,
  /^(sep|септ|septemv)/i, /^(oct|окт|oktomv)/i, /^(nov|ноем|noemv)/i, /^(dec|декем|dekemv)/i,
];
function monthIndex(word) {
  const i = MONTHS.findIndex((re) => re.test(word));
  return i === -1 ? null : i + 1;
}

const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * calendar.txt: "December:" / "January 2027:" headers, items start with "-" at column 0,
 * any other non-empty line continues the previous item's note. "-DD.MM.YYYY - text" is dated.
 * Dated items that a rule already produces (same date, text starts with the rule text) are skipped.
 */
export function parseCalendarTxt(text, today, rules = []) {
  const items = [];
  let ym = null, prevMonth = null, year = Number(today.slice(0, 4)), last = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^-{3,}$/.test(trimmed)) continue;
    const h = /^([^\d\s:]+)\s*(\d{4})?\s*:$/.exec(trimmed);
    if (h && monthIndex(h[1]) && !line.startsWith('-')) {
      const mi = monthIndex(h[1]);
      if (h[2]) year = Number(h[2]);
      else if (prevMonth && mi < prevMonth) year += 1;
      prevMonth = mi; ym = `${year}-${pad(mi)}`; last = null;
      continue;
    }
    if (!ym) continue;
    if (line.startsWith('-')) {
      let body = line.slice(1).trim();
      let date = null;
      const d = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-?\s*(.*)$/.exec(body);
      if (d) { date = `${d[3]}-${pad(d[2])}-${pad(d[1])}`; body = d[4]; }
      last = { ...parseTaskText(body), note: '', date, month: date ? monthOf(date) : ym };
      items.push(last);
    } else if (last) {
      last.note = last.note ? `${last.note}\n${line.replace(/\s+$/, '')}` : line.replace(/\s+$/, '');
    }
  }
  const covered = (it) => it.date && rules.some((r) =>
    ruleOccursOn(r, it.date) && (norm(it.text).startsWith(norm(r.text)) || norm(r.text).startsWith(norm(it.text))));
  return items
    .filter((it) => it.text && !covered(it))
    .map((it) => ({ ...it, note: dedent(it.note) }));
}

function dedent(note) {
  if (!note) return '';
  const lines = note.split('\n');
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length));
  return lines.map((l) => l.slice(ind)).join('\n');
}
