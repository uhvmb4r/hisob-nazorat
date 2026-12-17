/**
 * Где живут данные браузерной версии:
 *  - база SQLite (sql.js) в памяти страницы;
 *  - её копия сохраняется в личный документ пользователя в хранилище страницы Claude (если доступно)
 *    и в localStorage этого браузера (запасной вариант);
 *  - настройки (вошедший тестовый аккаунт, язык) — localStorage.
 */
import { migrate, type DB } from "@/lib/db";
import { seed } from "@/lib/seed";
import { DatabaseSync } from "./shims/sqlite";

let db: DatabaseSync | null = null;
export const theDb = () => db as unknown as DB;

// ---- настройки
const PREFS = "hisob-nazorat:prefs";
const prefMap = new Map<string, string>();
try {
  for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(PREFS) ?? "{}") as Record<string, string>)) prefMap.set(k, v);
} catch {}
const savePrefs = () => {
  try {
    localStorage.setItem(PREFS, JSON.stringify(Object.fromEntries(prefMap)));
  } catch {}
};
export const prefs = {
  get: (k: string) => prefMap.get(k),
  set: (k: string, v: string) => (prefMap.set(k, v), savePrefs()),
  delete: (k: string) => (prefMap.delete(k), savePrefs()),
};

// ---- сериализация базы (gzip + base64)
async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
async function encode(bytes: Uint8Array): Promise<string> {
  const z = await pipe(bytes, new CompressionStream("gzip"));
  let s = "";
  for (let i = 0; i < z.length; i += 0x8000) s += String.fromCharCode(...z.subarray(i, i + 0x8000));
  return btoa(s);
}
async function decode(b64: string): Promise<Uint8Array> {
  const bin = atob(b64);
  const z = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
  return pipe(z, new DecompressionStream("gzip"));
}

/** data — gzip+base64 (копия в аккаунте); raw — base64 без сжатия (копия в браузере, пишется синхронно). */
type Saved = { v: 1; savedAt: string; data?: string; raw?: string };

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function bytesOf(saved: Saved): Promise<Uint8Array> {
  if (saved.raw) return fromB64(saved.raw);
  if (saved.data) return decode(saved.data);
  throw new Error("empty save");
}
const LOCAL = "hisob-nazorat:db";

export type StorageMode = "account" | "browser" | "memory";
let mode: StorageMode = "memory";
let localSavedAt = "";
let remoteDoc: { set(v: Saved): Promise<unknown>; get(): Promise<{ exists: boolean; data(): unknown }> } | null = null;
const modeListeners = new Set<() => void>();
export const storageMode = () => mode;
export const onStorageMode = (fn: () => void) => (modeListeners.add(fn), () => modeListeners.delete(fn));
const setMode = (m: StorageMode) => {
  mode = m;
  modeListeners.forEach((f) => f());
};

function fresh(): DatabaseSync {
  const d = new DatabaseSync();
  d.exec("PRAGMA foreign_keys = ON;");
  migrate(d as unknown as DB);
  seed(d as unknown as DB);
  return d;
}

function open(bytes: Uint8Array): DatabaseSync {
  const d = new DatabaseSync(bytes);
  d.exec("PRAGMA foreign_keys = ON;");
  migrate(d as unknown as DB); // новые миграции применятся и к сохранённой базе
  return d;
}

/** Быстрый старт: копия из этого браузера или новые демо-данные. */
export async function loadInitial() {
  try {
    const raw = localStorage.getItem(LOCAL);
    if (raw) {
      const saved = JSON.parse(raw) as Saved;
      db = open(await bytesOf(saved));
      localSavedAt = saved.savedAt;
      setMode("browser");
      return;
    }
  } catch (e) {
    console.error("Не удалось открыть сохранённую копию демо, создаю новую", e);
  }
  db = fresh();
  try {
    localStorage.setItem("hisob-nazorat:probe", "1");
    setMode("browser");
  } catch {
    setMode("memory");
  }
}

/** Подключение хранилища в аккаунте Claude. Возвращает true, если загружена более новая копия. */
export async function connectAccountStorage(): Promise<boolean> {
  type Claude = { use(name: string): Promise<unknown> };
  const claude = (globalThis as unknown as { claude?: Claude }).claude;
  if (!claude?.use) return false;
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 15000));
  const [cdb, user] = (await Promise.race([Promise.all([claude.use("db"), claude.use("user")]), timeout.then(() => [null, null])])) as [
    { doc(path: string): typeof remoteDoc } | null,
    { id(): Promise<string> } | null,
  ];
  if (!cdb || !user) return false;
  try {
    const id = await user.id();
    const doc = cdb.doc(`data/users/${id}/hisob`);
    if (!doc) return false;
    const snap = await doc.get();
    remoteDoc = doc;
    setMode("account");
    if (snap.exists) {
      const saved = snap.data() as Saved;
      if (saved?.data && saved.savedAt > localSavedAt) {
        db = open(await decode(saved.data));
        localSavedAt = saved.savedAt;
        return true;
      }
    }
  } catch {
    remoteDoc = null;
  }
  return false;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<unknown> = Promise.resolve();
/**
 * После каждого действия: копия в браузере пишется сразу (синхронно — переживёт перезагрузку
 * и закрытие вкладки сразу после клика), копия в аккаунте — с небольшой задержкой, одна запись за раз.
 */
export function scheduleSave() {
  if (!db) return;
  const savedAt = new Date().toISOString();
  const bytes = db.export();
  localSavedAt = savedAt;
  try {
    localStorage.setItem(LOCAL, JSON.stringify({ v: 1, savedAt, raw: toB64(bytes) } satisfies Saved));
  } catch (e) {
    console.error("Не удалось сохранить демо в браузере", e);
  }
  if (!remoteDoc) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    chain = chain.then(() => saveRemote(savedAt, bytes)).catch((e) => console.error("Не удалось сохранить демо в аккаунте", e));
  }, 400);
}

async function saveRemote(savedAt: string, bytes: Uint8Array) {
  if (remoteDoc) await remoteDoc.set({ v: 1, savedAt, data: await encode(bytes) });
}

/** «Сбросить демо»: новые вымышленные данные с датами от сегодняшнего дня. */
export function resetDemo() {
  db?.close();
  db = fresh();
  scheduleSave();
}
