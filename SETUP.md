# Today: стъпки за пускане

Всичко е безплатно. Отнема около 15 минути, веднъж.

## 1. GitHub хранилище
1. Отвори https://github.com/new, сложи име **todo-app**, избери **Public** и не добавяй README. Натисни **Create repository**.
2. Кажи на Claude, че е готово. Той качва кода с `git push` (първия път Windows ще отвори прозорец за вход в GitHub).
3. В хранилището: **Settings → Pages → Branch: `main` / `(root)` → Save**.
   След около минута приложението е на **https://bogom1l.github.io/todo-app/**

## 2. Firebase проект
Отвори https://console.firebase.google.com → **Create a project** → име `today` → Google Analytics: **off**.

**a) Вход**
- **Build → Authentication → Get started → Email/Password → Enable → Save**.
- Таб **Users → Add user**: твоят имейл и парола (нова, само за това приложение).
- Копирай **User UID** от таблицата.
- Таб **Settings → Authorized domains → Add domain** → `bogom1l.github.io`.

**b) База**
- **Build → Firestore Database → Create database** → location `eur3 (europe-west)` → **Production mode**.
- Таб **Rules**: постави съдържанието на `firestore.rules`, като замениш `PASTE_YOUR_UID` с твоя UID → **Publish**.

**c) Конфигурация за приложението** (тези стойности са публични, можеш да ги пратиш на Claude в чата)
- ⚙ **Project settings → General → Your apps → `</>` (Web)** → име `today` → **Register app**. Копирай обекта `firebaseConfig`.
- ⚙ **Project settings → Cloud Messaging → Web Push certificates → Generate key pair**. Копирай ключа.
- Прати двете на Claude или ги сложи сам в `config.js`.

**d) Ключ за известията** (⚠ този е таен: НЕ го пращай в чата)
- ⚙ **Project settings → Service accounts → Generate new private key** → изтегля се JSON файл.
- В GitHub хранилището: **Settings → Secrets and variables → Actions → New repository secret**
  - Name: `FIREBASE_SERVICE_ACCOUNT`
  - Secret: цялото съдържание на JSON файла
- След това изтрий JSON файла от компютъра.

## 3. Телефон (Samsung)
1. Отвори https://bogom1l.github.io/todo-app/ в **Chrome** и влез.
2. **⋮ → Add to Home screen → Install**.
3. Отвори приложението от иконата → ⚙ **Settings → Enable on this device → Allow**.
4. Натисни **Test notification**. Когато се появи, задръж пръст върху него → **Silent** (или: Settings на телефона → Notifications → App notifications → Today → Silent). Така Samsung няма да звъни и вибрира, каквото и да стане.

## 4. Компютър
Отвори същия адрес в Chrome или Edge. Иконата за инсталиране в адресната лента го прави отделно приложение. Не е задължително.

## 5. Внасяне на сегашните списъци
⚙ **Settings → Import**, в този ред:
1. **recurring rules**: съдържанието на `private/1-rules.txt` → Preview → Import
2. **calendar**: `private/2-calendar.txt` → Preview → Import (сметките, които правилата създават сами, се пропускат)
3. **today.txt**: целият ти today.txt → Preview → Import

## 6. Будилник за проверките (cron-job.org)
GitHub не пуска проверката сам. cron-job.org натиска „Run workflow“ на всеки 5 минути. Ако cron-job.org спре, спират и известията (в приложението „checked HH:MM“ става червено).

1. **GitHub → Settings (профила) → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
   - Name: `cron-job notify`, Expiration: най-дългото позволено (и си сложи задача да го подновиш)
   - Repository access: **Only select repositories → todo-app**
   - Permissions → Repository permissions → **Actions: Read and write** (нищо друго)
   - Generate → копирай токена (показва се само веднъж). **Не го пращай никъде другаде.**
2. **cron-job.org → Create cronjob**
   - URL: `https://api.github.com/repos/bogom1l/todo-app/actions/workflows/notify.yml/dispatches`
   - Execution schedule: **Every 5 minutes**
   - Advanced → Request method: **POST**
   - Headers: `Authorization: Bearer <токена>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`
   - Request body: `{"ref":"main"}`
   - **Test run** → отговор **204** = готово.

## 7. Проверка на известията
GitHub → **Actions → notify → Run workflow**. В лога пише колко задачи е намерил и на кои е пратил известие.
Нормално е GitHub да пуска проверката с 5–15 минути закъснение. Затова известието идва 30 минути преди задачата.

---

### Как се ползва
- **Добавяне:** пишеш горе и натискаш Enter. В падащото меню избираш ден или месец (кликът върху заглавие на ден също го избира).
  - `18:00 звънни на баба` → с час (и известие)
  - `?нещо` → „може би“
  - `10.03 торта за Иван` → на конкретна дата, дори извън 21-те дни
  - `think: ...` → за размисъл
- **Отметка:** кръгчето. Задачата остава зачеркната най-долу в деня си до полунощ, после отива в **History** завинаги. Второ докосване на кръгчето я връща. Пропусната задача, свършена днес, стои под **Today**.
- **Промяна / бележка / преместване:** кликни върху текста. На компютър можеш и да влачиш между дните, на телефона със задържане.
- **Swipe на телефона:** надясно = готово, наляво = един ден по-късно (пропусната задача отива за утре).
- **Пропуснати задачи** остават в червено най-горе, докато не ги преместиш. Бутонът **Move all to today** ги мести всички наведнъж.
- **Сутрешно обобщение:** тихо известие около 06:30 със задачите за деня (GitHub може да закъснее до ~15 мин).
- **Резервно копие:** ⚙ Settings → Backup → `.json` (за възстановяване) или `.txt` (за четене). **Restore from .json** го връща обратно.
- **Months:** нещата за месеца без дата, задачите след 21-ия ден и повтарящите се (↻).
- **Повтарящи се:** ⚙ Settings → Recurring, напр. `monthly 25 | Phone Bill`, `yearly 10.03 | Рожден ден Иван`.
