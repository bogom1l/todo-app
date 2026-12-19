import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, ruleOccursOn, ruleInstances, parseRuleLine, parseRules, formatRule, parseTaskText,
  orderForNew, minutesUntil, shouldNotify, parseTodayTxt, parseCalendarTxt, zonedNow, addMonths,
  shouldSendSummary, buildSummary, backupToText, workCalendarTasks, HOLIDAYS_BG, weekday,
  nextRunStats, describeRuns, planWorkCalendar, lateMinutes, formatLate,
} from '../logic.js';

test('workCalendarTasks: holidays first, work on other weekdays', () => {
  const open = [{ date: '2026-12-21', order: 1000, time: '08:00' }, { date: '2026-12-21', order: 2000, time: null },
    { date: '2026-12-24', order: 1000, text: 'x' }];
  const all = workCalendarTasks('2026-12-19', '2027-12-31', open);
  const byId = Object.fromEntries(all.map((t) => [t.id, t]));
  assert.ok(!byId['work_2026-12-19'] && !byId['work_2026-12-20']);             // weekend
  assert.equal(byId['work_2026-12-21'].time, '09:00');
  assert.ok(byId['work_2026-12-21'].order > 1000 && byId['work_2026-12-21'].order < 2000); // after 08:00
  assert.ok(byId['hol_2026-12-24'].order < 1000);                             // first of the day
  assert.ok(byId['hol_2026-12-24'].text.startsWith('Неработен (почивен) ден — Бъдни вечер'));
  assert.ok(!byId['work_2026-12-24'] && !byId['work_2026-12-28'] && !byId['work_2027-05-04']);
  assert.ok(byId['hol_2026-12-26']);                                          // holiday on a Saturday still listed
  assert.ok(byId['work_2027-12-31']);
  assert.equal(all.filter((t) => t.id.startsWith('hol_')).length, Object.keys(HOLIDAYS_BG).length);
  // compensation days land on Mondays/Tuesdays
  for (const d of ['2026-12-28', '2027-05-04', '2027-12-27', '2027-12-28']) assert.ok([1, 2].includes(weekday(d)), d);
  // sanity: date + weekday of a few fixed holidays
  assert.equal(weekday('2027-05-02'), 0); // Easter Sunday
  assert.equal(weekday('2027-01-01'), 5); // Friday
});

test('planWorkCalendar: restore deleted, re-add done, no duplicates of open ones', () => {
  const W = 'work [laptop, keys]';
  const tasks = [
    { id: 'work_2026-12-21', date: '2026-12-21', text: W, status: 'done' },        // done -> new open copy
    { id: 'work_2026-12-22', date: '2026-12-22', text: W, status: 'deleted' },     // deleted -> restore
    { id: 'abc', date: '2026-12-23', text: W, status: 'open' },                    // open from a file -> keep
    { id: 'hol_2026-12-24', date: '2026-12-24', text: 'x', status: 'deleted' },    // deleted holiday -> restore
    { id: 'zzz', date: '2026-12-29', text: W, status: 'done' },                    // done file copy -> add
  ];
  const p = planWorkCalendar('2026-12-21', '2026-12-31', tasks);
  assert.deepEqual(p.restore.map((t) => t.id), ['work_2026-12-22', 'hol_2026-12-24']);
  assert.ok(p.add.some((t) => t.id === 'work_2026-12-21_2'));                     // done one keeps its id
  assert.ok(p.add.some((t) => t.id === 'work_2026-12-29'));
  assert.ok(!p.add.some((t) => t.date === '2026-12-23'));
  assert.equal(p.skipped, 1);
  const again = planWorkCalendar('2026-12-21', '2026-12-31',
    [...tasks, ...[...p.add, ...p.restore].map((t) => ({ ...t, status: 'open' }))]);
  assert.equal(again.add.length + again.restore.length, 0);                      // second press: nothing
});

test('lateMinutes: today, open, time already passed', () => {
  const now = { date: '2026-12-21', minutes: 18 * 60 + 8 }; // 18:08
  const t = { status: 'open', date: '2026-12-21' };
  assert.equal(lateMinutes({ ...t, time: '17:50' }, now), 18);
  assert.equal(lateMinutes({ ...t, time: '18:08' }, now), 0);    // exactly now: not late yet
  assert.equal(lateMinutes({ ...t, time: '18:30' }, now), 0);
  assert.equal(lateMinutes({ ...t, time: null }, now), 0);       // no time: never late
  assert.equal(lateMinutes({ ...t, time: '09:00', status: 'done' }, now), 0);
  assert.equal(lateMinutes({ ...t, time: '09:00', date: '2026-12-22' }, now), 0);
  assert.equal(formatLate(18), 'late 18 min');
  assert.equal(formatLate(578), 'late 9 h 38 min');
  assert.equal(formatLate(120), 'late 2 h');
});

test('morning summary window: from 06:30, once a day', () => {
  const at = (h, m) => ({ date: '2026-12-21', minutes: h * 60 + m });
  assert.ok(!shouldSendSummary(at(6, 29), null));
  assert.ok(shouldSendSummary(at(6, 30), null));
  assert.ok(shouldSendSummary(at(6, 47), '2026-12-20'));   // late cron still sends
  assert.ok(!shouldSendSummary(at(6, 47), '2026-12-21'));  // already sent today
  assert.ok(!shouldSendSummary(at(9, 0), null));
});

test('buildSummary lists today in order and counts overdue', () => {
  const open = [
    { status: 'open', date: '2026-12-21', order: 2000, text: 'belejki' },
    { status: 'open', date: '2026-12-21', order: 1000, time: '08:00', text: 'rabota' },
    { status: 'open', date: '2026-12-19', order: 1000, text: 'old' },
    { status: 'open', date: '2026-12-22', order: 1000, text: 'tomorrow' },
    { status: 'open', date: null, month: '2026-12', text: 'month item' },
  ];
  const s = buildSummary(open, '2026-12-21');
  assert.equal(s.title, 'Today · 2 tasks · 1 overdue');
  assert.equal(s.body, '08:00 rabota\nbelejki');
  assert.equal(buildSummary([], '2026-12-21'), null);
  const many = Array.from({ length: 10 }, (_, i) => ({ status: 'open', date: 'd', order: i, text: `t${i}` }));
  assert.ok(buildSummary(many, 'd', 8).body.endsWith('+2 more'));
});

test('backupToText has open, done and rules', () => {
  const txt = backupToText([
    { status: 'open', date: '2026-12-21', order: 1, text: 'a', note: 'n1' },
    { status: 'done', date: '2026-12-19', doneAt: new Date(2026, 11, 19, 15, 5).getTime(), text: 'b' },
    { status: 'deleted', date: '2026-12-19', text: 'gone' },
  ], [{ freq: 'monthly', day: 25, text: 'Bill' }], new Date(2026, 11, 21));
  assert.ok(txt.includes('monthly 25 | Bill'));
  assert.ok(txt.includes('  ○ a\n      n1'));
  assert.ok(txt.includes('2026-12-19\n  ✓ 15:05 b'));
  assert.ok(!txt.includes('gone'));
});

test('addDays / addMonths cross boundaries', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(addMonths('2026-12', 1), '2027-01');
});

test('monthly rule on day 31 falls on the last day of short months', () => {
  const r = { freq: 'monthly', day: 31 };
  assert.ok(ruleOccursOn(r, '2027-02-28'));
  assert.ok(ruleOccursOn(r, '2027-01-31'));
  assert.ok(!ruleOccursOn(r, '2027-01-30'));
});

test('yearly rule only in its month', () => {
  const r = { freq: 'yearly', day: 15, month: 4 };
  assert.ok(ruleOccursOn(r, '2027-04-15'));
  assert.ok(!ruleOccursOn(r, '2027-05-15'));
});

test('ruleInstances gives stable ids', () => {
  const rules = [{ id: 'y', freq: 'monthly', day: 25, text: 'Phone Bill' }];
  const out = ruleInstances(rules, ['2026-12-24', '2026-12-25']);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'r_y_2026-12-25');
  assert.equal(out[0].text, 'Phone Bill');
});

test('parseRuleLine', () => {
  assert.deepEqual(parseRuleLine('monthly 25 | Phone Bill'),
    { freq: 'monthly', day: 25, month: null, maybe: false, time: null, text: 'Phone Bill', note: '' });
  const t = parseRuleLine('yearly 07.03 ? 9:30 | Иван рожден ден');
  assert.equal(t.month, 3); assert.equal(t.maybe, true); assert.equal(t.time, '09:30');
  assert.equal(parseRuleLine('yearly 15 | no month'), null);
  assert.equal(parseRuleLine('weekly 1 | nope'), null);
  assert.equal(formatRule(t), 'yearly 07.03 ? 09:30 | Иван рожден ден');
  assert.equal(parseRules('monthly 1 | Gym\n\n# comment\nmonthly 15 | Transport').length, 2);
});

test('parseTaskText handles dash, ?, time, think', () => {
  assert.deepEqual(parseTaskText('08:00 - trygvam za rabota'), { text: 'trygvam za rabota', time: '08:00', maybe: false, kind: 'task' });
  assert.deepEqual(parseTaskText('-?Phone 3 meseca'), { text: 'Phone 3 meseca', time: null, maybe: true, kind: 'task' });
  assert.equal(parseTaskText('9:05 звънни на баба').time, '09:05');
  assert.equal(parseTaskText('think: kakva usluga').kind, 'think');
  assert.equal(parseTaskText('25:00 not a time').time, null);
});

test('orderForNew puts timed tasks in time order', () => {
  const day = [
    { order: 1000, time: '08:00' },
    { order: 2000, time: null },
    { order: 3000, time: '18:00' },
  ];
  const o = orderForNew(day, '12:00');
  assert.ok(o > 1000 && o < 3000);
  assert.ok(orderForNew(day, '07:00') < 1000);
  assert.ok(orderForNew(day, '20:00') > 3000);
  assert.equal(orderForNew(day, null), 4000);
  assert.equal(orderForNew([], '10:00'), 1000);
});

test('notification window: 30 min before, tolerant to a late cron', () => {
  const now = { date: '2026-12-21', minutes: 7 * 60 + 40 }; // 07:40
  const t = { status: 'open', date: '2026-12-21', time: '08:00' };
  assert.equal(minutesUntil(t, now), 20);
  assert.ok(shouldNotify(t, now));
  assert.ok(!shouldNotify({ ...t, notified: true }, now));
  assert.ok(!shouldNotify({ ...t, status: 'done' }, now));
  assert.ok(!shouldNotify({ ...t, time: '09:00' }, now));          // 80 min away
  assert.ok(shouldNotify({ ...t, time: '07:35' }, now));           // 5 min late is fine
  assert.ok(shouldNotify({ ...t, time: '07:20' }, now));           // 20 min late: still sent
  assert.ok(!shouldNotify({ ...t, time: '07:00' }, now));          // 40 min late: skip
  assert.ok(!shouldNotify({ ...t, time: null }, now));             // no time: never
  // across midnight
  const late = { date: '2026-12-21', minutes: 23 * 60 + 50 };
  assert.ok(shouldNotify({ status: 'open', date: '2026-12-22', time: '00:10' }, late));
});

test('zonedNow uses Sofia time', () => {
  // 2026-12-21 06:30 UTC = 09:00 in Sofia (UTC+2 in winter)
  const z = zonedNow(new Date(Date.UTC(2026, 11, 21, 6, 30)));
  assert.deepEqual(z, { date: '2026-12-21', minutes: 8 * 60 + 30 });
});

const TODAY_SAMPLE = `Sub::

 да измия чиниите
 да полея цветята
 да взема душ


da sgotvq supa

-zapazwam chas za frizior

//

Ned::

-?kino vecherta

//

Pon::

08:00 - trygvam za rabota (laptop, klyuchove)

belejki tel


-poruchkata e v magazina.
   AKO NE SE OBADQT do petak -> az da zvunna.

//

Vt::

08:00 - trygvam za rabota

//

...
`;

test('parseTodayTxt assigns weekdays forward from today', () => {
  const tasks = parseTodayTxt(TODAY_SAMPLE, '2026-12-19'); // a Saturday
  const byDate = (d) => tasks.filter((t) => t.date === d).map((t) => t.text);
  assert.deepEqual(byDate('2026-12-19'), [
    'да измия чиниите', 'да полея цветята', 'да взема душ',
    'da sgotvq supa', 'zapazwam chas za frizior',
  ]);
  const sun = tasks.find((t) => t.date === '2026-12-20');
  assert.equal(sun.maybe, true);
  const mon = tasks.filter((t) => t.date === '2026-12-21');
  assert.equal(mon[0].time, '08:00');
  assert.equal(mon[2].note, 'AKO NE SE OBADQT do petak -> az da zvunna.');
  assert.equal(tasks.filter((t) => t.date === '2026-12-22').length, 1);
  assert.equal(mon[0].month, '2026-12');
});

test('parseTodayTxt: full dates with year and ! pin', () => {
  const t = parseTodayTxt('Pon 27.12.2027::\n!Неработен (почивен) ден — x\n09:00 - work\n//\n', '2026-12-19');
  assert.equal(t[0].date, '2027-12-27');
  assert.equal(t[0].pin, true);
  assert.equal(t[0].text, 'Неработен (почивен) ден — x');
  assert.equal(t[1].time, '09:00');
  assert.equal(t[1].pin, undefined);
});

test('nextRunStats / describeRuns', () => {
  const t0 = Date.UTC(2026, 11, 21, 15, 30);
  const a = nextRunStats(null, t0);
  assert.equal(a.lateMin, null);
  const b = nextRunStats(a, t0 + 16 * 60000);
  assert.equal(b.gapMin, 16); assert.equal(b.lateMin, 11); assert.deepEqual(b.recent, [11]);
  const c = nextRunStats(b, t0 + 16 * 60000 + 5 * 3600000); // off for 5 h: not counted
  assert.deepEqual(c.recent, [11]);
  assert.match(describeRuns(b, null, t0 + 20 * 60000), /\(11 min late\) · 4 min ago/);
  assert.match(describeRuns(null, null, 0), /No scheduled checks yet/);
});

test('parseTodayTxt: explicit dates in headers and wrap past a week', () => {
  const t = parseTodayTxt('Pon 28.12::\n-a\n//\nPon::\n-b\n', '2026-12-19');
  assert.equal(t[0].date, '2026-12-28');
  assert.equal(t[1].date, '2027-01-04');
});

const CAL_SAMPLE = `December:

-25.12.2026 - Phone Bill

-30.12.2026 - Chrd Ivan - podarak (v shkafa)

---


January 2027:

-01.01.2027 - Gym Bill

-da opravq vratata sam.
 => ako ne stane -> zvunq na majstor

-15.01.2027 - Music абонамент всеки месец се подновява

---

February:

-podarak za priqtel
 идея за подарък

-think: q: kak da pochivam poveche?
       a: po-rano lqgane
	-po-malko telefon.

---

March:

-proleten remont
`;

test('parseCalendarTxt: months, years, notes, rule dedupe', () => {
  const rules = parseRules('monthly 25 | Phone Bill\nmonthly 1 | Gym Bill\nmonthly 15 | Music абонамент');
  const items = parseCalendarTxt(CAL_SAMPLE, '2026-12-19', rules);
  const texts = items.map((i) => i.text);
  assert.ok(!texts.includes('Phone Bill'));
  assert.ok(!texts.includes('Gym Bill'));
  assert.ok(!texts.some((t) => t.startsWith('Music')));
  const bday = items.find((i) => i.text.startsWith('Chrd Ivan'));
  assert.equal(bday.date, '2026-12-30');
  const door = items.find((i) => i.text.startsWith('da opravq'));
  assert.equal(door.date, null);
  assert.equal(door.month, '2027-01');
  assert.equal(door.note, '=> ako ne stane -> zvunq na majstor');
  const think = items.find((i) => i.kind === 'think');
  assert.equal(think.month, '2027-02');
  assert.ok(think.note.includes('a: po-rano lqgane'));
  assert.ok(think.note.includes('-po-malko telefon'));
  assert.equal(items.find((i) => i.text.startsWith('proleten')).month, '2027-03');
});

test('workdays rule: Mon–Fri, skips weekends and BG holidays', async () => {
  const L = await import('../logic.js');
  const r = L.parseRuleLine('workdays 09:00 | work');
  assert.deepEqual([r.freq, r.time, r.text], ['workdays', '09:00', 'work']);
  assert.equal(L.formatRule(r), 'workdays 09:00 | work');
  assert.equal(L.ruleOccursOn(r, '2026-12-21'), true);  // Mon
  assert.equal(L.ruleOccursOn(r, '2026-12-19'), false); // Sat
  assert.equal(L.ruleOccursOn(r, '2026-12-24'), false); // Christmas Eve
  assert.equal(L.ruleOccursOn(r, '2026-12-28'), false); // compensation day
  assert.equal(L.ruleDatesInMonth(r, '2027-01').length, 20);
});

test('soonMinutes: yellow within 10 min before start', async () => {
  const L = await import('../logic.js');
  const task = { status: 'open', date: '2026-12-19', time: '18:30' };
  const at = (h, m) => ({ date: '2026-12-19', minutes: h * 60 + m });
  assert.equal(L.soonMinutes(task, at(18, 19)), 0);
  assert.equal(L.soonMinutes(task, at(18, 20)), 10);
  assert.equal(L.soonMinutes(task, at(18, 29)), 1);
  assert.equal(L.soonMinutes(task, at(18, 30)), 1);
  assert.equal(L.soonMinutes(task, at(18, 31)), 0);
});
