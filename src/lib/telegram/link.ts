/**
 * Привязка Telegram-чата к сотруднику. Код получают в веб-кабинете (после входа),
 * отправляют боту: «/start КОД». Код одноразовый, живёт 10 минут, в базе — только его хеш.
 * Бот потом действует строго с правами этого сотрудника (те же проверки сервисного слоя).
 */
import { createHash, randomBytes } from "node:crypto";
import { one, run, tx, type DB } from "../db";
import { AppError } from "../domain";
import { audit, getMe, type Ctx } from "../services";

const CODE_TTL_MIN = 10;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0/O, 1/I
export const CODE_LENGTH = 8;

const hash = (code: string) => createHash("sha256").update(code).digest("hex");
const nowIso = (now?: Date) => (now ?? new Date()).toISOString();

export function normalizeCode(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  return s.length === CODE_LENGTH && [...s].every((ch) => ALPHABET.includes(ch)) ? s : null;
}

export type TelegramLink = {
  chat_id: string;
  user_id: string;
  workspace_id: string;
  lang: "ru" | "uz";
  digest: number;
  last_digest_on: string | null;
  linked_at: string;
};

/** Новый код для текущего пользователя; прежние неиспользованные коды отменяются. */
export function createLinkCode(c: Ctx): { code: string; expiresAt: string } {
  getMe(c);
  const bytes = randomBytes(CODE_LENGTH);
  const code = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  const expiresAt = new Date((c.now ?? new Date()).getTime() + CODE_TTL_MIN * 60_000).toISOString();
  tx(c.db, () => {
    run(c.db, "DELETE FROM telegram_link_codes WHERE user_id = ? AND workspace_id = ? AND used_at IS NULL", c.userId, c.workspaceId);
    run(
      c.db,
      "INSERT INTO telegram_link_codes (code_hash, user_id, workspace_id, expires_at) VALUES (?,?,?,?)",
      hash(code), c.userId, c.workspaceId, expiresAt,
    );
    audit(c, { action: "telegram.code" });
  });
  return { code, expiresAt };
}

export function getLink(c: Ctx): TelegramLink | null {
  getMe(c);
  return one<TelegramLink>(c.db, "SELECT * FROM telegram_links WHERE user_id = ? AND workspace_id = ?", c.userId, c.workspaceId) ?? null;
}

export function unlink(c: Ctx) {
  getMe(c);
  tx(c.db, () => {
    run(c.db, "DELETE FROM telegram_links WHERE user_id = ? AND workspace_id = ?", c.userId, c.workspaceId);
    audit(c, { action: "telegram.unlinked" });
  });
}

/** Обмен кода на привязку. Возвращает ключ ошибки или контекст сотрудника. */
export function redeemCode(db: DB, chatId: string, raw: string, now?: Date): { ctx: Ctx } | { error: string } {
  const code = normalizeCode(raw);
  if (!code) return { error: "tg.err.code_format" };
  const row = one<{ code_hash: string; user_id: string; workspace_id: string; expires_at: string; used_at: string | null }>(
    db,
    "SELECT * FROM telegram_link_codes WHERE code_hash = ?",
    hash(code),
  );
  if (!row || row.used_at || row.expires_at < nowIso(now)) return { error: "tg.err.code_invalid" };
  const ctx: Ctx = { db, userId: row.user_id, workspaceId: row.workspace_id, now };
  try {
    getMe(ctx); // всё ещё участник фирмы
  } catch (e) {
    if (e instanceof AppError) return { error: "tg.err.code_invalid" };
    throw e;
  }
  tx(db, () => {
    run(db, "UPDATE telegram_link_codes SET used_at = ? WHERE code_hash = ?", nowIso(now), row.code_hash);
    // Один чат — один сотрудник, один сотрудник фирмы — один чат.
    run(db, "DELETE FROM telegram_links WHERE chat_id = ? OR (user_id = ? AND workspace_id = ?)", chatId, row.user_id, row.workspace_id);
    run(
      db,
      "INSERT INTO telegram_links (chat_id, user_id, workspace_id, linked_at) VALUES (?,?,?,?)",
      chatId, row.user_id, row.workspace_id, nowIso(now),
    );
    audit(ctx, { action: "telegram.linked" });
  });
  return { ctx };
}

/** Контекст сотрудника по чату; если человек больше не в фирме — привязка не действует. */
export function ctxForChat(db: DB, chatId: string, now?: Date): { ctx: Ctx; link: TelegramLink } | null {
  const link = one<TelegramLink>(db, "SELECT * FROM telegram_links WHERE chat_id = ?", chatId);
  if (!link) return null;
  const ctx: Ctx = { db, userId: link.user_id, workspaceId: link.workspace_id, now };
  try {
    getMe(ctx);
  } catch (e) {
    if (e instanceof AppError) return null;
    throw e;
  }
  return { ctx, link };
}

export function setChatPrefs(db: DB, chatId: string, p: { lang?: "ru" | "uz"; digest?: boolean; lastDigestOn?: string }) {
  if (p.lang) run(db, "UPDATE telegram_links SET lang = ? WHERE chat_id = ?", p.lang, chatId);
  if (p.digest !== undefined) run(db, "UPDATE telegram_links SET digest = ? WHERE chat_id = ?", p.digest, chatId);
  if (p.lastDigestOn) run(db, "UPDATE telegram_links SET last_digest_on = ? WHERE chat_id = ?", p.lastDigestOn, chatId);
}

export function unlinkChat(db: DB, chatId: string, now?: Date) {
  const found = ctxForChat(db, chatId, now);
  run(db, "DELETE FROM telegram_links WHERE chat_id = ?", chatId);
  if (found) audit(found.ctx, { action: "telegram.unlinked" });
}
