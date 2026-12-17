/** Браузерная замена src/lib/server.ts: та же сигнатура, но база — в памяти страницы, сессия — в настройках. */
import { redirect } from "./navigation";
import type { DB } from "@/lib/db";
import { isLang, makeT, type Lang } from "@/lib/i18n";
import { getMe, type Ctx, type Me } from "@/lib/services";
import { prefs, theDb } from "../store";

const SESSION = "hn_session";
type Session = { uid: string; ws: string };

export function getDb(): DB {
  return theDb();
}

export async function setSession(s: Session) {
  prefs.set(SESSION, JSON.stringify(s));
}
export async function clearSession() {
  prefs.delete(SESSION);
}

export async function currentCtx(): Promise<{ ctx: Ctx; me: Me } | null> {
  let s: Session | null = null;
  try {
    s = JSON.parse(prefs.get(SESSION) ?? "null");
  } catch {
    s = null;
  }
  if (!s) return null;
  const ctx: Ctx = { db: getDb(), userId: s.uid, workspaceId: s.ws };
  try {
    return { ctx, me: getMe(ctx) };
  } catch {
    return null;
  }
}

export async function requireCtx() {
  const r = await currentCtx();
  if (!r) redirect("/login");
  return r!;
}

export async function getLang(): Promise<Lang> {
  const v = prefs.get("hn_lang");
  return isLang(v) ? v : "ru";
}

export async function getT() {
  return makeT(await getLang());
}
