/** Все «календарные» даты (сроки, периоды) — строки YYYY-MM-DD в часовом поясе Asia/Tashkent. */
export const TZ = "Asia/Tashkent";

const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parts(d: Date) {
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  return p;
}

/** Текущая дата в Ташкенте (YYYY-MM-DD). */
export function tashkentToday(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.year}-${p.month}-${p.day}`;
}

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Сколько дней от a до b (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

/** Метка времени UTC (ISO) -> «дд.мм.гггг чч:мм» по Ташкенту. */
export function formatDateTime(isoUtc: string): string {
  const p = parts(new Date(isoUtc));
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

// ---- Отчётные периоды ----

export type PeriodType = "month" | "quarter";
export type Period = { code: string; type: PeriodType; start: string; end: string };

function lastDay(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1..12
}
const pad = (n: number) => String(n).padStart(2, "0");

/** Код периода: "M:2026-11" (месяц) или "Q:2026-4" (квартал). */
export function parsePeriodCode(code: unknown): Period | null {
  if (typeof code !== "string") return null;
  let m = /^M:(\d{4})-(\d{2})$/.exec(code);
  if (m) {
    const y = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12) return null;
    return { code, type: "month", start: `${y}-${pad(mo)}-01`, end: `${y}-${pad(mo)}-${pad(lastDay(y, mo))}` };
  }
  m = /^Q:(\d{4})-([1-4])$/.exec(code);
  if (m) {
    const y = +m[1], q = +m[2];
    const sm = (q - 1) * 3 + 1, em = sm + 2;
    return { code, type: "quarter", start: `${y}-${pad(sm)}-01`, end: `${y}-${pad(em)}-${pad(lastDay(y, em))}` };
  }
  return null;
}

export function monthCode(today: string, offsetMonths: number): string {
  const [y, m] = today.split("-").map(Number);
  const idx = y * 12 + (m - 1) + offsetMonths;
  return `M:${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function quarterCode(today: string, offsetQuarters: number): string {
  const [y, m] = today.split("-").map(Number);
  const idx = y * 4 + Math.floor((m - 1) / 3) + offsetQuarters;
  return `Q:${Math.floor(idx / 4)}-${(idx % 4) + 1}`;
}

/** Варианты периода для формы создания задачи. */
export function periodOptions(today: string): string[] {
  const months = Array.from({ length: 13 }, (_, i) => monthCode(today, 1 - i)); // следующий .. -11
  const quarters = Array.from({ length: 5 }, (_, i) => quarterCode(today, 1 - i));
  return [...months, ...quarters];
}

const ROMAN = ["I", "II", "III", "IV"];
export function formatPeriod(code: string, lang: "ru" | "uz"): string {
  const p = parsePeriodCode(code);
  if (!p) return code;
  const [y, m] = p.start.split("-");
  if (p.type === "month") return `${m}.${y}`;
  const q = ROMAN[Math.floor((+m - 1) / 3)];
  return lang === "uz" ? `${y}-yil ${q} chorak` : `${q} кв. ${y}`;
}
