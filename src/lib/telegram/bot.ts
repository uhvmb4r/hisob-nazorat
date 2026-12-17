/**
 * Telegram-агент Hisob Nazorat для сотрудников фирмы.
 *
 *  Делает: утренняя сводка (просрочено, неделя, ждём данные, без подтверждения, что приготовил
 *  ассистент); списки задач; внутренние шаги одной кнопкой («Готово к подаче», назначение,
 *  отметка о запросе/напоминании клиенту); черновики писем клиентам — для пересылки.
 *
 *  Не делает: официальные статусы («Подано», «Принят», «Отклонено») — только в веб-кабинете,
 *  где бухгалтер сверяет статус на портале; не принимает файлы и документы клиентов;
 *  не работает в группах; ничего не отправляет клиентам сам.
 *
 * Логика отделена от сети: `handleUpdate` и `sendDueDigests` получают объект TgApi,
 * поэтому их можно проверить без Telegram.
 */
import { all, type DB } from "../db";
import { AppError } from "../domain";
import { makeT, type Translator } from "../i18n";
import { clientDraft } from "../assistant/drafts";
import { applyProposal, applySuggestion, assistantCounts, listProposals, listSuggestions } from "../assistant/work";
import { getMe, listTasks, summarize, todayOf, type Ctx, type TaskView } from "../services";
import { addDays, formatDate, formatPeriod, tashkentToday } from "../time";
import { ctxForChat, normalizeCode, redeemCode, setChatPrefs, unlinkChat, type TelegramLink } from "./link";

export type InlineButton = { text: string; callback_data: string };
export type SendOpts = { buttons?: InlineButton[][] };
export interface TgApi {
  sendMessage(chatId: string, html: string, opts?: SendOpts): Promise<unknown>;
  answerCallbackQuery(id: string, text?: string): Promise<unknown>;
  clearButtons(chatId: string, messageId: number): Promise<unknown>;
}

export type TgUpdate = {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type: string }; text?: string; from?: { language_code?: string } };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number; type: string } } };
};

export type BotOptions = { now?: Date; webUrl?: string };

const MAX_LIST = 8;
const MAX_CARDS = 10;
/** Только внутренние шаги. Официальные статусы через бота не меняются. */
const BUTTON_SUGGESTIONS = ["set_ready", "assign", "remind"] as const;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function tFor(link: Pick<TelegramLink, "lang"> | null, fallback?: string): Translator {
  if (link) return makeT(link.lang);
  return makeT(fallback?.startsWith("uz") ? "uz" : "ru");
}

function taskLine(t: Translator, task: TaskView, _today?: string): string {
  const due = task.official_due ?? task.internal_due;
  const late = task.overdue ? ` — ${t("flag.overdue", { n: -task.days_left })}` : ` — ${t("tg.due", { date: formatDate(due) })}`;
  const who = task.assignee_name ? ` · ${esc(task.assignee_name)}` : "";
  return `• <b>${esc(task.company_label)}</b> · ${esc(task.form_label)} · ${esc(formatPeriod(task.period_code, t.lang))}${task.open ? late : ""}${who}`;
}

function section(t: Translator, title: string, tasks: TaskView[], today: string, extra?: (x: TaskView) => string): string[] {
  if (!tasks.length) return [];
  const lines = [`\n${title}: <b>${tasks.length}</b>`];
  for (const x of tasks.slice(0, MAX_LIST)) lines.push(taskLine(t, x, today) + (extra ? extra(x) : ""));
  if (tasks.length > MAX_LIST) lines.push(t("tg.more", { n: tasks.length - MAX_LIST }));
  return lines;
}

/** Сводка для сотрудника (только его компании — как в веб-кабинете). Пусто, если сообщать нечего. */
export function digest(c: Ctx, t: Translator, opts: BotOptions = {}, force = false): string | null {
  const me = getMe(c);
  const today = todayOf(c);
  const all = listTasks(c, { view: "all" });
  const sum = summarize(all, today);
  const work = assistantCounts(c);
  const weekEnd = addDays(today, 7);
  const week = all.filter((x) => x.open && !x.overdue && x.effective_due <= weekEnd);
  const nothing = !sum.overdue && !week.length && !sum.waiting && !sum.unconfirmed && !work.official && !work.safe && !work.requests;
  if (nothing && !force) return null;
  const lines = [t("tg.digest.title", { date: formatDate(today), name: esc(me.name) })];
  lines.push(...section(t, `🔴 ${t("view.overdue")}`, all.filter((x) => x.overdue), today));
  lines.push(...section(t, `🟠 ${t("tg.week")}`, week, today));
  lines.push(...section(t, `⏳ ${t("view.waiting")}`, all.filter((x) => x.status === "waiting_data"), today, (x) => (x.waiting_note ? `\n   <i>${esc(x.waiting_note.slice(0, 120))}</i>` : "")));
  lines.push(...section(t, `📨 ${t("view.unconfirmed")}`, all.filter((x) => x.status === "submitted"), today));
  if (work.official + work.safe + work.requests + work.review > 0) {
    lines.push(`\n🤖 ${t("tg.assistant.summary", { official: work.official, safe: work.safe, requests: work.requests })}`);
    lines.push(t("tg.assistant.cta"));
  }
  if (nothing) lines.push(`\n${t("tg.digest.empty")}`);
  if (opts.webUrl) lines.push(`\n${t("tg.web", { url: esc(opts.webUrl) })}`);
  lines.push(`\n<i>${t("tg.demo")}</i>`);
  return lines.join("\n");
}

function tasksText(c: Ctx, t: Translator): string {
  const today = todayOf(c);
  const open = listTasks(c, { view: "open" }).filter((x) => x.open);
  if (!open.length) return t("tg.tasks.empty");
  const lines = [t("tg.tasks.title", { n: open.length })];
  for (const x of open.slice(0, 20)) lines.push(`${taskLine(t, x, today)} · ${esc(t(`status.${x.status}`))}`);
  if (open.length > 20) lines.push(t("tg.more", { n: open.length - 20 }));
  return lines.join("\n");
}

/** Карточки ассистента: внутренние шаги с кнопками, черновики писем, официальные — ссылкой в кабинет. */
async function sendAssistant(api: TgApi, chatId: string, c: Ctx, t: Translator, opts: BotOptions) {
  const proposals = listProposals(c);
  const suggestions = listSuggestions(c).filter((s) => (BUTTON_SUGGESTIONS as readonly string[]).includes(s.kind));
  const official = proposals.filter((p) => p.kind !== "request_data");
  const requests = proposals.filter((p) => p.kind === "request_data");
  if (!proposals.length && !suggestions.length) {
    await api.sendMessage(chatId, t("tg.assistant.empty"));
    return;
  }
  let sent = 0;
  for (const s of suggestions) {
    if (sent++ >= MAX_CARDS) break;
    const head = `${taskLine(t, s.task, todayOf(c))}\n<b>${esc(t(`sug.${s.kind}`, { name: s.assignTo?.name ?? "", n: s.days ?? 0 }))}</b>`;
    const body = s.kind === "remind" ? `\n\n${t("tg.draft.forward")}\n<pre>${esc(clientDraft(t, s.task, [], true))}</pre>` : "";
    await api.sendMessage(chatId, head + body, { buttons: [[{ text: `✅ ${t(`sug.${s.kind}.apply`)}`, callback_data: `s:${s.kind}:${s.task.id}` }]] });
  }
  for (const p of requests) {
    if (sent++ >= MAX_CARDS) break;
    const missing = (p.payload.missing as string[] | undefined) ?? [];
    await api.sendMessage(
      chatId,
      `${taskLine(t, p.task, todayOf(c))}\n<b>${esc(t("prop.request_data"))}</b>\n\n${t("tg.draft.forward")}\n<pre>${esc(clientDraft(t, p.task, missing))}</pre>`,
      { buttons: [[{ text: `✅ ${t("prop.request_data.apply")}`, callback_data: `p:${p.id}` }]] },
    );
  }
  if (official.length) {
    const lines = [t("tg.official.title", { n: official.length })];
    for (const p of official.slice(0, MAX_LIST)) lines.push(`${taskLine(t, p.task, todayOf(c))} — ${esc(t(`prop.${p.kind}`))}`);
    lines.push(t("tg.official.hint"));
    if (opts.webUrl) lines.push(t("tg.web", { url: esc(opts.webUrl) }));
    await api.sendMessage(chatId, lines.join("\n"));
  }
}

/** Обработка одного обновления от Telegram. Никогда не бросает AppError наружу. */
export async function handleUpdate(db: DB, api: TgApi, u: TgUpdate, opts: BotOptions = {}): Promise<void> {
  if (u.callback_query) return handleCallback(db, api, u.callback_query, opts);
  const m = u.message;
  if (!m || typeof m.text !== "string") return;
  const chatId = String(m.chat.id);
  if (m.chat.type !== "private") {
    await api.sendMessage(chatId, makeT("ru")("tg.private_only"));
    return;
  }
  const text = m.text.trim();
  const [cmdRaw, ...args] = text.split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, "");
  const found = ctxForChat(db, chatId, opts.now);
  const t = tFor(found?.link ?? null, m.from?.language_code);

  // Привязка: «/start КОД» или просто код сообщением.
  const codeArg = cmd === "/start" ? args[0] : normalizeCode(text) ? text : undefined;
  if (codeArg) {
    const r = redeemCode(db, chatId, codeArg, opts.now);
    if ("error" in r) {
      await api.sendMessage(chatId, t(r.error));
      return;
    }
    const me = getMe(r.ctx);
    await api.sendMessage(chatId, `${t("tg.linked", { name: esc(me.name), firm: esc(me.workspaceName) })}\n\n${t("tg.help")}`);
    return;
  }
  if (!found) {
    await api.sendMessage(chatId, t("tg.welcome"));
    return;
  }
  const { ctx } = found;
  switch (cmd) {
    case "/start":
    case "/help":
      await api.sendMessage(chatId, t("tg.help"));
      return;
    case "/today":
      await api.sendMessage(chatId, digest(ctx, t, opts, true)!);
      return;
    case "/tasks":
      await api.sendMessage(chatId, tasksText(ctx, t));
      return;
    case "/assistant":
      await sendAssistant(api, chatId, ctx, t, opts);
      return;
    case "/lang": {
      const lang = args[0] === "uz" || args[0] === "ru" ? args[0] : found.link.lang === "ru" ? "uz" : "ru";
      setChatPrefs(db, chatId, { lang });
      await api.sendMessage(chatId, makeT(lang)("tg.lang.set"));
      return;
    }
    case "/digest": {
      const on = args[0] === "off" ? false : args[0] === "on" ? true : !found.link.digest;
      setChatPrefs(db, chatId, { digest: on });
      await api.sendMessage(chatId, t(on ? "tg.digest.on" : "tg.digest.off"));
      return;
    }
    case "/stop":
      unlinkChat(db, chatId, opts.now);
      await api.sendMessage(chatId, t("tg.unlinked"));
      return;
    default:
      await api.sendMessage(chatId, t("tg.unknown"));
  }
}

async function handleCallback(db: DB, api: TgApi, q: NonNullable<TgUpdate["callback_query"]>, opts: BotOptions) {
  const msg = q.message;
  if (!msg || msg.chat.type !== "private" || !q.data) return void (await api.answerCallbackQuery(q.id));
  const chatId = String(msg.chat.id);
  const found = ctxForChat(db, chatId, opts.now);
  const t = tFor(found?.link ?? null);
  if (!found) return void (await api.answerCallbackQuery(q.id, t("tg.not_linked")));
  try {
    const [kind, a, b] = q.data.split(":");
    if (kind === "s" && (BUTTON_SUGGESTIONS as readonly string[]).includes(a) && b) {
      applySuggestion(found.ctx, a, b);
    } else if (kind === "p" && a) {
      // Через бота — только отметка об отправленном запросе клиенту; официальные — в кабинете.
      const p = listProposals(found.ctx).find((x) => x.id === a);
      if (!p) throw new AppError("conflict", "err.suggestion_stale");
      if (p.kind !== "request_data") throw new AppError("forbidden", "tg.err.web_only");
      applyProposal(found.ctx, p.id);
    } else {
      throw new AppError("validation", "err.unknown");
    }
    await api.answerCallbackQuery(q.id, t("tg.done"));
    await api.clearButtons(chatId, msg.message_id);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    await api.answerCallbackQuery(q.id, t(e.key));
  }
}

/** Утренние сводки: после DIGEST_HOUR по Ташкенту, раз в день, только если есть что сообщить. */
export const DIGEST_HOUR = 9;

export async function sendDueDigests(db: DB, api: TgApi, opts: BotOptions = {}): Promise<number> {
  const now = opts.now ?? new Date();
  const today = tashkentToday(now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", hour: "2-digit", hour12: false }).format(now));
  if (hour < DIGEST_HOUR) return 0;
  const chats = all<{ chat_id: string }>(db, "SELECT chat_id FROM telegram_links WHERE digest = 1 AND (last_digest_on IS NULL OR last_digest_on < ?)", today);
  let sent = 0;
  for (const { chat_id } of chats) {
    const found = ctxForChat(db, chat_id, now);
    if (!found) continue;
    const text = digest(found.ctx, makeT(found.link.lang), opts);
    setChatPrefs(db, chat_id, { lastDigestOn: today });
    if (!text) continue;
    try {
      await api.sendMessage(chat_id, text);
      sent++;
    } catch (e) {
      console.error(`digest to ${chat_id} failed:`, e);
    }
  }
  return sent;
}
