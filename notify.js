// Run by GitHub Actions every ~5 min. Sends one silent push per timed task, 30 min before it.
// Needs env FIREBASE_SERVICE_ACCOUNT (the service-account JSON). `--dry-run` only prints.
import admin from 'firebase-admin';
import { zonedNow, addDays, shouldNotify, minutesUntil } from './logic.js';

const dryRun = process.argv.includes('--dry-run');
const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
// Not set up yet: exit quietly, so GitHub doesn't email a failure every 5 minutes.
if (!sa) { console.log('FIREBASE_SERVICE_ACCOUNT secret is not set yet — nothing to do.'); process.exit(0); }

admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();

const now = zonedNow();
const dates = [now.date, addDays(now.date, 1)];
const snap = await db.collection('tasks').where('date', 'in', dates).get();
const due = snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() })).filter((t) => shouldNotify(t, now));
console.log(`${now.date} ${Math.floor(now.minutes / 60)}:${String(now.minutes % 60).padStart(2, '0')} Sofia — ${snap.size} task(s) today/tomorrow, ${due.length} due`);
if (!due.length) process.exit(0);

const tokenDocs = (await db.collection('tokens').get()).docs;
const tokens = tokenDocs.map((d) => d.id);
if (!tokens.length) console.log('No devices registered (enable notifications in Settings).');

for (const t of due) {
  const mins = minutesUntil(t, now);
  const title = `${t.time} · ${t.maybe ? '? ' : ''}${t.text}`.slice(0, 120);
  const body = mins > 0 ? `in ${mins} min${t.note ? ' · ' + t.note.split('\n')[0] : ''}` : 'now';
  console.log(`→ ${title} (${body})`);
  if (dryRun) continue;
  if (tokens.length) {
    const res = await admin.messaging().sendEachForMulticast({
      tokens,
      data: { title, body: body.slice(0, 200), tag: t.id },
      webpush: { headers: { Urgency: 'normal', TTL: String(60 * 60) } },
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
  }
  await t.ref.update({ notified: true });
}
