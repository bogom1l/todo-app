# todo-app

A personal daily to-do list that stays in sync between a phone and a PC. It is installed as an app (PWA) from **https://bogom1l.github.io/todo-app/**.

vibe coded with claude code - opus 5.5

## What it does
- **Days**: today plus the next 21 days ("Show 21 more days" goes up to 31.12.2027). Tasks can have a time, a note, `?` for maybe, and `think:`. Drag a task between days. On the phone, swipe right for done and left for +1 day.
- **Colors**: a task turns yellow 10 min before its time and red once it is late. Missed days stay red at the top until moved. Weekends and official Bulgarian holidays are green.
- **Months**: things for a month without a day, tasks further ahead, and recurring rules (`monthly 25 | …`, `yearly 10.03 | …`, `workdays 09:00 | …` for Mon–Fri except holidays).
- **Done**: a finished task stays crossed out at the bottom of its day until midnight, then moves to History. Tap its circle again to undo. A missed task done today is shown under Today.
- **History**: every done task is kept forever and can be searched.
- **Notifications**: a push with vibration about 30 min before each timed task, plus a silent morning summary at 06:30.
- **Backup and restore** as `.json` or `.txt`. Works offline.

## How it works
| Part | Tech |
|---|---|
| App | One `index.html` + ES modules (`app.js`, `store.js`, `logic.js`), no build step, hosted on GitHub Pages |
| Data and login | Firebase Firestore (offline cache) + email/password auth; rules allow only the owner |
| Notifications | `notify.js` (firebase-admin + FCM) in GitHub Actions, started every 5 min by cron-job.org through `workflow_dispatch` |
| Offline / updates | `sw.js` service worker |

Everything runs on free tiers. Without a Firebase config, `?demo` runs the app on local storage only.

## Develop
```bash
npm test                         # logic tests (node --test)
npx http-server -p 5173 -c-1     # then open http://localhost:5173/?demo
```
Setup steps (Firebase, secrets, cron-job.org) are in [SETUP.md](SETUP.md).
