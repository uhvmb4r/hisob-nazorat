/**
 * Сервисный слой. Любое чтение и изменение проходит через проверку:
 *   1) пользователь — участник рабочего пространства (Membership);
 *   2) бухгалтер работает только с назначенными ему компаниями (CompanyAssignment);
 *   3) действия руководителя (компании, назначения, задачи, правила) — только для роли manager.
 * Недоступные объекты отдаём как «не найдено», чтобы не раскрывать их существование.
 */
import { randomUUID } from "node:crypto";
import { all, one, run, tx, type DB, type Row } from "./db";
import {
  AppError,
  DEADLINE_MET,
  OFFICIAL_PORTALS,
  TASK_STATUSES,
  TAX_PROFILES,
  TRANSITIONS,
  inferAutoKey,
  resolveOfficialDue,
  type MissingReason,
  type Role,
  type RuleVersion,
  type TaskStatus,
} from "./domain";
import { diffDays, isIsoDate, parsePeriodCode, tashkentToday, addDays } from "./time";

export type Ctx = { db: DB; userId: string; workspaceId: string; now?: Date };

const nowIso = (c: Ctx) => (c.now ?? new Date()).toISOString();
export const todayOf = (c: Ctx) => tashkentToday(c.now ?? new Date());

const clean = (s: unknown, max = 500): string => (typeof s === "string" ? s.trim().slice(0, max) : "");
function fail(code: AppError["code"], key: string): never {
  throw new AppError(code, key);
}

// ---------------------------------------------------------------- доступ

export type Me = { userId: string; name: string; role: Role; workspaceId: string; workspaceName: string };

export function getMe(c: Ctx): Me {
  const m = one<{ role: Role; user_name: string; workspace_name: string }>(
    c.db,
    `SELECT m.role, u.name AS user_name, w.name AS workspace_name
       FROM memberships m JOIN users u ON u.id = m.user_id JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.workspace_id = ? AND m.user_id = ?`,
    c.workspaceId,
    c.userId,
  );
  if (!m) fail("forbidden", "err.not_member");
  return { userId: c.userId, name: m!.user_name, role: m!.role, workspaceId: c.workspaceId, workspaceName: m!.workspace_name };
}

export function requireManager(c: Ctx): Me {
  const me = getMe(c);
  if (me.role !== "manager") fail("forbidden", "err.manager_only");
  return me;
}

export type CompanyRow = {
  id: string;
  workspace_id: string;
  name: string;
  short_label: string;
  tin: string | null;
  tax_profile: string;
  profile_verified: number;
  created_at: string;
};

export function accessibleCompany(c: Ctx, role: Role, companyId: string): CompanyRow | undefined {
  const co = one<CompanyRow>(c.db, "SELECT * FROM companies WHERE id = ? AND workspace_id = ?", companyId, c.workspaceId);
  if (!co) return undefined;
  if (role === "manager") return co;
  const assigned = one(c.db, "SELECT 1 FROM company_assignments WHERE company_id = ? AND user_id = ?", companyId, c.userId);
  return assigned ? co : undefined;
}

export type TaskRow = {
  id: string;
  workspace_id: string;
  company_id: string;
  form_label: string;
  period_code: string;
  period_type: "month" | "quarter";
  period_start: string;
  period_end: string;
  assignee_id: string | null;
  status: TaskStatus;
  attempt: number;
  internal_due: string;
  official_due: string | null;
  official_due_source: "rule" | "manual" | null;
  official_due_note: string | null;
  rule_version_id: string | null;
  needs_recheck: number;
  recheck_note: string | null;
  source_url: string | null;
  portal_key: string | null;
  waiting_note: string | null;
  submitted_on: string | null;
  submission_note: string | null;
  rejection_reason: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export function requireTask(c: Ctx, taskId: string) {
  const me = getMe(c);
  const t = one<TaskRow>(c.db, "SELECT * FROM report_tasks WHERE id = ? AND workspace_id = ?", taskId, c.workspaceId);
  if (!t) fail("not_found", "err.not_found");
  const co = accessibleCompany(c, me.role, t!.company_id);
  if (!co) fail("not_found", "err.not_found");
  return { me, t: t!, co: co! };
}

export function audit(c: Ctx, e: { companyId?: string | null; taskId?: string | null; action: string; details?: Row }) {
  run(
    c.db,
    `INSERT INTO audit_events (id, workspace_id, company_id, task_id, actor_id, at, action, details) VALUES (?,?,?,?,?,?,?,?)`,
    randomUUID(),
    c.workspaceId,
    e.companyId ?? null,
    e.taskId ?? null,
    c.userId,
    nowIso(c),
    e.action,
    JSON.stringify(e.details ?? {}),
  );
}

function userName(c: Ctx, id: string | null): string | null {
  if (!id) return null;
  return one<{ name: string }>(c.db, "SELECT name FROM users WHERE id = ?", id)?.name ?? null;
}

// ---------------------------------------------------------------- участники и компании

export type Member = { id: string; name: string; email: string; role: Role };

export function listMembers(c: Ctx): Member[] {
  getMe(c);
  return all<Member>(
    c.db,
    `SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ? ORDER BY m.role DESC, u.name`,
    c.workspaceId,
  );
}

export type CompanyView = CompanyRow & {
  assignees: { id: string; name: string }[];
  open_tasks: number;
  overdue_tasks: number;
};

export function listCompanies(c: Ctx): CompanyView[] {
  const me = getMe(c);
  const rows = all<CompanyRow>(
    c.db,
    `SELECT co.* FROM companies co
      WHERE co.workspace_id = ?
        AND (? = 'manager' OR EXISTS (SELECT 1 FROM company_assignments a WHERE a.company_id = co.id AND a.user_id = ?))
      ORDER BY co.name`,
    c.workspaceId,
    me.role,
    c.userId,
  );
  const tasks = listTasks(c, { view: "all" });
  return rows.map((co) => ({
    ...co,
    assignees: all<{ id: string; name: string }>(
      c.db,
      `SELECT u.id, u.name FROM company_assignments a JOIN users u ON u.id = a.user_id WHERE a.company_id = ? ORDER BY u.name`,
      co.id,
    ),
    open_tasks: tasks.filter((t) => t.company_id === co.id && t.status !== "accepted").length,
    overdue_tasks: tasks.filter((t) => t.company_id === co.id && t.overdue).length,
  }));
}

export function createCompany(
  c: Ctx,
  input: { name: string; shortLabel?: string; tin?: string; taxProfile?: string; profileVerified?: boolean },
): string {
  requireManager(c);
  const name = clean(input.name, 120);
  if (name.length < 2) fail("validation", "err.company_name_required");
  const label = clean(input.shortLabel, 40) || name.slice(0, 40);
  const tin = clean(input.tin, 20) || null;
  if (tin && !/^\d{9}$/.test(tin)) fail("validation", "err.tin_format");
  const profile = clean(input.taxProfile, 20) || "unknown";
  if (!(TAX_PROFILES as readonly string[]).includes(profile)) fail("validation", "err.profile_invalid");
  const verified = profile !== "unknown" && !!input.profileVerified;
  const id = randomUUID();
  tx(c.db, () => {
    run(
      c.db,
      `INSERT INTO companies (id, workspace_id, name, short_label, tin, tax_profile, profile_verified, created_at) VALUES (?,?,?,?,?,?,?,?)`,
      id,
      c.workspaceId,
      name,
      label,
      tin,
      profile,
      verified,
      nowIso(c),
    );
    audit(c, { companyId: id, action: "company.created", details: { name, profile, verified } });
  });
  return id;
}

/** Смена налогового профиля: открытые задачи, рассчитанные по правилу, идут на перепроверку. */
export function updateCompanyProfile(c: Ctx, companyId: string, input: { taxProfile: string; profileVerified: boolean }) {
  requireManager(c);
  const co = accessibleCompany(c, "manager", companyId) ?? fail("not_found", "err.not_found");
  const profile = clean(input.taxProfile, 20);
  if (!(TAX_PROFILES as readonly string[]).includes(profile)) fail("validation", "err.profile_invalid");
  const verified = profile !== "unknown" && !!input.profileVerified;
  if (profile === co.tax_profile && verified === !!co.profile_verified) return;
  tx(c.db, () => {
    run(c.db, "UPDATE companies SET tax_profile = ?, profile_verified = ? WHERE id = ?", profile, verified, companyId);
    audit(c, {
      companyId,
      action: "company.profile",
      details: { from: co.tax_profile, to: profile, verifiedFrom: !!co.profile_verified, verifiedTo: verified },
    });
    const affected = all<{ id: string }>(
      c.db,
      `SELECT id FROM report_tasks WHERE company_id = ? AND rule_version_id IS NOT NULL AND status NOT IN ('submitted','accepted')`,
      companyId,
    );
    for (const t of affected) {
      run(c.db, "UPDATE report_tasks SET needs_recheck = 1, recheck_note = ?, updated_at = ? WHERE id = ?", "profile_changed", nowIso(c), t.id);
      audit(c, { companyId, taskId: t.id, action: "task.recheck_flagged", details: { cause: "profile_changed" } });
    }
  });
}

function requireAccountantMember(c: Ctx, userId: string): Member {
  const m = one<Member>(
    c.db,
    `SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.user_id = ?`,
    c.workspaceId,
    userId,
  );
  if (!m) fail("validation", "err.user_not_member");
  if (m!.role !== "accountant") fail("validation", "err.not_accountant");
  return m!;
}

export function assignAccountant(c: Ctx, companyId: string, userId: string) {
  requireManager(c);
  accessibleCompany(c, "manager", companyId) ?? fail("not_found", "err.not_found");
  const m = requireAccountantMember(c, userId);
  if (one(c.db, "SELECT 1 FROM company_assignments WHERE company_id = ? AND user_id = ?", companyId, userId)) return;
  tx(c.db, () => {
    run(c.db, "INSERT INTO company_assignments (company_id, user_id, created_at) VALUES (?,?,?)", companyId, userId, nowIso(c));
    audit(c, { companyId, action: "company.assigned", details: { user: m.name } });
  });
}

/** Снятие назначения: бухгалтер теряет доступ, его открытые задачи по компании остаются без ответственного. */
export function unassignAccountant(c: Ctx, companyId: string, userId: string) {
  requireManager(c);
  accessibleCompany(c, "manager", companyId) ?? fail("not_found", "err.not_found");
  if (!one(c.db, "SELECT 1 FROM company_assignments WHERE company_id = ? AND user_id = ?", companyId, userId)) return;
  const name = userName(c, userId);
  tx(c.db, () => {
    run(c.db, "DELETE FROM company_assignments WHERE company_id = ? AND user_id = ?", companyId, userId);
    audit(c, { companyId, action: "company.unassigned", details: { user: name } });
    const open = all<{ id: string }>(
      c.db,
      `SELECT id FROM report_tasks WHERE company_id = ? AND assignee_id = ? AND status <> 'accepted'`,
      companyId,
      userId,
    );
    for (const t of open) {
      run(c.db, "UPDATE report_tasks SET assignee_id = NULL, updated_at = ? WHERE id = ?", nowIso(c), t.id);
      audit(c, { companyId, taskId: t.id, action: "task.assignee", details: { from: name, to: null } });
    }
  });
}

export function validateAssignee(c: Ctx, companyId: string, userId: string): Member {
  const m = one<Member>(
    c.db,
    `SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.user_id = ?`,
    c.workspaceId,
    userId,
  );
  if (!m) fail("validation", "err.user_not_member");
  if (m!.role === "accountant" && !one(c.db, "SELECT 1 FROM company_assignments WHERE company_id = ? AND user_id = ?", companyId, userId))
    fail("validation", "err.assignee_not_assigned");
  return m!;
}

// ---------------------------------------------------------------- правила

export function currentRule(c: Ctx, ruleKey: string): RuleVersion | undefined {
  return one<RuleVersion>(
    c.db,
    "SELECT * FROM rule_versions WHERE workspace_id = ? AND rule_key = ? AND superseded_by IS NULL",
    c.workspaceId,
    ruleKey,
  );
}

export function listRules(c: Ctx): (RuleVersion & { verified_by_name: string | null; created_by_name: string | null })[] {
  getMe(c);
  return all(
    c.db,
    `SELECT r.*, vu.name AS verified_by_name, cu.name AS created_by_name
       FROM rule_versions r LEFT JOIN users vu ON vu.id = r.verified_by LEFT JOIN users cu ON cu.id = r.created_by
      WHERE r.workspace_id = ? ORDER BY r.rule_key, r.version DESC`,
    c.workspaceId,
  );
}

export function listCurrentRules(c: Ctx): RuleVersion[] {
  getMe(c);
  return all<RuleVersion>(
    c.db,
    "SELECT * FROM rule_versions WHERE workspace_id = ? AND superseded_by IS NULL ORDER BY rule_key",
    c.workspaceId,
  );
}

export type RuleInput = {
  ruleKey: string;
  title: string;
  formCode: string;
  appliesToProfile: string;
  periodType: "month" | "quarter";
  deadlineDays: number;
  holidayShiftPolicy?: string;
  sourceUrl: string;
  sourceRef: string;
  portalKey?: string;
  effectiveFrom: string;
  effectiveTo?: string;
  verified: boolean;
  verificationNote?: string;
};

function validHttps(u: string): boolean {
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Публикует новую версию правила. Прошлые задачи не переписываются (у них снимок срока);
 * открытые задачи, рассчитанные по прежним версиям, помечаются на перепроверку.
 */
export function publishRuleVersion(c: Ctx, input: RuleInput): string {
  requireManager(c);
  const ruleKey = clean(input.ruleKey, 40);
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(ruleKey)) fail("validation", "err.rule_key_invalid");
  const title = clean(input.title, 160);
  const formCode = clean(input.formCode, 40);
  if (!title || !formCode) fail("validation", "err.rule_fields_required");
  const profile = clean(input.appliesToProfile, 20);
  if (profile === "unknown" || !(TAX_PROFILES as readonly string[]).includes(profile)) fail("validation", "err.profile_invalid");
  if (input.periodType !== "month" && input.periodType !== "quarter") fail("validation", "err.period_invalid");
  const days = Number(input.deadlineDays);
  if (!Number.isInteger(days) || days < 0 || days > 365) fail("validation", "err.deadline_days_invalid");
  const sourceUrl = clean(input.sourceUrl, 300);
  const sourceRef = clean(input.sourceRef, 300);
  if (!validHttps(sourceUrl) || !sourceRef) fail("validation", "err.rule_source_required");
  if (!isIsoDate(input.effectiveFrom)) fail("validation", "err.date_invalid");
  const effectiveTo = clean(input.effectiveTo, 10) || null;
  if (effectiveTo && (!isIsoDate(effectiveTo) || effectiveTo < input.effectiveFrom)) fail("validation", "err.date_invalid");
  const portalKey = clean(input.portalKey, 20) || null;
  if (portalKey && !OFFICIAL_PORTALS[portalKey]) fail("validation", "err.portal_invalid");
  const holiday = clean(input.holidayShiftPolicy, 300) || null;
  const note = clean(input.verificationNote, 500) || null;
  if (input.verified && (!holiday || !note)) fail("validation", "err.rule_verification_incomplete");

  const prev = currentRule(c, ruleKey);
  const version = (one<{ v: number | null }>(c.db, "SELECT MAX(version) AS v FROM rule_versions WHERE workspace_id = ? AND rule_key = ?", c.workspaceId, ruleKey)?.v ?? 0) + 1;
  const id = randomUUID();
  const at = nowIso(c);
  tx(c.db, () => {
    run(
      c.db,
      `INSERT INTO rule_versions (id, workspace_id, rule_key, version, title, form_code, applies_to_profile, period_type,
         deadline_days_after_period_end, holiday_shift_policy, source_url, source_ref, portal_key, effective_from, effective_to,
         verification_status, verified_by, verified_at, verification_note, is_fictional, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
      id, c.workspaceId, ruleKey, version, title, formCode, profile, input.periodType, days, holiday, sourceUrl, sourceRef,
      portalKey, input.effectiveFrom, effectiveTo, input.verified ? "verified" : "unverified",
      input.verified ? c.userId : null, input.verified ? at : null, note, c.userId, at,
    );
    if (prev) run(c.db, "UPDATE rule_versions SET superseded_by = ? WHERE id = ?", id, prev.id);
    audit(c, { action: "rule.published", details: { ruleKey, version, verified: input.verified } });
    if (prev) {
      const affected = all<{ id: string; company_id: string }>(
        c.db,
        `SELECT t.id, t.company_id FROM report_tasks t JOIN rule_versions r ON r.id = t.rule_version_id
          WHERE t.workspace_id = ? AND r.rule_key = ? AND t.status NOT IN ('submitted','accepted')`,
        c.workspaceId,
        ruleKey,
      );
      for (const t of affected) {
        run(c.db, "UPDATE report_tasks SET needs_recheck = 1, recheck_note = ?, updated_at = ? WHERE id = ?", `rule:${ruleKey}:v${version}`, at, t.id);
        audit(c, { companyId: t.company_id, taskId: t.id, action: "task.recheck_flagged", details: { cause: "rule_updated", ruleKey, version } });
      }
    }
  });
  return id;
}

// ---------------------------------------------------------------- задачи

export type TaskView = TaskRow & {
  company_name: string;
  company_label: string;
  assignee_name: string | null;
  open: boolean;
  effective_due: string;
  overdue: boolean;
  internal_late: boolean;
  days_left: number;
  checklist_total: number;
  checklist_done: number;
  /** Чего не хватает для официального срока (пусто, если срок есть). */
  official_missing: MissingReason[];
};

export type QueueView = "open" | "week" | "overdue" | "waiting" | "unconfirmed" | "recheck" | "all";
export const QUEUE_VIEWS: QueueView[] = ["open", "week", "overdue", "waiting", "unconfirmed", "recheck", "all"];

/** Признаки сроков — по дате Ташкента. Официальный срок приоритетнее внутреннего. */
export function decorate<T extends TaskRow>(t: T, today: string) {
  const open = !DEADLINE_MET.includes(t.status);
  const effective_due = t.official_due ?? t.internal_due;
  return {
    ...t,
    open,
    effective_due,
    overdue: open && effective_due < today,
    internal_late: open && t.internal_due < today,
    days_left: diffDays(today, effective_due),
  };
}

export function listTasks(c: Ctx, f: { view?: QueueView; companyId?: string; assigneeId?: string } = {}): TaskView[] {
  const me = getMe(c);
  const today = todayOf(c);
  const rows = all<TaskRow & { company_name: string; company_label: string; assignee_name: string | null; checklist_total: number; checklist_done: number; tax_profile: string; profile_verified: number }>(
    c.db,
    `SELECT t.*, co.name AS company_name, co.short_label AS company_label, u.name AS assignee_name,
            co.tax_profile, co.profile_verified,
            (SELECT COUNT(*) FROM checklist_items ci WHERE ci.task_id = t.id) AS checklist_total,
            (SELECT COUNT(*) FROM checklist_items ci WHERE ci.task_id = t.id AND ci.done = 1) AS checklist_done
       FROM report_tasks t JOIN companies co ON co.id = t.company_id LEFT JOIN users u ON u.id = t.assignee_id
      WHERE t.workspace_id = ?
        AND (? = 'manager' OR EXISTS (SELECT 1 FROM company_assignments a WHERE a.company_id = t.company_id AND a.user_id = ?))`,
    c.workspaceId,
    me.role,
    c.userId,
  );
  const rules = new Map(
    all<RuleVersion>(c.db, "SELECT * FROM rule_versions WHERE workspace_id = ?", c.workspaceId).map((r) => [r.id, r]),
  );
  const weekEnd = addDays(today, 7);
  const inWeek = (d: string | null) => !!d && d >= today && d <= weekEnd;
  const view = f.view ?? "open";
  return rows
    .map(({ tax_profile, profile_verified, ...r }) => ({
      ...decorate(r, today),
      official_missing: r.official_due
        ? []
        : resolveOfficialDue(r.rule_version_id ? rules.get(r.rule_version_id) : null, { tax_profile, profile_verified }, parsePeriodCode(r.period_code)!).missing,
    }))
    .filter((t) => (f.companyId ? t.company_id === f.companyId : true))
    .filter((t) => (f.assigneeId ? t.assignee_id === f.assigneeId : true))
    .filter((t) => {
      switch (view) {
        case "all": return true;
        case "open": return t.status !== "accepted";
        case "week": return t.open && (inWeek(t.internal_due) || inWeek(t.official_due));
        case "overdue": return t.overdue;
        case "waiting": return t.status === "waiting_data";
        case "unconfirmed": return t.status === "submitted";
        case "recheck": return !!t.needs_recheck;
      }
    })
    .sort((a, b) => {
      const rank = (t: TaskView) => (t.overdue ? 0 : t.status === "accepted" ? 3 : t.open ? 1 : 2);
      return rank(a) - rank(b) || a.effective_due.localeCompare(b.effective_due) || a.company_name.localeCompare(b.company_name);
    });
}

export type CreateTaskInput = {
  companyId: string;
  formLabel: string;
  periodCode: string;
  internalDue: string;
  assigneeId?: string;
  ruleKey?: string;
  portalKey?: string;
  sourceUrl?: string;
  checklist?: string[];
};

export function createTask(c: Ctx, input: CreateTaskInput): string {
  requireManager(c);
  const co = accessibleCompany(c, "manager", input.companyId) ?? fail("not_found", "err.not_found");
  const formLabel = clean(input.formLabel, 120);
  if (!formLabel) fail("validation", "err.form_label_required");
  const period = parsePeriodCode(input.periodCode) ?? fail("validation", "err.period_invalid");
  if (!isIsoDate(input.internalDue)) fail("validation", "err.internal_due_required");
  const assigneeId = clean(input.assigneeId, 60) || null;
  if (assigneeId) validateAssignee(c, co.id, assigneeId);

  const ruleKey = clean(input.ruleKey, 40);
  const rule = ruleKey ? currentRule(c, ruleKey) ?? fail("validation", "err.rule_not_found") : null;
  const res = rule ? resolveOfficialDue(rule, co, period) : null;

  const portalKey = clean(input.portalKey, 20) || rule?.portal_key || null;
  if (portalKey && !OFFICIAL_PORTALS[portalKey]) fail("validation", "err.portal_invalid");
  const sourceUrl = clean(input.sourceUrl, 300) || rule?.source_url || null;
  if (sourceUrl && !validHttps(sourceUrl)) fail("validation", "err.source_url_invalid");
  const checklist = (input.checklist ?? []).map((s) => clean(s, 200)).filter(Boolean).slice(0, 30);

  const id = randomUUID();
  const at = nowIso(c);
  tx(c.db, () => {
    run(
      c.db,
      `INSERT INTO report_tasks (id, workspace_id, company_id, form_label, period_code, period_type, period_start, period_end,
         assignee_id, status, attempt, internal_due, official_due, official_due_source, rule_version_id, source_url, portal_key,
         created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,'new',1,?,?,?,?,?,?,?,?,?)`,
      id, c.workspaceId, co.id, formLabel, period.code, period.type, period.start, period.end, assigneeId,
      input.internalDue, res?.date ?? null, res?.date ? "rule" : null, rule?.id ?? null, sourceUrl, portalKey, c.userId, at, at,
    );
    checklist.forEach((text, i) =>
      run(
        c.db,
        "INSERT INTO checklist_items (id, task_id, position, text, auto_key) VALUES (?,?,?,?,?)",
        randomUUID(), id, i + 1, text, inferAutoKey(text),
      ),
    );
    audit(c, {
      companyId: co.id,
      taskId: id,
      action: "task.created",
      details: { form: formLabel, period: period.code, officialDue: res?.date ?? null, rule: rule ? `${rule.rule_key} v${rule.version}` : null },
    });
  });
  return id;
}

export type EvidenceRow = {
  id: string;
  task_id: string;
  attempt: number;
  reference: string;
  accepted_on: string;
  portal_checked: number;
  note: string | null;
  recorded_by: string;
  recorded_by_name: string | null;
  recorded_at: string;
};
export type AuditRow = {
  id: string;
  company_id: string | null;
  task_id: string | null;
  actor_id: string;
  actor_name: string | null;
  at: string;
  action: string;
  details: Row;
  company_label?: string | null;
  form_label?: string | null;
};

function parseAudit(rows: (Omit<AuditRow, "details"> & { details: string })[]): AuditRow[] {
  return rows.map((r) => ({ ...r, details: JSON.parse(r.details) as Row }));
}

export function getTask(c: Ctx, taskId: string) {
  const { me, t, co } = requireTask(c, taskId);
  const today = todayOf(c);
  const task = decorate(t, today);
  const checklist = all<{ id: string; position: number; text: string; done: number; done_by_name: string | null; done_at: string | null }>(
    c.db,
    `SELECT ci.id, ci.position, ci.text, ci.done, u.name AS done_by_name, ci.done_at
       FROM checklist_items ci LEFT JOIN users u ON u.id = ci.done_by WHERE ci.task_id = ? ORDER BY ci.position`,
    t.id,
  );
  const evidence = all<EvidenceRow>(
    c.db,
    `SELECT e.*, u.name AS recorded_by_name FROM evidence e LEFT JOIN users u ON u.id = e.recorded_by
      WHERE e.task_id = ? ORDER BY e.recorded_at DESC`,
    t.id,
  ).map((e) => ({ ...e, current: e.attempt === t.attempt && t.status === "accepted" }));
  const rule = t.rule_version_id ? one<RuleVersion>(c.db, "SELECT * FROM rule_versions WHERE id = ?", t.rule_version_id) ?? null : null;
  const latestRule = rule ? currentRule(c, rule.rule_key) ?? null : null;
  const period = parsePeriodCode(t.period_code)!;
  const resolution = t.official_due ? null : resolveOfficialDue(rule, co, period);
  const auditRows = parseAudit(
    all(
      c.db,
      `SELECT a.*, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
        WHERE a.task_id = ? AND a.workspace_id = ? ORDER BY a.at DESC, a.rowid DESC`,
      t.id,
      c.workspaceId,
    ),
  );
  const assignable =
    me.role === "manager"
      ? all<{ id: string; name: string; role: Role }>(
          c.db,
          `SELECT u.id, u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.workspace_id = ? AND (m.role = 'manager'
               OR EXISTS (SELECT 1 FROM company_assignments a WHERE a.company_id = ? AND a.user_id = u.id))
            ORDER BY u.name`,
          c.workspaceId,
          co.id,
        )
      : [];
  return {
    me,
    task: { ...task, assignee_name: userName(c, t.assignee_id) },
    company: co,
    checklist,
    evidence,
    rule,
    latestRule,
    resolution,
    transitions: TRANSITIONS[t.status],
    audit: auditRows,
    assignable,
    portalUrl: t.portal_key ? OFFICIAL_PORTALS[t.portal_key] ?? null : null,
  };
}

/** meta.via — действие выполнено ассистентом/по файлу (попадает в журнал вместе с источником). */
export type ActionMeta = { via?: "assistant"; source?: string };

export function toggleChecklistItem(c: Ctx, taskId: string, itemId: string, done: boolean, meta: ActionMeta = {}) {
  const { t } = requireTask(c, taskId);
  const item = one<{ id: string; text: string; done: number }>(c.db, "SELECT id, text, done FROM checklist_items WHERE id = ? AND task_id = ?", itemId, t.id);
  if (!item) fail("not_found", "err.not_found");
  if (!!item!.done === done) return;
  tx(c.db, () => {
    run(
      c.db,
      "UPDATE checklist_items SET done = ?, done_by = ?, done_at = ? WHERE id = ?",
      done, done ? c.userId : null, done ? nowIso(c) : null, itemId,
    );
    run(c.db, "UPDATE report_tasks SET updated_at = ? WHERE id = ?", nowIso(c), t.id);
    audit(c, { companyId: t.company_id, taskId: t.id, action: "task.checklist", details: { text: item!.text, done, ...meta } });
  });
}

export function addChecklistItem(c: Ctx, taskId: string, text: string) {
  const { t } = requireTask(c, taskId);
  const value = clean(text, 200);
  if (!value) fail("validation", "err.text_required");
  const pos = (one<{ p: number | null }>(c.db, "SELECT MAX(position) AS p FROM checklist_items WHERE task_id = ?", t.id)?.p ?? 0) + 1;
  tx(c.db, () => {
    run(c.db, "INSERT INTO checklist_items (id, task_id, position, text, auto_key) VALUES (?,?,?,?,?)", randomUUID(), t.id, pos, value, inferAutoKey(value));
    audit(c, { companyId: t.company_id, taskId: t.id, action: "task.checklist_added", details: { text: value } });
  });
}

export type StatusPayload = {
  waitingNote?: string;
  submittedOn?: string;
  submissionNote?: string;
  reference?: string;
  acceptedOn?: string;
  portalChecked?: boolean;
  evidenceNote?: string;
  reason?: string;
};

export function changeStatus(c: Ctx, taskId: string, to: TaskStatus, p: StatusPayload = {}, meta: ActionMeta = {}) {
  const { t } = requireTask(c, taskId);
  if (!(TASK_STATUSES as readonly string[]).includes(to)) fail("validation", "err.status_invalid");
  if (!TRANSITIONS[t.status].includes(to)) fail("conflict", "err.transition_not_allowed");
  const today = todayOf(c);
  const at = nowIso(c);
  const set: Row = { status: to, updated_at: at };
  const details: Row = { from: t.status, to, ...meta };
  let attempt = t.attempt;
  let evidence: Row | null = null;

  // Возврат в работу после отказа = новая попытка. Подтверждение прежней попытки к ней не относится.
  if (t.status === "rejected") {
    attempt = t.attempt + 1;
    Object.assign(set, { attempt, submitted_on: null, submission_note: null });
    details.attempt = attempt;
  }

  switch (to) {
    case "new":
      set.waiting_note = null;
      break;
    case "waiting_data": {
      const note = clean(p.waitingNote, 300);
      if (!note) fail("validation", "err.waiting_note_required");
      set.waiting_note = note;
      details.waitingNote = note;
      break;
    }
    case "ready": {
      const left = one<{ n: number }>(c.db, "SELECT COUNT(*) AS n FROM checklist_items WHERE task_id = ? AND done = 0", t.id)!.n;
      if (left > 0) fail("validation", "err.checklist_incomplete");
      set.waiting_note = null;
      break;
    }
    case "submitted": {
      if (!isIsoDate(p.submittedOn)) fail("validation", "err.submitted_on_required");
      if (p.submittedOn! > today) fail("validation", "err.date_in_future");
      Object.assign(set, { submitted_on: p.submittedOn, submission_note: clean(p.submissionNote, 300) || null, rejection_reason: null });
      details.submittedOn = p.submittedOn;
      break;
    }
    case "accepted": {
      const reference = clean(p.reference, 120);
      if (reference.length < 3) fail("validation", "err.reference_required");
      if (!isIsoDate(p.acceptedOn)) fail("validation", "err.accepted_on_required");
      if (p.acceptedOn! > today) fail("validation", "err.date_in_future");
      if (t.submitted_on && p.acceptedOn! < t.submitted_on) fail("validation", "err.accepted_before_submitted");
      if (p.portalChecked !== true) fail("validation", "err.portal_check_required");
      evidence = { reference, accepted_on: p.acceptedOn, note: clean(p.evidenceNote, 300) || null };
      Object.assign(details, { reference, acceptedOn: p.acceptedOn, attempt });
      break;
    }
    case "rejected": {
      const reason = clean(p.reason, 500);
      if (!reason) fail("validation", "err.reason_required");
      set.rejection_reason = reason;
      Object.assign(details, { reason, attempt });
      break;
    }
  }

  tx(c.db, () => {
    const cols = Object.keys(set);
    run(
      c.db,
      `UPDATE report_tasks SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`,
      ...(cols.map((k) => set[k]) as (string | number | null)[]),
      t.id,
    );
    if (evidence) {
      run(
        c.db,
        `INSERT INTO evidence (id, task_id, attempt, kind, reference, accepted_on, portal_checked, note, recorded_by, recorded_at)
         VALUES (?,?,?,'acceptance',?,?,1,?,?,?)`,
        randomUUID(), t.id, attempt, evidence.reference as string, evidence.accepted_on as string, evidence.note as string | null, c.userId, at,
      );
    }
    audit(c, { companyId: t.company_id, taskId: t.id, action: "task.status", details });
  });
}

export function reassignTask(c: Ctx, taskId: string, assigneeId: string | null) {
  requireManager(c);
  const { t, co } = requireTask(c, taskId);
  const id = clean(assigneeId, 60) || null;
  if (id) validateAssignee(c, co.id, id);
  if (id === t.assignee_id) return;
  tx(c.db, () => {
    run(c.db, "UPDATE report_tasks SET assignee_id = ?, updated_at = ? WHERE id = ?", id, nowIso(c), t.id);
    audit(c, { companyId: t.company_id, taskId: t.id, action: "task.assignee", details: { from: userName(c, t.assignee_id), to: userName(c, id) } });
  });
}

export function setInternalDue(c: Ctx, taskId: string, date: string) {
  const { t } = requireTask(c, taskId);
  if (!isIsoDate(date)) fail("validation", "err.internal_due_required");
  if (date === t.internal_due) return;
  tx(c.db, () => {
    run(c.db, "UPDATE report_tasks SET internal_due = ?, updated_at = ? WHERE id = ?", date, nowIso(c), t.id);
    audit(c, { companyId: t.company_id, taskId: t.id, action: "task.internal_due", details: { from: t.internal_due, to: date } });
  });
}

/** Бухгалтер вручную подтверждает официальный срок (когда правило его не выдаёт). */
export function confirmOfficialDueManually(c: Ctx, taskId: string, input: { date: string; sourceRef: string; checked: boolean }) {
  const { t } = requireTask(c, taskId);
  if (t.official_due) fail("conflict", "err.official_due_exists");
  if (!isIsoDate(input.date)) fail("validation", "err.date_invalid");
  const ref = clean(input.sourceRef, 300);
  if (!ref) fail("validation", "err.source_ref_required");
  if (input.checked !== true) fail("validation", "err.manual_due_check_required");
  tx(c.db, () => {
    run(
      c.db,
      "UPDATE report_tasks SET official_due = ?, official_due_source = 'manual', official_due_note = ?, updated_at = ? WHERE id = ?",
      input.date, ref, nowIso(c), t.id,
    );
    audit(c, { companyId: t.company_id, taskId: t.id, action: "task.official_due_manual", details: { date: input.date, sourceRef: ref } });
  });
}

/** Перепроверка после смены правила/профиля: применить актуальную версию или оставить прежний срок. */
export function resolveRecheck(c: Ctx, taskId: string, mode: "apply" | "keep") {
  const { t, co } = requireTask(c, taskId);
  if (!t.needs_recheck) fail("conflict", "err.no_recheck_needed");
  const at = nowIso(c);
  if (mode === "keep") {
    tx(c.db, () => {
      run(c.db, "UPDATE report_tasks SET needs_recheck = 0, recheck_note = NULL, updated_at = ? WHERE id = ?", at, t.id);
      audit(c, { companyId: t.company_id, taskId: t.id, action: "task.recheck_kept", details: { officialDue: t.official_due } });
    });
    return;
  }
  const oldRule = t.rule_version_id ? one<RuleVersion>(c.db, "SELECT * FROM rule_versions WHERE id = ?", t.rule_version_id) : undefined;
  const rule = oldRule ? currentRule(c, oldRule.rule_key) ?? null : null;
  const res = resolveOfficialDue(rule, co, parsePeriodCode(t.period_code)!);
  tx(c.db, () => {
    run(
      c.db,
      `UPDATE report_tasks SET rule_version_id = ?, official_due = ?, official_due_source = ?, official_due_note = NULL,
         needs_recheck = 0, recheck_note = NULL, updated_at = ? WHERE id = ?`,
      rule?.id ?? t.rule_version_id, res.date, res.date ? "rule" : null, at, t.id,
    );
    audit(c, {
      companyId: t.company_id,
      taskId: t.id,
      action: "task.recheck_applied",
      details: { from: t.official_due, to: res.date, rule: rule ? `${rule.rule_key} v${rule.version}` : null, missing: res.missing },
    });
  });
}

// ---------------------------------------------------------------- журнал и сводка

export function listRecentAudit(c: Ctx, limit = 15): AuditRow[] {
  const me = getMe(c);
  return parseAudit(
    all(
      c.db,
      `SELECT a.*, u.name AS actor_name, co.short_label AS company_label, t.form_label AS form_label
         FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
         LEFT JOIN companies co ON co.id = a.company_id LEFT JOIN report_tasks t ON t.id = a.task_id
        WHERE a.workspace_id = ?
          AND (? = 'manager' OR a.company_id IS NULL
               OR EXISTS (SELECT 1 FROM company_assignments x WHERE x.company_id = a.company_id AND x.user_id = ?))
        ORDER BY a.at DESC, a.rowid DESC LIMIT ?`,
      c.workspaceId,
      me.role,
      c.userId,
      limit,
    ),
  );
}

export function summarize(tasks: TaskView[], today: string) {
  const weekEnd = addDays(today, 7);
  const inWeek = (d: string | null) => !!d && d >= today && d <= weekEnd;
  const count = (p: (t: TaskView) => boolean) => tasks.filter(p).length;
  return {
    overdue: count((t) => t.overdue),
    week: count((t) => t.open && (inWeek(t.internal_due) || inWeek(t.official_due))),
    waiting: count((t) => t.status === "waiting_data"),
    unconfirmed: count((t) => t.status === "submitted"),
    recheck: count((t) => !!t.needs_recheck),
    accepted: count((t) => t.status === "accepted"),
    noOfficialDue: count((t) => t.open && !t.official_due),
  };
}

export function byAssignee(tasks: TaskView[]) {
  const map = new Map<string, { name: string; open: number; overdue: number; waiting: number; unconfirmed: number }>();
  for (const t of tasks) {
    if (t.status === "accepted") continue;
    const key = t.assignee_id ?? "";
    const row = map.get(key) ?? { name: t.assignee_name ?? "", open: 0, overdue: 0, waiting: 0, unconfirmed: 0 };
    row.open++;
    if (t.overdue) row.overdue++;
    if (t.status === "waiting_data") row.waiting++;
    if (t.status === "submitted") row.unconfirmed++;
    map.set(key, row);
  }
  return [...map.entries()].map(([id, v]) => ({ id, ...v }));
}

export type { MissingReason };
