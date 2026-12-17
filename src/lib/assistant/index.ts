/**
 * Необязательный модуль «Ассистент».
 *
 * Принципы (из задания):
 *  - Демо и основной цикл работают без внешней модели. По умолчанию — LocalAssistant (детерминированный).
 *  - Ассистент получает только РАЗРЕШЁННЫЕ поля (AllowedTaskFact), собранные явным белым списком.
 *    Компании передаются псевдонимами (C1, C2…); таблица псевдонимов остаётся на сервере.
 *  - У ассистента нет инструментов для смены статусов, подписи, отправки или оплаты.
 *  - Даты и статусы берутся из приложения; если официального срока нет — ответ «нужно проверить» + чего не хватает.
 *
 * Будущий адаптер Claude (не реализован): реализует тот же интерфейс, external = true,
 * вызывается только с buildFacts(..., { includeFreeText: false }) и только с публичными выдержками норм.
 */
import type { MissingReason, TaskStatus } from "../domain";
import type { Translator } from "../i18n";
import type { TaskView } from "../services";
import { addDays, formatDate, formatPeriod } from "../time";

export type AssistantIntent = "week_risk" | "data_requests" | "deadline_gaps";
export const ASSISTANT_INTENTS: AssistantIntent[] = ["week_risk", "data_requests", "deadline_gaps"];

export type AllowedTaskFact = {
  ref: string; // T1, T2… (не id из БД)
  companyAlias: string; // C1, C2…
  form: string;
  periodCode: string;
  status: TaskStatus;
  officialDue: string | null;
  officialDueMissing: MissingReason[];
  internalDue: string;
  overdue: boolean;
  daysLeft: number;
  assignee: string | null;
  needsRecheck: boolean;
  /** Свободный текст бухгалтера. Только для локального адаптера. */
  waitingFor?: string | null;
};

export type AssistantFacts = { today: string; tasks: AllowedTaskFact[] };

export type AssistantAnswer = {
  intent: AssistantIntent;
  summary: string;
  items: { ref: string; text: string }[];
  drafts: { companyAlias: string; ref: string; text: string }[];
  caveat: string;
};

export interface Assistant {
  readonly id: string;
  /** true — данные уходят за пределы сервера; такие адаптеры не получают свободный текст. */
  readonly external: boolean;
  answer(intent: AssistantIntent, facts: AssistantFacts, t: Translator): Promise<AssistantAnswer>;
}

/** Белый список полей. Ничего, кроме перечисленного, в ассистент не передаётся. */
export function buildFacts(tasks: TaskView[], today: string, opts: { includeFreeText: boolean }) {
  const aliases = new Map<string, string>();
  const refs = new Map<string, string>();
  const facts: AllowedTaskFact[] = tasks.map((t, i) => {
    if (!aliases.has(t.company_id)) aliases.set(t.company_id, `C${aliases.size + 1}`);
    const ref = `T${i + 1}`;
    refs.set(ref, t.id);
    const fact: AllowedTaskFact = {
      ref,
      companyAlias: aliases.get(t.company_id)!,
      form: t.form_label,
      periodCode: t.period_code,
      status: t.status,
      officialDue: t.official_due,
      officialDueMissing: t.official_missing,
      internalDue: t.internal_due,
      overdue: t.overdue,
      daysLeft: t.days_left,
      assignee: t.assignee_name,
      needsRecheck: !!t.needs_recheck,
    };
    if (opts.includeFreeText) fact.waitingFor = t.waiting_note;
    return fact;
  });
  return {
    facts: { today, tasks: facts } satisfies AssistantFacts,
    /** Остаётся на сервере: псевдоним -> компания, ref -> задача. */
    aliasToCompany: Object.fromEntries([...aliases].map(([id, a]) => [a, id])),
    refToTask: Object.fromEntries(refs),
  };
}

const OPEN: TaskStatus[] = ["new", "waiting_data", "ready", "rejected"];

/** Локальный детерминированный адаптер: никаких сетевых вызовов. */
export class LocalAssistant implements Assistant {
  readonly id = "local";
  readonly external = false;

  async answer(intent: AssistantIntent, facts: AssistantFacts, t: Translator): Promise<AssistantAnswer> {
    const base = { intent, items: [] as AssistantAnswer["items"], drafts: [] as AssistantAnswer["drafts"], caveat: t("assistant.caveat") };
    const period = (f: AllowedTaskFact) => formatPeriod(f.periodCode, t.lang);
    const missing = (f: AllowedTaskFact) => f.officialDueMissing.map((m) => t(`missing.${m}`)).join("; ");

    if (intent === "week_risk") {
      const risky = facts.tasks
        .filter((f) => OPEN.includes(f.status) && (f.overdue || f.daysLeft <= 7 || f.internalDue <= addDays(facts.today, 7)))
        .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.daysLeft - b.daysLeft);
      if (!risky.length) return { ...base, summary: t("assistant.week.none") };
      return {
        ...base,
        summary: t("assistant.week.summary", {
          n: risky.length,
          overdue: risky.filter((f) => f.overdue).length,
          waiting: risky.filter((f) => f.status === "waiting_data").length,
        }),
        items: risky.map((f) => {
          const parts = [
            `${f.form} · ${period(f)} — ${t(`status.${f.status}`)}`,
            t("assistant.item.due", {
              date: formatDate(f.officialDue ?? f.internalDue),
              kind: t(f.officialDue ? "assistant.kind.official" : "assistant.kind.internal"),
            }),
            f.overdue ? t("assistant.item.overdue", { n: -f.daysLeft }) : t("assistant.item.left", { n: f.daysLeft }),
            f.assignee ? t("assistant.item.assignee", { name: f.assignee }) : t("assistant.item.noAssignee"),
          ];
          if (f.waitingFor) parts.push(t("assistant.item.waiting", { note: f.waitingFor }));
          if (!f.officialDue) parts.push(t("assistant.item.needsCheck", { missing: missing(f) }));
          if (f.needsRecheck) parts.push(t("assistant.item.recheck"));
          return { ref: f.ref, text: parts.join("; ") };
        }),
      };
    }

    if (intent === "data_requests") {
      const waiting = facts.tasks.filter((f) => f.status === "waiting_data");
      if (!waiting.length) return { ...base, summary: t("assistant.requests.none") };
      return {
        ...base,
        summary: t("assistant.requests.summary", { n: waiting.length }),
        drafts: waiting.map((f) => ({
          companyAlias: f.companyAlias,
          ref: f.ref,
          text: t("assistant.requests.draft", {
            form: f.form,
            period: period(f),
            what: f.waitingFor || t("assistant.requests.unknownWhat"),
            date: formatDate(f.internalDue),
          }),
        })),
      };
    }

    // deadline_gaps
    const gaps = facts.tasks.filter((f) => OPEN.includes(f.status) && !f.officialDue);
    if (!gaps.length) return { ...base, summary: t("assistant.gaps.none") };
    return {
      ...base,
      summary: t("assistant.gaps.summary", { n: gaps.length }),
      items: gaps.map((f) => ({
        ref: f.ref,
        text: `${f.form} · ${period(f)} — ${t("assistant.item.needsCheck", { missing: missing(f) })}`,
      })),
    };
  }
}

