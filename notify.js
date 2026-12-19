// Run by GitHub Actions every ~5 min. Sends silent pushes:
//  - one per timed task, 30 min before it
//  - one morning summary of today's tasks, from 06:30 Sofia time (once a day)
// Needs env FIREBASE_SERVICE_ACCOUNT (the service-account JSON). `--dry-run` only prints.
import admin from 'firebase-admin';
import { zonedNow, addDays, shouldNotify, minutesUntil, inSummaryWindow, shouldSendSummary, buildSummary, nextRunStats } from './logic.js';

const dryRun = process.argv.includes('--dry-run');
const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
// Not set up yet: exit quietly, so GitHub doesn't email a failure every 5 minutes.
if (!sa) { console.log('FIREBASE_SERVICE_ACCOUNT secret is not set yet — nothing to do.'); process.exit(0); }

admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const now = zonedNow();
console.log(`${now.date} ${Math.floor(now.minutes / 60)}:${String(now.minutes % 60).padStart(2, '0')} Sofia`);

// ---- how late is GitHub? (shown in the app: Settings → Notifications)
// Only scheduled runs count; a manual "Run workflow" would make the gaps look wrong.
if (!dryRun && process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
  const runRef = db.collection('meta').doc('lastRun');
  const stats = nextRunStats((await runRef.get()).data(), Date.now());
  await runRef.set(stats);
  console.log(`gap since previous check: ${stats.gapMin ?? '—'} min (late ${stats.lateMin ?? '—'})`);
}

let tokens = null;
/** Returns how many devices got it. 0 = nothing delivered, so the caller must NOT mark it as sent. */
async function send(title, body, tag) {
  console.log(`→ ${title} | ${body.replace(/\n/g, ' / ')}`);
  if (dryRun) return 0;
  tokens ??= (await db.collection('tokens').get()).docs.map((d) => d.id);
  if (!tokens.length) { console.log('  not sent: no devices registered (Settings → Enable on this device).'); return 0; }
  const res = await admin.messaging().sendEachForMulticast({
    tokens,
    data: { title: title.slice(0, 120), body: body.slice(0, 1000), tag },
    // high = delivered right away even when the phone is idle (Doze). It is still silent.
    webpush: { headers: { Urgency: 'high', TTL: String(60 * 60) } },
  });
  // forget devices that unsubscribed
  await Promise.all(res.responses.map((r, i) => {
    const code = r.error?.code || '';
    if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token')) {
      return db.collection('tokens').doc(tokens[i]).delete();
    }
    if (r.error) console.error('send failed:', code, r.error.message);
    return null;
  }));
  console.log(`  delivered to ${res.successCount}/${tokens.length} device(s)`);
  return res.successCount;
}

// ---- morning summary
if (inSummaryWindow(now)) {
  const metaRef = db.collection('meta').doc('summary');
  const last = (await metaRef.get()).data()?.date;
  if (shouldSendSummary(now, last)) {
    const open = (await db.collection('tasks').where('status', '==', 'open').get()).docs.map((d) => d.data());
    const s = buildSummary(open, now.date);
    // nothing to say also counts as done for today; a failed send is retried on the next check
    const delivered = s ? await send(s.title, s.body, `summary-${now.date}`) : 1;
    if (!s) console.log('Summary: nothing for today.');
    if (!dryRun && delivered) await metaRef.set({ date: now.date, sentAt: Date.now() });
  }
}

// ---- 30 min before timed tasks
const snap = await db.collection('tasks').where('date', 'in', [now.date, addDays(now.date, 1)]).get();
const due = snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() })).filter((t) => shouldNotify(t, now));
console.log(`${snap.size} task(s) today/tomorrow, ${due.length} due`);
for (const t of due) {
  const mins = minutesUntil(t, now);
  const title = `${t.time} · ${t.maybe ? '? ' : ''}${t.text}`;
  const body = mins > 0 ? `in ${mins} min${t.note ? ' · ' + t.note.split('\n')[0] : ''}` : 'now';
  const delivered = await send(title, body, t.id);
  if (!dryRun && delivered) { // not delivered -> try again on the next check (while still in the window)
    await t.ref.update({ notified: true });
    await db.collection('meta').doc('lastSent').set({ at: Date.now(), title: title.slice(0, 80), minsBefore: mins });
  }
}
