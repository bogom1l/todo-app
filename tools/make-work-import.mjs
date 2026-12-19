// Writes copy-paste imports (today.txt format) for the work calendar:
//   node tools/make-work-import.mjs [from=today] [to=2027-12-31]
// -> private/4-work-days.txt, private/5-non-working-days.txt
import { writeFileSync, mkdirSync } from 'node:fs';
import { workCalendarTasks, ymd, weekday, WORK_CALENDAR_END } from '../logic.js';

const from = process.argv[2] || ymd(new Date());
const to = process.argv[3] || WORK_CALENDAR_END;
const WD = ['Ned', 'Pon', 'Vt', 'Sr', 'Chet', 'Pet', 'Sub'];
const head = (d) => `${WD[weekday(d)]} ${d.slice(8)}.${d.slice(5, 7)}.${d.slice(0, 4)}::`;

const all = workCalendarTasks(from, to);
const work = all.filter((t) => t.id.startsWith('work_'));
const off = all.filter((t) => t.id.startsWith('hol_'));

mkdirSync('private', { recursive: true });
writeFileSync('private/4-work-days.txt',
  work.map((t) => `${head(t.date)}\n${t.time} - ${t.text}\n//\n`).join('\n'));
writeFileSync('private/5-non-working-days.txt',
  off.map((t) => `${head(t.date)}\n!${t.text}\n//\n`).join('\n'));
console.log(`${work.length} work days, ${off.length} non-working days (${from} … ${to})`);
