import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { migrate, openDb, type DB } from "./db";
import { isLang, makeT, type Lang } from "./i18n";
import { isSeeded, seed } from "./seed";
import { getMe, type Ctx, type Me } from "./services";

const DATA_DIR = process.env.HISOB_DATA_DIR ?? path.join(process.cwd(), "data");
const g = globalThis as unknown as { __hisobDb?: DB };

/** Одна SQLite-база на процесс. При первом запуске — миграции и демо-данные. */
export function getDb(): DB {
  if (!g.__hisobDb) {
    const db = openDb(path.join(DATA_DIR, "hisob.db"));
    migrate(db);
    if (!isSeeded(db)) seed(db);
    g.__hisobDb = db;
  }
  return g.__hisobDb;
}

function secret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, ".session-secret");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  }
  return fs.readFileSync(file, "utf8").trim();
}

const SESSION = "hn_session";
type Session = { uid: string; ws: string };

function sign(s: Session): string {
  const body = Buffer.from(JSON.stringify(s)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function verify(token: string | undefined): Session | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(mac), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
  } catch {
    return null;
  }
}

export async function setSession(s: Session) {
  (await cookies()).set(SESSION, sign(s), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12 });
}
export async function clearSession() {
  (await cookies()).delete(SESSION);
}

/** Контекст текущего пользователя или null. Членство в фирме перепроверяется по БД. */
export async function currentCtx(): Promise<{ ctx: Ctx; me: Me } | null> {
  const s = verify((await cookies()).get(SESSION)?.value);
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
  return r;
}

export async function getLang(): Promise<Lang> {
  const v = (await cookies()).get("hn_lang")?.value;
  return isLang(v) ? v : "ru";
}

export async function getT() {
  return makeT(await getLang());
}
