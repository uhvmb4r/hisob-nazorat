/**
 * Подготовительная работа ассистента: всё, что бухгалтер делал руками ДО официального действия.
 *
 *  - Файл готовности из 1С → ассистент сам отмечает пункты чек-листа, переводит задачу в
 *    «Ждём данные» (с текстом запроса клиенту) или «Готово к подаче» — это внутренние статусы.
 *  - Файл статусов из кабинета → ассистент находит задачу и заполняет предложение
 *    «Подано» / «Приём подтверждён» / «Отклонено». Официальный статус ставит только человек:
 *    одним нажатием, а для «принят» — ещё и с отметкой, что статус сверен на портале.
 *  - Без файлов: готовые к подаче задачи, напоминания клиентам, назначения, перепроверки.
 *
 * Ассистент ничего не отправляет наружу: черновики писем бухгалтер копирует сам.
 * Права те же, что у пользователя, от имени которого идёт обработка.
 */
import { randomUUID } from "node:crypto";
import { all, one, run, tx, type Row } from "../db";
import { AppError, DEADLINE_MET, type AutoKey, type TaskStatus } from "../domain";
import {
  IMPORT_FIELDS,
  IMPORT_KINDS,
  MAX_IMPORT_BYTES,
  cell,
  classifyStatus,
  decodeBytes,
  guessMapping,
  normForm,
  normTin,
  parseCsv,
  parseDateLoose,
  parsePeriodLoose,
  parseYesNo,
  toCsv,
  validMapping,
  type ImportKind,
  type Mapping,
} from "../imports";
import {
  accessibleCompany,
  audit,
  changeStatus,
  getMe,
  requireManager,
  requireTask,
  todayOf,
  toggleChecklistItem,
  validateAssignee,
  listTasks,
  type ActionMeta,
  type Ctx,
  type TaskRow,
  type TaskView,
} from "../services";
import { addDays, diffDays, monthCode, parsePeriodCode } from "../time";

function fail(code: AppError["code"], key: string): never {
  throw new AppError(code, key);
}
const nowIso = (c: Ctx) => (c.now ?? new Date()).toISOString();

// ---------------------------------------------------------------- партии импорта

export type ImportResult = {
  rows: number;
  matched: number;
  ticked: number;
  movedReady: number;
  movedWaiting: number;
  proposals: number;
  alreadyDone: number;
  unknownCompany: number;
  badPeriod: number;
  noTask: number;
  ambiguous: number;
  unknownStatus: number;
  /** Номера строк файла (с 2 — после заголовка) с пояснением, почему пропущены. */
  skipped: { line: number; why: string }[];
};

export type ImportBatch = {
  id: string;
  kind: ImportKind;
  file_name: string;
  headers: string[];
  rows: string[][];
  mapping: Mapping;
  status: "uploaded" | "processed";
  result: ImportResult | null;
  uploaded_by: string;
  uploaded_by_name: string | null;
  uploaded_at: string;
  processed_at: string | null;
  encoding?: string;
};

type BatchRow = Omit<ImportBatch, "headers" | "rows" | "mapping" | "result"> & {
  headers: string;
  rows: string;
  mapping: string | null;
  result: string | null;
};

function parseBatch(b: BatchRow): ImportBatch {
  return {
    ...b,
    headers: JSON.parse(b.headers),
    rows: JSON.parse(b.rows),
    mapping: b.mapping ? JSON.parse(b.mapping) : {},
    result: b.result ? JSON.parse(b.result) : null,
  };
}

function isKind(v: unknown): v is ImportKind {
  return (IMPORT_KINDS as readonly string[]).includes(v as string);
}

/** Загрузка файла: только разбор и подсказка сопоставления, без изменений в задачах. */
export function createImport(c: Ctx, input: { kind: string; fileName: string; bytes: Uint8Array }): string {
  getMe(c);
  if (!isKind(input.kind)) fail("validation", "err.import_kind");
  if (!input.bytes.length) fail("validation", "err.import_empty");
  if (input.bytes.length > MAX_IMPORT_BYTES) fail("validation", "err.import_too_big");
  const { text } = decodeBytes(input.bytes);
  const { headers, rows } = parseCsv(text);
  if (!headers.length || !rows.length) fail("validation", "err.import_empty");
  const kind = input.kind;
  const saved = one<{ mapping: string }>(c.db, "SELECT mapping FROM import_mappings WHERE workspace_id = ? AND kind = ?", c.workspaceId, kind);
  const savedMap = saved ? (JSON.parse(saved.mapping) as { headers: string[]; mapping: Mapping }) : null;
  // Сохранённое сопоставление применяем, только если заголовки те же.
  const mapping =
    savedMap && savedMap.headers.join("\u0001") === headers.join("\u0001") ? savedMap.mapping : guessMapping(kind, headers);
  const id = randomUUID();
  const fileName = (input.fileName || "file.csv").replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(0, 120);
  run(
    c.db,
    `INSERT INTO import_batches (id, workspace_id, kind, file_name, headers, rows, mapping, status, uploaded_by, uploaded_at)
     VALUES (?,?,?,?,?,?,?, 'uploaded', ?, ?)`,
    id, c.workspaceId, kind, fileName, JSON.stringify(headers), JSON.stringify(rows), JSON.stringify(mapping), c.userId, nowIso(c),
  );
  audit(c, { action: "import.uploaded", details: { kind, file: fileName, rows: rows.length } });
  return id;
}

/** Партия видна загрузившему и руководителю своей фирмы. */
export function getImport(c: Ctx, id: string): ImportBatch {
  const me = getMe(c);
  const b = one<BatchRow>(
    c.db,
    `SELECT b.*, u.name AS uploaded_by_name FROM import_batches b LEFT JOIN users u ON u.id = b.uploaded_by
      WHERE b.id = ? AND b.workspace_id = ?`,
    id,
    c.workspaceId,
  );
  if (!b || (me.role !== "manager" && b.uploaded_by !== c.userId)) fail("not_found", "err.not_found");
  return parseBatch(b!);
}

export function listImports(c: Ctx, limit = 20): ImportBatch[] {
  const me = getMe(c);
  return all<BatchRow>(
    c.db,
    `SELECT b.*, u.name AS uploaded_by_name FROM import_batches b LEFT JOIN users u ON u.id = b.uploaded_by
      WHERE b.workspace_id = ? AND (? = 'manager' OR b.uploaded_by = ?)
      ORDER BY b.uploaded_at DESC, b.rowid DESC LIMIT ?`,
    c.workspaceId,
    me.role,
    c.userId,
    limit,
  ).map(parseBatch);
}

/** Обработка партии с указанным сопоставлением колонок. Повторная обработка безопасна. */
export function processImport(c: Ctx, id: string, mappingInput?: Mapping): ImportResult {
  const b = getImport(c, id);
  const mapping = sanitizeMapping(b.kind, b.headers, mappingInput ?? b.mapping);
  if (!validMapping(b.kind, b.headers, mapping)) fail("validation", "err.import_mapping");
  const source = b.file_name;
  const result = tx(c.db, () => {
    const r = b.kind === "onec_readiness" ? processReadiness(c, b, mapping, source) : processStatuses(c, b, mapping, source);
    run(
      c.db,
      "UPDATE import_batches SET mapping = ?, status = 'processed', result = ?, processed_at = ? WHERE id = ?",
      JSON.stringify(mapping), JSON.stringify(r), nowIso(c), b.id,
    );
    run(
      c.db,
      `INSERT INTO import_mappings (workspace_id, kind, mapping) VALUES (?,?,?)
       ON CONFLICT (workspace_id, kind) DO UPDATE SET mapping = excluded.mapping`,
      c.workspaceId, b.kind, JSON.stringify({ headers: b.headers, mapping }),
    );
    audit(c, {
      action: "import.processed",
      details: { kind: b.kind, file: source, rows: r.rows, matched: r.matched, ticked: r.ticked, proposals: r.proposals },
    });
    return r;
  });
  return result;
}

function sanitizeMapping(kind: ImportKind, headers: string[], m: Mapping): Mapping {
  const out: Mapping = {};
  for (const f of IMPORT_FIELDS[kind].fields) {
    const v = m[f];
    out[f] = typeof v === "number" && Number.isInteger(v) && v >= 0 && v < headers.length ? v : null;
  }
  return out;
}

function emptyResult(rows: number): ImportResult {
  return {
    rows, matched: 0, ticked: 0, movedReady: 0, movedWaiting: 0, proposals: 0, alreadyDone: 0,
    unknownCompany: 0, badPeriod: 0, noTask: 0, ambiguous: 0, unknownStatus: 0, skipped: [],
  };
}

/** Компании по ИНН, доступные текущему пользователю. Чужие и неназначенные — как неизвестные. */
function companyByTin(c: Ctx) {
  const me = getMe(c);
  const rows = all<{ id: string; tin: string }>(
    c.db,
    `SELECT co.id, co.tin FROM companies co
      WHERE co.workspace_id = ? AND co.tin IS NOT NULL
        AND (? = 'manager' OR EXISTS (SELECT 1 FROM company_assignments a WHERE a.company_id = co.id AND a.user_id = ?))`,
    c.workspaceId,
    me.role,
    c.userId,
  );
  return new Map(rows.map((r) => [r.tin, r.id]));
}

function tasksFor(c: Ctx, companyId: string, periodCode: string) {
  return all<TaskRow & { form_code: string | null }>(
    c.db,
    `SELECT t.*, rv.form_code FROM report_tasks t LEFT JOIN rule_versions rv ON rv.id = t.rule_version_id
      WHERE t.workspace_id = ? AND t.company_id = ? AND t.period_code = ? ORDER BY t.created_at`,
    c.workspaceId,
    companyId,
    periodCode,
  );
}

const BANK_KEYS: AutoKey[] = ["primary_docs", "bank_statement", "reconciled", "report_prepared", "period_closed"];
const WORKING: TaskStatus[] = ["new", "waiting_data", "rejected"];
/** Текст причины ожидания хранится в задаче как есть (как и ручные заметки), поэтому — на русском. */
const CLIENT_ITEM_RU: Partial<Record<AutoKey, string>> = {
  bank_statement: "нет банковской выписки",
  primary_docs: "нет первичных документов",
};

function processReadiness(c: Ctx, b: ImportBatch, mapping: Mapping, source: string): ImportResult {
  const r = emptyResult(b.rows.length);
  const companies = companyByTin(c);
  const meta: ActionMeta = { via: "assistant", source };
  b.rows.forEach((row, i) => {
    const line = i + 2;
    const companyId = companies.get(normTin(cell(row, mapping, "tin")) ?? "");
    if (!companyId) return void (r.unknownCompany++, r.skipped.push({ line, why: "unknown_company" }));
    const period = parsePeriodLoose(cell(row, mapping, "period"));
    if (!period) return void (r.badPeriod++, r.skipped.push({ line, why: "bad_period" }));
    const tasks = tasksFor(c, companyId, period).filter((t) => WORKING.includes(t.status));
    if (!tasks.length) return void (r.noTask++, r.skipped.push({ line, why: "no_task" }));
    r.matched++;
    const flags = new Map<AutoKey, boolean | null>(BANK_KEYS.map((k) => [k, parseYesNo(cell(row, mapping, k))]));
    for (const t of tasks) {
      const items = all<{ id: string; text: string; done: number; auto_key: AutoKey | null }>(
        c.db,
        "SELECT id, text, done, auto_key FROM checklist_items WHERE task_id = ? ORDER BY position",
        t.id,
      );
      // Ассистент только добавляет отметки. Снять отметку может лишь человек.
      for (const it of items) {
        if (!it.done && it.auto_key && flags.get(it.auto_key) === true) {
          toggleChecklistItem(c, t.id, it.id, true, meta);
          r.ticked++;
        }
      }
      if (t.status === "rejected") continue; // доработку после отказа ведёт бухгалтер
      const missing = items.filter((it) => !it.done && !(it.auto_key && flags.get(it.auto_key) === true));
      const missingFromClient = BANK_KEYS.filter((k) => (k === "bank_statement" || k === "primary_docs") && flags.get(k) === false)
        .filter((k) => items.some((it) => it.auto_key === k && !it.done));
      if (!missing.length && items.length) {
        changeStatus(c, t.id, "ready", {}, meta);
        r.movedReady++;
        supersede(c, t.id, ["request_data"]);
      } else if (missingFromClient.length) {
        const payload = { missing: missingFromClient, period };
        const note = `${missingFromClient.map((k) => CLIENT_ITEM_RU[k]).join(", ")} — по данным 1С (${source}); запрос клиенту подготовлен ассистентом`;
        if (t.status !== "waiting_data") {
          changeStatus(c, t.id, "waiting_data", { waitingNote: note }, meta);
          r.movedWaiting++;
        }
        if (addProposal(c, { task: t, batchId: b.id, kind: "request_data", payload })) r.proposals++;
      }
    }
  });
  return r;
}

function processStatuses(c: Ctx, b: ImportBatch, mapping: Mapping, source: string): ImportResult {
  const r = emptyResult(b.rows.length);
  const companies = companyByTin(c);
  const today = todayOf(c);
  b.rows.forEach((row, i) => {
    const line = i + 2;
    const companyId = companies.get(normTin(cell(row, mapping, "tin")) ?? "");
    if (!companyId) return void (r.unknownCompany++, r.skipped.push({ line, why: "unknown_company" }));
    const period = parsePeriodLoose(cell(row, mapping, "period"));
    if (!period) return void (r.badPeriod++, r.skipped.push({ line, why: "bad_period" }));
    const state = classifyStatus(cell(row, mapping, "status"));
    if (!state) return void (r.unknownStatus++, r.skipped.push({ line, why: "unknown_status" }));
    let tasks = tasksFor(c, companyId, period);
    const form = normForm(cell(row, mapping, "form"));
    if (form) {
      const byForm = tasks.filter((t) => {
        const a = normForm(t.form_label);
        const f = normForm(t.form_code);
        return (a && (a === form || a.includes(form) || form.includes(a))) || (f && (f === form || form.includes(f)));
      });
      if (byForm.length) tasks = byForm;
      else if (tasks.length > 1) tasks = [];
    }
    if (!tasks.length) return void (r.noTask++, r.skipped.push({ line, why: "no_task" }));
    if (tasks.length > 1) return void (r.ambiguous++, r.skipped.push({ line, why: "ambiguous" }));
    const t = tasks[0];
    r.matched++;
    const date = parseDateLoose(cell(row, mapping, "date"));
    const safeDate = date && date <= today ? date : null;
    const reference = (cell(row, mapping, "reference") ?? "").slice(0, 120);
    const reason = (cell(row, mapping, "reason") ?? "").slice(0, 500);
    const statusText = (cell(row, mapping, "status") ?? "").slice(0, 120);
    const target: Record<typeof state, TaskStatus> = { submitted: "submitted", accepted: "accepted", rejected: "rejected" };
    // Уже в этом состоянии (для «отклонено» — с той же причиной) — ничего не предлагаем.
    if (t.status === target[state] || (state === "submitted" && t.status === "accepted")) {
      r.alreadyDone++;
      return;
    }
    const kind = state === "submitted" ? "mark_submitted" : state === "accepted" ? "confirm_accepted" : "mark_rejected";
    const payload: Row = { statusText, date: safeDate, reference: reference || null, reason: reason || statusText, line };
    if (addProposal(c, { task: t, batchId: b.id, kind, payload })) r.proposals++;
  });
  return r;
}

// ---------------------------------------------------------------- предложения

export const PROPOSAL_KINDS = ["mark_submitted", "confirm_accepted", "mark_rejected", "request_data"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
const OFFICIAL: ProposalKind[] = ["mark_submitted", "confirm_accepted", "mark_rejected"];

function supersede(c: Ctx, taskId: string, kinds: ProposalKind[]) {
  run(
    c.db,
    `UPDATE assistant_proposals SET status = 'superseded', decided_at = ?
      WHERE task_id = ? AND status = 'open' AND kind IN (${kinds.map(() => "?").join(",")})`,
    nowIso(c), taskId, ...kinds,
  );
}

function addProposal(c: Ctx, p: { task: TaskRow; batchId: string | null; kind: ProposalKind; payload: Row }): boolean {
  const same = one<{ payload: string }>(
    c.db,
    "SELECT payload FROM assistant_proposals WHERE task_id = ? AND kind = ? AND status = 'open'",
    p.task.id,
    p.kind,
  );
  const payload = JSON.stringify(p.payload);
  if (same && same.payload === payload) return false;
  supersede(c, p.task.id, OFFICIAL.includes(p.kind) ? OFFICIAL : [p.kind]);
  run(
    c.db,
    `INSERT INTO assistant_proposals (id, workspace_id, company_id, task_id, batch_id, kind, payload, status, created_at)
     VALUES (?,?,?,?,?,?,?,'open',?)`,
    randomUUID(), c.workspaceId, p.task.company_id, p.task.id, p.batchId, p.kind, payload, nowIso(c),
  );
  return true;
}

export type Proposal = {
  id: string;
  kind: ProposalKind;
  task_id: string;
  company_id: string;
  payload: Record<string, unknown>;
  created_at: string;
  file_name: string | null;
  task: TaskView;
};

/** Открытые предложения по доступным задачам. Уже исполненные (задача сама дошла до цели) скрываются. */
export function listProposals(c: Ctx, f: { taskId?: string } = {}): Proposal[] {
  const tasks = new Map(listTasks(c, { view: "all" }).map((t) => [t.id, t]));
  const rows = all<{ id: string; kind: ProposalKind; task_id: string; company_id: string; payload: string; created_at: string; file_name: string | null }>(
    c.db,
    `SELECT p.id, p.kind, p.task_id, p.company_id, p.payload, p.created_at, b.file_name
       FROM assistant_proposals p LEFT JOIN import_batches b ON b.id = p.batch_id
      WHERE p.workspace_id = ? AND p.status = 'open' AND (? IS NULL OR p.task_id = ?)
      ORDER BY p.created_at DESC`,
    c.workspaceId,
    f.taskId ?? null,
    f.taskId ?? null,
  );
  const reached: Record<ProposalKind, TaskStatus[]> = {
    mark_submitted: ["submitted", "accepted"],
    confirm_accepted: ["accepted"],
    mark_rejected: ["rejected"],
    request_data: ["ready", "submitted", "accepted"],
  };
  return rows
    .filter((p) => tasks.has(p.task_id))
    .map((p) => ({ ...p, payload: JSON.parse(p.payload) as Record<string, unknown>, task: tasks.get(p.task_id)! }))
    .filter((p) => !reached[p.kind].includes(p.task.status));
}

function requireProposal(c: Ctx, id: string) {
  const p = one<{ id: string; kind: ProposalKind; task_id: string; payload: string; status: string; batch_id: string | null }>(
    c.db,
    "SELECT * FROM assistant_proposals WHERE id = ? AND workspace_id = ?",
    id,
    c.workspaceId,
  );
  if (!p) fail("not_found", "err.not_found");
  requireTask(c, p!.task_id); // доступ к задаче = доступ к предложению
  if (p!.status !== "open") fail("conflict", "err.proposal_closed");
  const file = p!.batch_id ? one<{ file_name: string }>(c.db, "SELECT file_name FROM import_batches WHERE id = ?", p!.batch_id)?.file_name : undefined;
  return { ...p!, payload: JSON.parse(p!.payload) as Record<string, string | null>, file };
}

export type ApplyInput = {
  date?: string;
  reference?: string;
  reason?: string;
  portalChecked?: boolean;
};

/**
 * Бухгалтер подтверждает подготовленное ассистентом. Внутренние шаги, которых не хватает
 * («Готово к подаче», «Подано» перед «Принят»), выполняются по пути, по тем же правилам.
 */
export function applyProposal(c: Ctx, id: string, input: ApplyInput = {}) {
  const p = requireProposal(c, id);
  const meta: ActionMeta = { via: "assistant", source: p.file ?? undefined };
  tx(c.db, () => {
    const step = (to: TaskStatus, payload = {}) => changeStatus(c, p.task_id, to, payload, meta);
    const status = () => requireTask(c, p.task_id).t.status;
    const date = input.date || p.payload.date || undefined;
    const toSubmitted = () => {
      if (["new", "waiting_data", "rejected"].includes(status())) {
        const left = one<{ n: number }>(c.db, "SELECT COUNT(*) AS n FROM checklist_items WHERE task_id = ? AND done = 0", p.task_id)!.n;
        if (left > 0) fail("validation", "err.proposal_checklist_first");
        step("ready");
      }
      if (status() === "ready") step("submitted", { submittedOn: date, submissionNote: p.file ? `${p.file}` : undefined });
    };
    switch (p.kind) {
      case "mark_submitted":
        toSubmitted();
        break;
      case "confirm_accepted":
        toSubmitted();
        step("accepted", {
          reference: input.reference ?? p.payload.reference ?? "",
          acceptedOn: date,
          portalChecked: input.portalChecked === true,
          evidenceNote: p.file ? `${p.payload.statusText ?? ""} — ${p.file}` : undefined,
        });
        break;
      case "mark_rejected":
        if (status() !== "accepted") toSubmitted();
        step("rejected", { reason: input.reason || p.payload.reason || "" });
        break;
      case "request_data": {
        const { t } = requireTask(c, p.task_id);
        audit(c, { companyId: t.company_id, taskId: t.id, action: "task.data_requested", details: { missing: p.payload.missing, ...meta } });
        run(c.db, "UPDATE report_tasks SET updated_at = ? WHERE id = ?", nowIso(c), t.id);
        break;
      }
    }
    run(c.db, "UPDATE assistant_proposals SET status = 'applied', decided_by = ?, decided_at = ? WHERE id = ?", c.userId, nowIso(c), p.id);
  });
}

export function dismissProposal(c: Ctx, id: string) {
  const p = requireProposal(c, id);
  run(c.db, "UPDATE assistant_proposals SET status = 'dismissed', decided_by = ?, decided_at = ? WHERE id = ?", c.userId, nowIso(c), p.id);
}

// ---------------------------------------------------------------- вычисляемые подсказки (без файлов)

export const SUGGESTION_KINDS = ["set_ready", "assign", "remind", "check_portal", "recheck"] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];
export type Suggestion = { kind: SuggestionKind; task: TaskView; assignTo?: { id: string; name: string }; days?: number };

const REMIND_AFTER_DAYS = 3;
const PORTAL_CHECK_AFTER_DAYS = 2;

export function listSuggestions(c: Ctx, f: { taskId?: string } = {}): Suggestion[] {
  const me = getMe(c);
  const today = todayOf(c);
  const tasks = listTasks(c, { view: "all" }).filter((t) => (f.taskId ? t.id === f.taskId : true));
  const out: Suggestion[] = [];
  const single = me.role === "manager" ? singleAccountants(c) : new Map<string, { id: string; name: string }>();
  for (const t of tasks) {
    if (DEADLINE_MET.includes(t.status)) {
      if (t.status === "submitted" && t.submitted_on && diffDays(t.submitted_on, today) >= PORTAL_CHECK_AFTER_DAYS) {
        out.push({ kind: "check_portal", task: t, days: diffDays(t.submitted_on, today) });
      }
      continue;
    }
    if ((t.status === "new" || t.status === "waiting_data") && t.checklist_total > 0 && t.checklist_done === t.checklist_total) {
      out.push({ kind: "set_ready", task: t });
    }
    if (!t.assignee_id && single.has(t.company_id)) out.push({ kind: "assign", task: t, assignTo: single.get(t.company_id) });
    if (t.status === "waiting_data") {
      const days = diffDays(t.updated_at.slice(0, 10), today);
      if (days >= REMIND_AFTER_DAYS) out.push({ kind: "remind", task: t, days });
    }
    if (t.needs_recheck) out.push({ kind: "recheck", task: t });
  }
  return out;
}

function singleAccountants(c: Ctx) {
  const rows = all<{ company_id: string; id: string; name: string; n: number }>(
    c.db,
    `SELECT a.company_id, u.id, u.name, (SELECT COUNT(*) FROM company_assignments x WHERE x.company_id = a.company_id) AS n
       FROM company_assignments a JOIN users u ON u.id = a.user_id JOIN companies co ON co.id = a.company_id
      WHERE co.workspace_id = ?`,
    c.workspaceId,
  );
  return new Map(rows.filter((r) => r.n === 1).map((r) => [r.company_id, { id: r.id, name: r.name }]));
}

/** Применение вычисляемой подсказки. Условия проверяются заново на сервере. */
export function applySuggestion(c: Ctx, kind: string, taskId: string) {
  const s = listSuggestions(c, { taskId }).find((x) => x.kind === kind);
  if (!s) fail("conflict", "err.suggestion_stale");
  const meta: ActionMeta = { via: "assistant" };
  const t = s!.task;
  switch (s!.kind) {
    case "set_ready":
      changeStatus(c, t.id, "ready", {}, meta);
      break;
    case "assign": {
      requireManager(c);
      validateAssignee(c, t.company_id, s!.assignTo!.id);
      tx(c.db, () => {
        run(c.db, "UPDATE report_tasks SET assignee_id = ?, updated_at = ? WHERE id = ?", s!.assignTo!.id, nowIso(c), t.id);
        audit(c, { companyId: t.company_id, taskId: t.id, action: "task.assignee", details: { from: null, to: s!.assignTo!.name, ...meta } });
      });
      break;
    }
    case "remind":
      tx(c.db, () => {
        run(c.db, "UPDATE report_tasks SET updated_at = ? WHERE id = ?", nowIso(c), t.id);
        audit(c, { companyId: t.company_id, taskId: t.id, action: "task.data_requested", details: { reminder: true, ...meta } });
      });
      break;
    default:
      fail("validation", "err.suggestion_manual");
  }
}

/** «Применить все безопасные»: только внутренние шаги (готово к подаче, назначения). */
export function applySafeSuggestions(c: Ctx): number {
  let n = 0;
  for (const s of listSuggestions(c)) {
    if (s.kind !== "set_ready" && s.kind !== "assign") continue;
    applySuggestion(c, s.kind, s.task.id);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- пример файлов (вымышленные данные)

/** Пример выгрузки по задачам, доступным пользователю: даты относительно «сегодня». */
export function sampleFile(c: Ctx, kind: string): { fileName: string; bytes: Uint8Array } {
  getMe(c);
  if (!isKind(kind)) fail("validation", "err.import_kind");
  const today = todayOf(c);
  const tasks = listTasks(c, { view: "all" });
  const tins = new Map(
    all<{ id: string; tin: string | null }>(c.db, "SELECT id, tin FROM companies WHERE workspace_id = ?", c.workspaceId).map((r) => [r.id, r.tin]),
  );
  const fmtPeriod = (code: string) => {
    const p = parsePeriodCode(code)!;
    return p.type === "month" ? `${code.slice(7)}.${code.slice(2, 6)}` : `${code.slice(7)} кв. ${code.slice(2, 6)}`;
  };
  const ru = (iso: string) => iso.split("-").reverse().join(".");
  let rows: string[][];
  if (kind === "onec_readiness") {
    rows = [["ИНН", "Организация", "Период", "Первичные документы", "Банковская выписка", "Сверка выполнена", "Отчёт подготовлен", "Период закрыт"]];
    // Задачи с банковской выпиской в чек-листе — «всё получено»; первая из остальных — «нет первичных
    // документов», чтобы в демо были видны оба пути: «готово к подаче» и «запрос клиенту».
    const open = tasks.filter((t) => t.status === "new" || t.status === "waiting_data").filter((t) => tins.get(t.company_id));
    let lacking = false;
    for (const t of open) {
      const hasBank = !!one(c.db, "SELECT 1 FROM checklist_items WHERE task_id = ? AND auto_key = 'bank_statement'", t.id);
      const yes = hasBank || lacking ? "Да" : "Нет";
      if (!hasBank) lacking = true;
      rows.push([tins.get(t.company_id)!, t.company_name, fmtPeriod(t.period_code), yes, hasBank ? "Да" : "", "Да", yes, "Нет"]);
    }
    rows.push(["309999999", "ООО «Не наш клиент» (демо)", fmtPeriod(monthCode(today, -1)), "Да", "Да", "Да", "Да", "Нет"]);
  } else {
    rows = [["ИНН", "Наименование", "Отчёт", "Период", "Статус", "Дата", "Номер квитанции", "Комментарий"]];
    for (const t of tasks) {
      const tin = tins.get(t.company_id);
      if (!tin) continue;
      const base = [tin, t.company_name, t.form_label, fmtPeriod(t.period_code)];
      if (t.status === "submitted") rows.push([...base, "Принят", ru(addDays(today, -1)), `DEMO-ACK-${tin.slice(-3)}${t.period_code.slice(-2)}`, ""]);
      else if (t.status === "ready") rows.push([...base, "Отправлен", ru(today), "", ""]);
      else if (t.status === "accepted") rows.push([...base, "Принят", ru(addDays(today, -5)), "DEMO-ACK-000123", ""]);
      else if (t.status === "rejected") rows.push([...base, "Отклонён", ru(addDays(today, -3)), "", t.rejection_reason ?? ""]);
    }
    rows.push(["309999999", "ООО «Не наш клиент» (демо)", "ДФ-1", fmtPeriod(monthCode(today, -1)), "Принят", ru(today), "DEMO-ACK-999", ""]);
  }
  const fileName = kind === "onec_readiness" ? "demo-1c-gotovnost.csv" : "demo-statusy-otchetov.csv";
  return { fileName, bytes: new TextEncoder().encode("\uFEFF" + toCsv(rows)) };
}

export function createSampleImport(c: Ctx, kind: string): string {
  const f = sampleFile(c, kind);
  return createImport(c, { kind, fileName: f.fileName, bytes: f.bytes });
}

export function assistantCounts(c: Ctx) {
  const proposals = listProposals(c);
  const suggestions = listSuggestions(c);
  return {
    official: proposals.filter((p) => p.kind !== "request_data").length,
    requests: proposals.filter((p) => p.kind === "request_data").length + suggestions.filter((s) => s.kind === "remind").length,
    safe: suggestions.filter((s) => s.kind === "set_ready" || s.kind === "assign").length,
    review: suggestions.filter((s) => s.kind === "check_portal" || s.kind === "recheck").length,
  };
}
