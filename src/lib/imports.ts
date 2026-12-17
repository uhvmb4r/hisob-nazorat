/**
 * Разбор файлов, которые бухгалтер выгружает из 1С и из кабинетов (my.soliq.uz / провайдер ЭДО).
 * Только чистые функции: никакой сети, никакого доступа к БД.
 *
 * Официальный формат выгрузки статусов не подтверждён, поэтому колонки сопоставляются
 * по заголовкам (с подсказкой) и сопоставление можно поправить вручную.
 */
import { parsePeriodCode } from "./time";

export const IMPORT_KINDS = ["onec_readiness", "report_statuses"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
const MAX_COLS = 40;

/** Поля, которые понимает ассистент. Обязательные — первые в списке `required`. */
export const IMPORT_FIELDS: Record<ImportKind, { fields: string[]; required: string[] }> = {
  onec_readiness: {
    fields: ["tin", "period", "primary_docs", "bank_statement", "reconciled", "report_prepared", "period_closed"],
    required: ["tin", "period"],
  },
  report_statuses: {
    fields: ["tin", "period", "form", "status", "date", "reference", "reason"],
    required: ["tin", "period", "status"],
  },
};

export type Mapping = Record<string, number | null>;

// ---------------------------------------------------------------- кодировка и CSV

/** UTF-8 (с BOM или без), иначе windows-1251 — так часто сохраняет 1С и Excel. */
export function decodeBytes(bytes: Uint8Array): { text: string; encoding: "utf-8" | "windows-1251" } {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ""), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1251").decode(bytes), encoding: "windows-1251" };
  }
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const count = (d: string) => firstLine.split(d).length - 1;
  const best = [";", "\t", ","].map((d) => [d, count(d)] as const).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ";";
}

/** CSV с кавычками ("a;b", "" внутри поля), разделитель определяется по первой строке. */
export function parseCsv(text: string): { headers: string[]; rows: string[][]; truncated: boolean } {
  const delim = detectDelimiter(text);
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let truncated = false;
  const pushRow = () => {
    row.push(field);
    field = "";
    if (row.some((v) => v.trim() !== "")) out.push(row.slice(0, MAX_COLS).map((v) => v.trim()));
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      pushRow();
      if (out.length > MAX_IMPORT_ROWS + 1) {
        truncated = true;
        break;
      }
    } else field += ch;
  }
  if (!truncated && (field !== "" || row.length)) pushRow();
  const [headers = [], ...rows] = out;
  return { headers, rows: rows.slice(0, MAX_IMPORT_ROWS), truncated: truncated || rows.length > MAX_IMPORT_ROWS };
}

// ---------------------------------------------------------------- значения

/** ИНН — только цифры; 9 цифр, иначе null. */
export function normTin(v: string | undefined): string | null {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length === 9 ? d : null;
}

const MONTHS: [RegExp, number][] = [
  [/^(янв|yan|jan)/, 1], [/^(фев|fev|feb)/, 2], [/^(мар|mar)/, 3], [/^(апр|apr)/, 4], [/^(мая|май|may)/, 5],
  [/^(июн|iyun|jun)/, 6], [/^(июл|iyul|jul)/, 7], [/^(авг|avg|aug)/, 8], [/^(сен|sen|sep)/, 9],
  [/^(окт|okt|oct)/, 10], [/^(ноя|noy|nov)/, 11], [/^(дек|dek|dec)/, 12],
];
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };

/**
 * Период из свободной записи → код "M:2026-11" / "Q:2026-4".
 * Понимает: M:2026-11, 2026-11, 11.2026, 11/2026, «ноябрь 2026», «noyabr 2026», Q4 2026,
 * «4 кв. 2026», «IV квартал 2026», «2026 4-chorak», а также дату (01.11.2026 / 2026-11-30 → месяц).
 */
export function parsePeriodLoose(raw: string | undefined): string | null {
  const s = (raw ?? "").trim().toLowerCase().replace(/ё/g, "е").replace(/[ʻ’‘`']/g, "");
  if (!s) return null;
  if (parsePeriodCode(raw!.trim())) return raw!.trim();
  const year = s.match(/(20\d{2})/)?.[1];
  if (!year) return null;
  const rest = s.replace(year, " ").trim();
  // Квартал
  if (/(кв|q\s*[1-4]|[1-4]\s*q|chorak|квартал|quarter)/.test(s)) {
    const n = rest.match(/(?:^|\D)([1-4])(?=\D|$)/)?.[1] ?? rest.match(/(^|[^a-z])(iv|iii|ii|i)(?=[^a-z]|$)/)?.[2];
    const q = n ? Number(n) || ROMAN[n] : NaN;
    if (q >= 1 && q <= 4) return `Q:${year}-${q}`;
    return null;
  }
  // Месяц словом
  const word = rest.match(/[a-zа-я]+/)?.[0];
  if (word) {
    const m = MONTHS.find(([re]) => re.test(word))?.[1];
    if (m) return `M:${year}-${String(m).padStart(2, "0")}`;
  }
  // Даты и числовые формы
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(20\d{2})[-./](\d{1,2})(?:[-./]\d{1,2})?$/))) return monthOf(m[1], m[2]);
  if ((m = s.match(/^(?:\d{1,2}[-./])?(\d{1,2})[-./](20\d{2})$/))) return monthOf(m[2], m[1]);
  return null;
}

function monthOf(y: string, mm: string): string | null {
  const n = Number(mm);
  return n >= 1 && n <= 12 ? `M:${y}-${String(n).padStart(2, "0")}` : null;
}

/** Дата: 2026-12-01, 01.12.2026, 01/12/2026, 1.12.26, допускается время после даты. */
export function parseDateLoose(raw: string | undefined): string | null {
  const s = (raw ?? "").trim().split(/[ T]/)[0];
  let m: RegExpMatchArray | null;
  let y: number, mo: number, d: number;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/))) [d, mo, y] = [+m[1], +m[2], m[3].length === 2 ? 2000 + +m[3] : +m[3]];
  else return null;
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Да/нет из 1С и Excel: да, ha, yes, 1, +, x, ✓, true / нет, yoʻq, no, 0, -, false. Пусто → null. */
export function parseYesNo(raw: string | undefined): boolean | null {
  const s = (raw ?? "").trim().toLowerCase().replace(/[ʻ’‘`']/g, "");
  if (!s) return null;
  if (/^(да|ha|xa|yes|y|1|\+|x|х|v|✓|✔|true|истина|есть|получен[аоы]?|готов[оа]?|bor)$/.test(s)) return true;
  if (/^(нет|yoq|yo'q|no|n|0|-|—|false|ложь|не получен[аоы]?|yuq)$/.test(s)) return false;
  return null;
}

export type ReportState = "submitted" | "accepted" | "rejected";

/** Статус из кабинета → наш смысл. Неизвестное — null (ассистент не угадывает). */
export function classifyStatus(raw: string | undefined): ReportState | null {
  const s = (raw ?? "").trim().toLowerCase().replace(/ё/g, "е").replace(/[ʻ’‘`']/g, "");
  if (!s) return null;
  if (/(отклон|отказ|не принят|rad etil|rad qilin|qaytaril|rejected|declined|ошибк)/.test(s)) return "rejected";
  if (/(принят|qabul qilin|accepted|успешно обработан)/.test(s)) return "accepted";
  if (/(отправ|подан|направлен|на проверке|в обработке|доставлен|yuborildi|topshirildi|tekshiruvda|sent|submitted|delivered|processing)/.test(s)) return "submitted";
  return null;
}

/** Нормализация названия формы для сравнения: «ДФ-1» = «df1» = «DF 1». */
export function normForm(v: string | null | undefined): string {
  const map: Record<string, string> = { д: "d", ф: "f", н: "n", с: "s", о: "o", т: "t", а: "a", б: "b", в: "v", п: "p", р: "r" };
  return (v ?? "")
    .toLowerCase()
    .replace(/[а-я]/g, (ch) => map[ch] ?? ch)
    .replace(/[^a-z0-9]/g, "");
}

// ---------------------------------------------------------------- сопоставление колонок

const HINTS: Record<string, RegExp> = {
  tin: /(инн|stir|tin|inn)/,
  period: /(период|davr|period|месяц|oy\b|month)/,
  form: /(форм|отч[её]т|shakl|hisobot nomi|report|документ|form)/,
  status: /(статус|holat|status|состояни)/,
  date: /(дата|sana|date|время)/,
  reference: /(квитанц|номер|рег\.?|реквизит|id|raqam|reference|ack)/,
  reason: /(причин|коммент|sabab|izoh|reason|comment|ошибк)/,
  primary_docs: /(первичн|birlamchi|primary)/,
  bank_statement: /(выписк|ko.?chirma|bank)/,
  reconciled: /(сверк|сверен|solishtir|reconcil)/,
  report_prepared: /(отч[её]т (готов|подготов)|hisobot tayyor|report.?prepared|отч[её]т сформ)/,
  period_closed: /(закрыт|yopil|closed)/,
};

/** Подсказка сопоставления по заголовкам. Каждая колонка используется не больше одного раза. */
export function guessMapping(kind: ImportKind, headers: string[]): Mapping {
  const used = new Set<number>();
  const mapping: Mapping = {};
  const norm = headers.map((h) => h.toLowerCase().replace(/ё/g, "е").replace(/[ʻ’‘`']/g, ""));
  // Узкие поля — первыми, чтобы «Номер квитанции» не ушёл в «форму», а «Дата» — в «период».
  const order = [...IMPORT_FIELDS[kind].fields].sort((a, b) => priority(a) - priority(b));
  for (const f of order) {
    const idx = norm.findIndex((h, i) => !used.has(i) && (h === f || HINTS[f]?.test(h)));
    mapping[f] = idx >= 0 ? idx : null;
    if (idx >= 0) used.add(idx);
  }
  return mapping;
}

function priority(f: string): number {
  return ["tin", "report_prepared", "bank_statement", "primary_docs", "reconciled", "period_closed", "status", "reference", "reason", "date", "period", "form"].indexOf(f);
}

export function validMapping(kind: ImportKind, headers: string[], mapping: Mapping): boolean {
  return IMPORT_FIELDS[kind].required.every((f) => {
    const i = mapping[f];
    return typeof i === "number" && i >= 0 && i < headers.length;
  });
}

export function cell(row: string[], mapping: Mapping, field: string): string | undefined {
  const i = mapping[field];
  return typeof i === "number" ? row[i] : undefined;
}

// ---------------------------------------------------------------- примеры файлов

export function toCsv(rows: string[][]): string {
  const q = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((r) => r.map(q).join(";")).join("\r\n") + "\r\n";
}
