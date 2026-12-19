// Data layer. Firebase when config.js is filled in, otherwise a local demo store (localStorage).
// Collections: tasks, rules, tokens. Times are epoch milliseconds.
//
// task: { text, note, date|null, month 'YYYY-MM', time|null, maybe, kind 'task'|'think',
//         status 'open'|'done'|'deleted', order, createdAt, doneAt|null, deletedAt|null,
//         ruleId|null, notified }

const cfg = self.APP_CONFIG;
const SDK = self.FIREBASE_SDK;
// "?demo" in the address forces the local demo store (for trying things without touching real data).
const forceDemo = new URLSearchParams(self.location?.search || '').has('demo');
export const configured = !forceDemo && !!cfg?.firebase?.apiKey && !cfg.firebase.apiKey.startsWith('PASTE');

export function newTask(fields) {
  return {
    text: '', note: '', date: null, month: null, time: null, maybe: false, kind: 'task',
    status: 'open', order: 1000, createdAt: Date.now(), doneAt: null, deletedAt: null,
    ruleId: null, notified: false, ...fields,
  };
}

export async function createStore() {
  return configured ? firebaseStore() : demoStore();
}

// ---------------------------------------------------------------- Firebase

async function firebaseStore() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(cfg.firebase);
  const auth = A.getAuth(app);
  const db = F.initializeFirestore(app, {
    localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
  });
  const col = (n) => F.collection(db, n);
  let foregroundHooked = false;
  const snapList = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return {
    mode: 'firebase',
    onAuth: (cb) => A.onAuthStateChanged(auth, cb),
    signIn: (email, pw) => A.signInWithEmailAndPassword(auth, email, pw),
    signOut: () => A.signOut(auth),

    watchOpen: (cb) => F.onSnapshot(F.query(col('tasks'), F.where('status', '==', 'open')), (s) => cb(snapList(s))),
    watchRules: (cb) => F.onSnapshot(col('rules'), (s) => cb(snapList(s))),

    async addTask(t) { const ref = await F.addDoc(col('tasks'), newTask(t)); return ref.id; },
    updateTask: (id, patch) => F.updateDoc(F.doc(db, 'tasks', id), patch),
    async updateMany(list) {
      for (let i = 0; i < list.length; i += 400) { // a batch holds at most 500 writes
        const b = F.writeBatch(db);
        for (const { id, patch } of list.slice(i, i + 400)) b.update(F.doc(db, 'tasks', id), patch);
        await b.commit();
      }
    },
    async addTasks(list) {
      for (let i = 0; i < list.length; i += 400) {
        const b = F.writeBatch(db);
        for (const t of list.slice(i, i + 400)) b.set(F.doc(col('tasks')), newTask(t));
        await b.commit();
      }
    },
    /** Create rule instances that never existed (done/deleted ones are not recreated). Needs network. */
    async ensureInstances(instances) {
      for (const inst of instances) {
        const ref = F.doc(db, 'tasks', inst.id);
        try {
          await F.runTransaction(db, async (tx) => {
            if (!(await tx.get(ref)).exists()) {
              const { id, ...data } = inst;
              tx.set(ref, newTask(data));
            }
          });
        } catch { /* offline: try again next time */ }
      }
    },
    async loadHistory(before = null, limit = 200) {
      const q = F.query(col('tasks'),
        before ? F.where('doneAt', '<', before) : F.where('doneAt', '>', 0),
        F.orderBy('doneAt', 'desc'), F.limit(limit));
      return snapList(await F.getDocs(q));
    },
    async addRule(r) { await F.addDoc(col('rules'), { ...r, createdAt: Date.now() }); },
    /** Rule with a fixed id: safe when two devices do it at the same time. */
    async setRule(id, r) { await F.setDoc(F.doc(db, 'rules', id), { ...r, createdAt: Date.now() }); },
    deleteRule: (id) => F.deleteDoc(F.doc(db, 'rules', id)),

    /** All tasks (any status) dated on/after `date`, from the server. */
    async tasksFrom(date) {
      return snapList(await F.getDocsFromServer(F.query(col('tasks'), F.where('date', '>=', date))));
    },
    /** Create or overwrite tasks with fixed ids. */
    async putTasks(list) {
      for (let i = 0; i < list.length; i += 400) {
        const b = F.writeBatch(db);
        for (const { id, ...t } of list.slice(i, i + 400)) b.set(F.doc(db, 'tasks', id), newTask(t));
        await b.commit();
      }
    },
    /** When the notifier last ran (any run). */
    async lastCheck() { return (await F.getDocFromServer(F.doc(db, 'meta', 'lastCheck'))).data()?.at || null; },
    /** What the notifier wrote about its last run and last sent notification. */
    async runStatus() {
      const get = (id) => F.getDocFromServer(F.doc(db, 'meta', id)).then((s) => s.data() || null);
      const [run, sent, devices] = await Promise.all([get('lastRun'), get('lastSent'),
        F.getDocsFromServer(col('tokens')).then((s) => s.size)]);
      return { run, sent, devices };
    },
    /** Everything, straight from the server (not the local cache). */
    async exportAll() {
      const [t, r] = await Promise.all([F.getDocsFromServer(col('tasks')), F.getDocsFromServer(col('rules'))]);
      return { tasks: snapList(t), rules: snapList(r) };
    },
    /** Write a backup back, keeping ids (running it twice changes nothing). */
    async restore({ tasks = [], rules = [] }) {
      const all = [...tasks.map((x) => ['tasks', x]), ...rules.map((x) => ['rules', x])];
      for (let i = 0; i < all.length; i += 400) {
        const b = F.writeBatch(db);
        for (const [c, { id, ...data }] of all.slice(i, i + 400)) b.set(F.doc(db, c, id), data);
        await b.commit();
      }
    },

    /**
     * Register this device for push and listen while the app is open.
     * ask=true (the button) may show the permission prompt; ask=false (every app start) only runs
     * when permission was already given: it refreshes the token and re-attaches the listener,
     * which is lost on every reload.
     */
    async enableNotifications(registration, ask = true) {
      const M = await import(`${SDK}/firebase-messaging.js`);
      if (!(await M.isSupported())) throw new Error('Push is not supported in this browser.');
      if (ask) {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') throw new Error('Notification permission was not granted.');
      } else if (Notification.permission !== 'granted') return null;
      const messaging = M.getMessaging(app);
      const token = await M.getToken(messaging, { vapidKey: cfg.vapidKey, serviceWorkerRegistration: registration });
      await F.setDoc(F.doc(db, 'tokens', token), { token, createdAt: Date.now(), ua: navigator.userAgent });
      if (!foregroundHooked) {
        foregroundHooked = true;
        // When the app is on screen, Firebase hands the message to the page instead of showing it:
        // show the same notification ourselves.
        M.onMessage(messaging, (p) => registration.showNotification(p.data?.title || 'To-do', {
          body: p.data?.body || '', tag: p.data?.tag, ...(String(p.data?.tag || '').startsWith('summary') ? { silent: true } : { silent: false, vibrate: [300, 150, 300] }), icon: 'icons/icon-192.png', badge: 'icons/badge.png',
        }));
      }
      return token;
    },
  };
}

// ---------------------------------------------------------------- demo (localStorage)

function demoStore() {
  const KEY = 'todo-demo-v1';
  let data = JSON.parse(localStorage.getItem(KEY) || '{"tasks":{},"rules":{}}');
  const subs = { open: new Set(), rules: new Set() };
  const save = () => {
    localStorage.setItem(KEY, JSON.stringify(data));
    emit();
  };
  const emit = () => {
    const open = Object.entries(data.tasks).filter(([, t]) => t.status === 'open').map(([id, t]) => ({ id, ...t }));
    const rules = Object.entries(data.rules).map(([id, r]) => ({ id, ...r }));
    subs.open.forEach((cb) => cb(open));
    subs.rules.forEach((cb) => cb(rules));
  };
  const uid = () => Math.random().toString(36).slice(2, 12);
  const watch = (set) => (cb) => { set.add(cb); queueMicrotask(emit); return () => set.delete(cb); };

  return {
    mode: 'demo',
    onAuth: (cb) => { queueMicrotask(() => cb({ email: 'demo (local only)' })); return () => {}; },
    signIn: async () => {},
    signOut: async () => { if (confirm('Demo mode: clear all local demo data?')) { localStorage.removeItem(KEY); location.reload(); } },
    watchOpen: watch(subs.open),
    watchRules: watch(subs.rules),
    async addTask(t) { const id = uid(); data.tasks[id] = newTask(t); save(); return id; },
    async updateTask(id, patch) { Object.assign(data.tasks[id], patch); save(); },
    async updateMany(list) { for (const { id, patch } of list) Object.assign(data.tasks[id], patch); save(); },
    async addTasks(list) { for (const t of list) data.tasks[uid()] = newTask(t); save(); },
    async ensureInstances(instances) {
      let changed = false;
      for (const { id, ...t } of instances) if (!data.tasks[id]) { data.tasks[id] = newTask(t); changed = true; }
      if (changed) save();
    },
    async loadHistory(before = null, limit = 200) {
      return Object.entries(data.tasks).map(([id, t]) => ({ id, ...t }))
        .filter((t) => t.doneAt && (!before || t.doneAt < before))
        .sort((a, b) => b.doneAt - a.doneAt).slice(0, limit);
    },
    async addRule(r) { data.rules[uid()] = { ...r, createdAt: Date.now() }; save(); },
    async setRule(id, r) { data.rules[id] = { ...r, createdAt: Date.now() }; save(); },
    async deleteRule(id) { delete data.rules[id]; save(); },
    async tasksFrom(date) {
      return Object.entries(data.tasks).map(([id, t]) => ({ id, ...t })).filter((t) => t.date && t.date >= date);
    },
    async putTasks(list) { for (const { id, ...t } of list) data.tasks[id] = newTask(t); save(); },
    async lastCheck() { return Date.now() - 4 * 60000; },
    async runStatus() {
      // demo: pretend the last checks were a bit late, to show the line
      const at = Date.now() - 4 * 60000;
      return { run: { at, lateMin: 6, recent: [2, 3, 6, 4, 11, 3, 5] },
        sent: { at: at - 3600000, title: '18:00 · demo task', minsBefore: 19 } };
    },
    async exportAll() {
      return {
        tasks: Object.entries(data.tasks).map(([id, t]) => ({ id, ...t })),
        rules: Object.entries(data.rules).map(([id, r]) => ({ id, ...r })),
      };
    },
    async restore({ tasks = [], rules = [] }) {
      for (const { id, ...t } of tasks) data.tasks[id] = t;
      for (const { id, ...r } of rules) data.rules[id] = r;
      save();
    },
    async enableNotifications(registration) {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Notification permission was not granted.');
      throw new Error('Demo mode: push needs Firebase. Use "Test notification" to check how it looks.');
    },
  };
}
