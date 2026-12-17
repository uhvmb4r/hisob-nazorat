/**
 * Запуск Telegram-агента (long polling — вебхук и публичный адрес не нужны).
 *
 *   TELEGRAM_BOT_TOKEN=123:ABC npm run bot
 *
 * Переменные: TELEGRAM_BOT_TOKEN (обязательно, от @BotFather), HISOB_DATA_DIR (та же папка данных,
 * что у веб-кабинета), HISOB_PUBLIC_URL (адрес кабинета для ссылок в сообщениях, необязательно),
 * TELEGRAM_API_BASE (для проверки на заглушке).
 * Бот работает с той же базой, что и серверная версия кабинета (npm run dev / npm start).
 */
import { migrate, openDb } from "../src/lib/db";
import { isSeeded, seed } from "../src/lib/seed";
import { makeT } from "../src/lib/i18n";
import { handleUpdate, sendDueDigests } from "../src/lib/telegram/bot";
import { makeTelegramApi } from "../src/lib/telegram/api";
import { DB_FILE } from "./db-path";

const token = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
if (!token) {
  console.error("Нужен TELEGRAM_BOT_TOKEN (создайте бота у @BotFather). См. docs/INSTRUCTIONS.md");
  process.exit(1);
}
const api = makeTelegramApi(token, process.env.TELEGRAM_API_BASE || undefined);
const webUrl = process.env.HISOB_PUBLIC_URL || undefined;
const db = openDb(DB_FILE);
migrate(db);
if (!isSeeded(db)) seed(db);

let stopping = false;
const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    stopping = true;
    controller.abort();
  });
}

async function registerCommands() {
  for (const lang of ["ru", "uz"] as const) {
    const t = makeT(lang);
    const commands = ["today", "tasks", "assistant", "digest", "lang", "help", "stop"].map((c) => ({ command: c, description: t(`tg.cmd.${c}`) }));
    await api.setMyCommands(commands, lang === "ru" ? undefined : "uz").catch((e) => console.error("setMyCommands:", e.message));
  }
}

async function main() {
  const me = await api.getMe();
  console.log(`Бот @${me.username} запущен. База: ${DB_FILE}. Остановить: Ctrl+C`);
  await registerCommands();
  let offset = 0;
  let lastDigestCheck = 0;
  while (!stopping) {
    if (Date.now() - lastDigestCheck > 60_000) {
      lastDigestCheck = Date.now();
      const n = await sendDueDigests(db, api, { webUrl }).catch((e) => (console.error("digest:", e), 0));
      if (n) console.log(`Утренние сводки отправлены: ${n}`);
    }
    let updates;
    try {
      updates = await api.getUpdates(offset, 25, controller.signal);
    } catch (e) {
      if (stopping) break;
      console.error("getUpdates:", (e as Error).message);
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    for (const u of updates) {
      offset = u.update_id + 1;
      try {
        await handleUpdate(db, api, u, { webUrl });
      } catch (e) {
        console.error(`update ${u.update_id}:`, e);
      }
    }
  }
  db.close();
  console.log("Бот остановлен.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
