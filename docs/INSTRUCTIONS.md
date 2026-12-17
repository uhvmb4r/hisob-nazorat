# Hisob Nazorat — instructions for the future

Everything you need to run, publish, extend and hand over this project.
Russian technical details are in [README.md](../README.md); the 1C file format is in [1c-export.md](1c-export.md).

> **Status: demo.** All companies, people, forms, rules and deadlines are fictional.
> Do not enter real client data until the "Before real clients" checklist below is done.

---

## 1. What exists and where

| What | Where |
|---|---|
| Source code | https://github.com/uhvmb4r/hisob-nazorat (branch `main`) |
| Demo on claude.ai (only you can open it; data saved in your Claude account) | https://claude.ai/artifact/Mo32omhBBRgWwpq5ufTvZr |
| Public web demo (GitHub Pages, updates on every push to `main`) | https://uhvmb4r.github.io/hisob-nazorat/ |
| Telegram bot | runs from the same code: `npm run bot` (see §5) |

There are **two ways the app runs**:

1. **Browser version** (claude.ai, GitHub Pages, Netlify): no server; each visitor's data stays in their own browser.
   Good for showing the idea. The Telegram bot **cannot** connect to it.
2. **Server version** (`npm start` on a computer or server): one shared database for the whole firm.
   This is what a real team and the Telegram bot use.

---

## 2. Five-minute tour (demo accounts, no passwords)

| Account | Role | Sees |
|---|---|---|
| Дилноза Каримова | manager | all companies of the firm |
| Азиз Рахимов | accountant | Chinor, Bahor |
| Малика Юсупова | accountant | Yulduz, Oqtosh |
| Сардор Тошев | manager of another firm | only his own firm (isolation check) |

1. Sign in as **Дилноза** → **Очередь** (queue): overdue, this week, waiting for data, not confirmed.
2. **Импорт** → «Пример из 1С» → «Обработать». The assistant ticks checklists, moves Chinor to "ready to file",
   moves Yulduz to "waiting for data" and drafts a letter to the client.
3. **Импорт** → «Пример статусов» → «Обработать». The assistant prepares "filed" / "accepted" from the tax-portal export.
4. Sign in as **Малика** → **Ассистент** → confirm acceptance. It refuses until you tick
   "I checked the status on the portal" — that rule is intentional.
5. Switch **Рус / Oʻzb** in the header.

---

## 3. How the firm works with it every day

**Manager** — adds client companies (**Клиенты**), assigns accountants, creates report tasks per period,
watches the queue and the per-accountant load, publishes deadline rules (**Правила**) after checking them.

**Accountant** — every morning:
1. Export the readiness table from 1C and the report statuses from my.soliq.uz (or the e-document provider) as CSV.
2. Upload both on **Импорт** → «Обработать». Column names can be anything: map them once, the app remembers.
3. Open **Ассистент**:
   - «Применить все» for internal steps;
   - copy the client letters, send them yourself, press «Запрос отправлен»;
   - check each "accepted" on the portal and confirm it.
4. Work the remaining tasks from **Очередь**.

**What the assistant never does:** it never logs into tax portals, never signs with ЭЦП, never files reports,
never writes to clients, never pays. Official statuses are always confirmed by a person.

---

## 4. Run it on your computer

You need **Node.js 22.13 or newer** (https://nodejs.org) and **git**.

```bash
git clone https://github.com/uhvmb4r/hisob-nazorat.git
```

```bash
cd hisob-nazorat
```

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Data is stored in the `data/` folder (SQLite file `data/hisob.db`).

Useful commands:

| Command | What it does |
|---|---|
| `npm run dev` | development server with auto-reload |
| `npm run build` then `npm start` | production server (port 3000) |
| `npm test` | all automated tests (36) |
| `npm run typecheck` | TypeScript check |
| `npm run db:reset` | delete data and create fresh demo data |
| `npm run build:web` | build the browser version into `web/dist` |
| `npm run bot` | start the Telegram bot (needs a token, §5) |

Settings (environment variables):

| Variable | Meaning |
|---|---|
| `HISOB_DATA_DIR` | folder for the database (default `./data`) |
| `SESSION_SECRET` | long random string for signing logins (set it on any shared server) |
| `TELEGRAM_BOT_TOKEN` | bot token from @BotFather |
| `HISOB_PUBLIC_URL` | address of the web app, used in bot messages |

---

## 5. Telegram bot

### What it does
- **Morning digest** after 09:00 Tashkent time (only if there is something to report): overdue, due within 7 days,
  waiting for data, filed but not confirmed, what the assistant prepared.
- `/today`, `/tasks`, `/assistant`, `/digest on|off`, `/lang ru|uz`, `/help`, `/stop`.
- Internal steps with one button: "ready to file", assign the only accountant, "request / reminder sent".
- Client letter drafts to copy or forward.

### What it does not do
- No official statuses (filed / accepted / rejected) — those stay in the web app, where the portal check is required.
- It does not accept files or client documents, does not work in groups, never writes to clients itself.
- Each person sees only what they see in the web app (same permission checks).

### Easiest: on your own Windows computer (double-click)
1. Install **Node.js 22 LTS** from https://nodejs.org (the big green button; keep the default options).
2. Download the project: on https://github.com/uhvmb4r/hisob-nazorat press the green **Code** button →
   **Download ZIP**, then unzip it (for example to `Documents\hisob-nazorat`). If you use Git instead:
   `git clone https://github.com/uhvmb4r/hisob-nazorat.git`.
3. In Telegram open **@BotFather** → `/newbot` → pick a name and a username ending in `bot` → copy the **token**.
4. In the project folder double-click **`start-windows.bat`**. The first run installs packages and builds the app
   (a few minutes), then asks for the token once and saves it in `data\telegram-token.txt`
   (this folder is never uploaded to GitHub; delete the file to enter a new token).
5. Two windows open ("Telegram bot" and "web app") and the browser opens http://localhost:3000.
   Sign in → **Telegram** (under your name) → «Получить код» → send `/start CODE` to your bot → try `/today`.

Keep both windows open: the bot answers only while the computer is on and awake. To start again later,
double-click `start-windows.bat` again. After downloading a newer version, delete the `.next` folder once so the
script rebuilds the app. Other people on the same Wi-Fi can open `http://YOUR-PC-IP:3000` if Windows Firewall allows
Node.js on private networks.

### Set it up manually (any computer or server)
1. In Telegram open **@BotFather** → `/newbot` → choose a name and a username ending in `bot`.
   BotFather gives you a **token** like `123456789:AA...`. Keep it secret: anyone with it controls the bot.
2. On the computer or server where the **server version** runs (same `HISOB_DATA_DIR`), start the bot:

   ```bash
   TELEGRAM_BOT_TOKEN=paste-your-token HISOB_PUBLIC_URL=https://your-app-address npm run bot
   ```

   On Windows PowerShell:

   ```bash
   $env:TELEGRAM_BOT_TOKEN="paste-your-token"; npm run bot
   ```

   You should see `Бот @your_bot запущен`. It uses long polling, so no public address or webhook is needed.
3. Each employee: sign in to the web app → **Telegram** (link under your name, top right) → «Получить код» →
   send `/start CODE` to the bot. The code works once, for 10 minutes.
4. To disconnect: «Отключить» on the Telegram page, or `/stop` in the bot.

### Keep it running on a server
Run the web app and the bot as two services, for example with **pm2**:

```bash
npm install -g pm2
```

```bash
npm run build && pm2 start npm --name hisob-web -- start
```

```bash
TELEGRAM_BOT_TOKEN=paste-your-token pm2 start npm --name hisob-bot -- run bot
```

```bash
pm2 save
```

A small VPS is enough (1 CPU, 1 GB RAM). For Uzbekistan personal-data law (ZRU-547) real client data should be
stored on servers in Uzbekistan — check with a lawyer first. Messages to Telegram leave the country.

---

## 6. Publish the web demo

**GitHub Pages — live at https://uhvmb4r.github.io/hisob-nazorat/.** On every push to `main` the workflow
`.github/workflows/pages.yml` runs the tests, builds and publishes (about 1 minute; progress in the **Actions** tab).
If tests fail, nothing is published and the old version stays online.
The repository is public (GitHub Pages needs that on the free plan). If you make it private again, the site stops
updating unless you move to a paid plan or switch to Netlify.

**Netlify.** `netlify.toml` is ready.
- Automatic: Netlify → Add new site → Import an existing project → GitHub → `hisob-nazorat` → Deploy.
- Manual: `npm run build:web`, then drag the `web/dist` folder to https://app.netlify.com/drop.

**claude.ai demo.** Ask Claude in a session with this repository:
"rebuild the browser version and update the artifact a8643d04-f920-4a77-9e68-0a59866f84d5".

---

## 7. Making changes later

The easiest way: open a Claude Code session with this repository and describe the change. Good requests:
- "Add a real report form X for profile Y, with a rule version and source link; keep tests passing."
- "Add an export of the manager summary to Excel."
- "Make the Telegram digest also include tasks without an official deadline."

Rules the code follows (keep them when changing things):
- All business logic goes through `src/lib/services.ts` and `src/lib/assistant/work.ts`; every function checks
  firm membership and company assignment on the server.
- The assistant may prepare, never set official statuses; acceptance always needs the portal-check tick.
- Dates are computed in Asia/Tashkent; "overdue" is computed, not stored.
- New database changes go into a new migration in `src/lib/migrations.ts` (never edit an old one that was shipped).
- Run `npm test` and `npm run typecheck` before pushing.

Main folders:

| Path | Contents |
|---|---|
| `src/lib/services.ts` | companies, tasks, statuses, rules, audit log |
| `src/lib/assistant/` | assistant: questions, imports, proposals, letter drafts |
| `src/lib/imports.ts` | CSV parsing, periods, dates, column guessing |
| `src/lib/telegram/` | Telegram bot logic, account linking, API client |
| `src/app/` | web pages (Next.js) and server actions |
| `src/lib/i18n/` | Russian and Uzbek texts |
| `web/` | browser version build (claude.ai, Pages, Netlify) |
| `scripts/` | database and bot start scripts |
| `tests/` | automated tests |

---

## 8. Before real clients (must do)

1. Real login (passwords or OneID) instead of the demo account picker.
2. PostgreSQL instead of SQLite, daily backups, encryption at rest.
3. Hosting in Uzbekistan and a legal review for ZRU-547 (personal data), including the Telegram bot.
4. Real deadline rules checked by an accountant against lex.uz, with source links (the current DF-1 / DF-2 are fictional).
5. Confirm the actual export formats of my.soliq.uz and your e-document provider; adjust the column mapping.
6. If you want automatic sync with Didox / Faktura.uz / soliq: sign an API agreement first. Nothing is connected now.
7. Security review; remove the "Demo" banner only after all of the above.

---

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| `node:sqlite` error | update Node.js to 22.13+ |
| Port 3000 busy | `npm start -- -p 3001` |
| Demo data looks wrong | `npm run db:reset` (server) or «Сбросить демо» at the bottom (browser) |
| Bot: `TELEGRAM_BOT_TOKEN не похож на токен` | copy the full token from @BotFather |
| Windows: `npm is not recognized` | Node.js is not installed yet, or close and reopen the window after installing it |
| Windows: the bot window shows `401` / `Unauthorized` | the token is wrong or revoked: delete `data\telegram-token.txt`, run `start-windows.bat`, paste a fresh token |
| Windows: the web window says `EADDRINUSE` | it is already running in another window; close the old windows and start again |
| Windows: a window closes or the script stops with "Something went wrong" | copy the text from the window and send it to Claude |
| Bot says "code invalid" | get a new code; each works once for 10 minutes |
| Bot shows no data | the bot and the web app must use the same `HISOB_DATA_DIR` |
| GitHub Pages workflow: "Ensure GitHub Pages has been enabled" | §6: enable Pages (public repo or paid plan) |
| CSV import "file empty" | save as CSV (not XLSX); UTF-8 or Windows-1251; up to 2 MB |
