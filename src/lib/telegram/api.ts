/**
 * Минимальный клиент Telegram Bot API (только нужные методы, без сторонних библиотек).
 * Адрес API можно переопределить (TELEGRAM_API_BASE) — так бот проверяется на локальной заглушке.
 */
import type { SendOpts, TgApi, TgUpdate } from "./bot";

export class TelegramError extends Error {
  constructor(public method: string, public status: number, public description: string) {
    super(`Telegram ${method}: ${status} ${description}`);
  }
}

export function makeTelegramApi(token: string, base = "https://api.telegram.org") {
  if (!/^\d+:[\w-]{20,}$/.test(token)) throw new Error("TELEGRAM_BOT_TOKEN не похож на токен от @BotFather");
  const call = async <T>(method: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    const res = await fetch(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!res.ok || !data.ok) throw new TelegramError(method, res.status, data.description ?? "error");
    return data.result as T;
  };
  const api: TgApi & {
    getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TgUpdate[]>;
    getMe(): Promise<{ username: string }>;
    setMyCommands(commands: { command: string; description: string }[], languageCode?: string): Promise<unknown>;
  } = {
    sendMessage: (chatId: string, html: string, opts: SendOpts = {}) =>
      call("sendMessage", {
        chat_id: chatId,
        text: html,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(opts.buttons ? { reply_markup: { inline_keyboard: opts.buttons } } : {}),
      }),
    answerCallbackQuery: (id: string, text?: string) => call("answerCallbackQuery", { callback_query_id: id, text, show_alert: false }),
    clearButtons: (chatId: string, messageId: number) =>
      call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }),
    getUpdates: (offset: number, timeoutSec: number, signal?: AbortSignal) =>
      call<TgUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] }, signal),
    getMe: () => call<{ username: string }>("getMe", {}),
    setMyCommands: (commands, languageCode) => call("setMyCommands", { commands, ...(languageCode ? { language_code: languageCode } : {}) }),
  };
  return api;
}
