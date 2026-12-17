import { addDays, type Period } from "./time";

export const TASK_STATUSES = ["new", "waiting_data", "ready", "submitted", "accepted", "rejected"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Role = "manager" | "accountant";

/**
 * Разрешённые переходы. «Просрочено» — не статус, а вычисляемый признак.
 * Из «Отклонено» задача возвращается в работу; при этом начинается новая попытка,
 * и подтверждение прежней попытки к ней не относится.
 */
export const TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  new: ["waiting_data", "ready"],
  waiting_data: ["ready", "new"],
  ready: ["submitted", "waiting_data"],
  submitted: ["accepted", "rejected"],
  accepted: ["rejected"],
  rejected: ["waiting_data", "ready"],
};

/** Статусы, при которых срок подачи уже не «горит». */
export const DEADLINE_MET: TaskStatus[] = ["submitted", "accepted"];

/** Вымышленные налоговые профили для демо. "unknown" — профиль не установлен. */
export const TAX_PROFILES = ["unknown", "DEMO-A", "DEMO-B"] as const;
export type TaxProfile = (typeof TAX_PROFILES)[number];

/** Подтверждённые точки входа (из исходного задания). Других ссылок на госпорталы не предлагаем. */
export const LINKS = {
  lexEso: "https://lex.uz/ru/docs/6749969",
  hisobot: "https://hisobot.gov.uz/ru/",
  soliqMy3News: "https://gov.uz/ru/soliq/news/view/172890",
  ecpService: "https://my.gov.uz/ru/service/1091",
} as const;

/** Официальные порталы, на которые может вести кнопка «Открыть портал». */
export const OFFICIAL_PORTALS: Record<string, string> = {
  hisobot: LINKS.hisobot,
};

export class AppError extends Error {
  constructor(
    public code: "not_found" | "forbidden" | "validation" | "conflict",
    public key: string,
  ) {
    super(`${code}: ${key}`);
  }
}

export type RuleVersion = {
  id: string;
  workspace_id: string;
  rule_key: string;
  version: number;
  title: string;
  form_code: string;
  applies_to_profile: string;
  period_type: "month" | "quarter";
  deadline_days_after_period_end: number;
  holiday_shift_policy: string | null;
  source_url: string;
  source_ref: string;
  portal_key: string | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: "verified" | "unverified";
  verified_by: string | null;
  verified_at: string | null;
  verification_note: string | null;
  is_fictional: number;
  superseded_by: string | null;
  created_by: string;
  created_at: string;
};

export type MissingReason =
  | "no_rule"
  | "rule_unverified"
  | "holiday_policy_missing"
  | "profile_unknown"
  | "profile_unverified"
  | "profile_mismatch"
  | "period_mismatch"
  | "rule_not_effective";

export type DueResolution = { date: string | null; missing: MissingReason[] };

/**
 * Официальный срок выдаётся ТОЛЬКО если правило проверено, политика переноса указана,
 * профиль компании известен и подтверждён, правило применимо к профилю, типу и дате периода.
 * Иначе — null и перечень того, чего не хватает («Нужна проверка бухгалтером»).
 */
export function resolveOfficialDue(
  rule: RuleVersion | null | undefined,
  company: { tax_profile: string; profile_verified: number | boolean },
  period: Pick<Period, "type" | "end">,
): DueResolution {
  const missing: MissingReason[] = [];
  if (!rule) missing.push("no_rule");
  if (company.tax_profile === "unknown") missing.push("profile_unknown");
  else if (!company.profile_verified) missing.push("profile_unverified");
  if (rule) {
    if (rule.verification_status !== "verified") missing.push("rule_unverified");
    if (!rule.holiday_shift_policy) missing.push("holiday_policy_missing");
    if (company.tax_profile !== "unknown" && rule.applies_to_profile !== company.tax_profile) missing.push("profile_mismatch");
    if (rule.period_type !== period.type) missing.push("period_mismatch");
    if (period.end < rule.effective_from || (rule.effective_to && period.end > rule.effective_to)) missing.push("rule_not_effective");
  }
  if (missing.length || !rule) return { date: null, missing };
  return { date: addDays(period.end, rule.deadline_days_after_period_end), missing };
}

/** Ключи пунктов чек-листа, которые ассистент может отметить по данным из 1С. */
export const AUTO_KEYS = ["bank_statement", "primary_docs", "reconciled", "report_prepared", "period_closed"] as const;
export type AutoKey = (typeof AUTO_KEYS)[number];

export function inferAutoKey(text: string): AutoKey | null {
  const t = text.toLowerCase();
  if (/выписк|koʻchirma|ko'chirma|ko‘chirma|kochirma|bank statement/.test(t)) return "bank_statement";
  if (/первичн|birlamchi|primary/.test(t)) return "primary_docs";
  if (/сверен|сверк|solishtir|reconcil/.test(t)) return "reconciled";
  if (/отч[её]т подготовлен|hisobot tayyorlandi|report prepared/.test(t)) return "report_prepared";
  if (/период закрыт|закрыт период|davr yopil|period closed/.test(t)) return "period_closed";
  return null;
}
