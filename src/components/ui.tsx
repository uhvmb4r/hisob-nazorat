import type { TaskStatus } from "@/lib/domain";
import type { Translator } from "@/lib/i18n";
import type { AuditRow } from "@/lib/services";
import { formatDate, formatDateTime, formatPeriod } from "@/lib/time";

export function StatusBadge({ status, t }: { status: TaskStatus; t: Translator }) {
  return <span className={`badge st-${status}`}>{t(`status.${status}`)}</span>;
}

export function Flash({ sp, t }: { sp: Record<string, string | undefined>; t: Translator }) {
  if (sp.err) return <div className="flash flash-err" role="alert">{t(sp.err.startsWith("err.") ? sp.err : "err.unknown")}</div>;
  if (sp.ok) return <div className="flash flash-ok" role="status">{t("ok.saved")}</div>;
  return null;
}

export function Hidden({ values }: { values: Record<string, string> }) {
  return (
    <>
      {Object.entries(values).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
    </>
  );
}

const str = (v: unknown) => (v == null ? "" : String(v));

/** Человекочитаемая суть изменения из журнала; действия по подсказке ассистента помечены источником. */
export function auditText(a: AuditRow, t: Translator): string {
  const d = a.details as Record<string, unknown>;
  const text = auditCore(a, t);
  if (d.via !== "assistant") return text;
  return `${text} ${d.source ? t("audit.via.file", { file: str(d.source) }) : t("audit.via")}`;
}

function auditCore(a: AuditRow, t: Translator): string {
  const d = a.details as Record<string, unknown>;
  const date = (v: unknown) => (v ? formatDate(String(v)) : t("due.needsCheck"));
  switch (a.action) {
    case "company.created":
      return t("audit.company.created", { name: str(d.name) });
    case "company.profile":
      return t("audit.company.profile", {
        from: `${t(`profile.${str(d.from)}`)} (${t(d.verifiedFrom ? "profile.verified" : "profile.unverified")})`,
        to: `${t(`profile.${str(d.to)}`)} (${t(d.verifiedTo ? "profile.verified" : "profile.unverified")})`,
      });
    case "company.assigned":
      return t("audit.company.assigned", { user: str(d.user) });
    case "company.unassigned":
      return t("audit.company.unassigned", { user: str(d.user) });
    case "task.created":
      return `${t("audit.task.created", { form: str(d.form), period: formatPeriod(str(d.period), t.lang) })}; ${
        d.officialDue ? t("audit.task.created.due", { rule: str(d.rule), date: date(d.officialDue) }) : t("audit.task.created.nodue")
      }`;
    case "task.status": {
      const parts = [t("audit.task.status", { from: t(`status.${str(d.from)}`), to: t(`status.${str(d.to)}`) })];
      if (d.waitingNote) parts.push(t("audit.d.waiting", { v: str(d.waitingNote) }));
      if (d.submittedOn) parts.push(t("audit.d.submittedOn", { v: date(d.submittedOn) }));
      if (d.reference) parts.push(t("audit.d.reference", { v: str(d.reference), date: date(d.acceptedOn) }));
      if (d.reason) parts.push(t("audit.d.reason", { v: str(d.reason) }));
      if (d.attempt) parts.push(t("audit.d.attempt", { v: str(d.attempt) }));
      return parts.join("; ");
    }
    case "task.checklist":
      return t(d.done ? "audit.task.checklist.on" : "audit.task.checklist.off", { text: str(d.text) });
    case "task.checklist_added":
      return t("audit.task.checklist_added", { text: str(d.text) });
    case "task.assignee":
      return t("audit.task.assignee", { from: str(d.from) || "—", to: str(d.to) || "—" });
    case "task.internal_due":
      return t("audit.task.internal_due", { from: date(d.from), to: date(d.to) });
    case "task.official_due_manual":
      return t("audit.task.official_due_manual", { date: date(d.date), ref: str(d.sourceRef) });
    case "task.recheck_flagged":
      return d.cause === "rule_updated"
        ? t("audit.task.recheck_flagged.rule", { ruleKey: str(d.ruleKey), version: str(d.version) })
        : t("audit.task.recheck_flagged.profile");
    case "task.recheck_applied":
      return t("audit.task.recheck_applied", { rule: str(d.rule) || "—", from: date(d.from), to: date(d.to) });
    case "task.recheck_kept":
      return t("audit.task.recheck_kept", { due: date(d.officialDue) });
    case "rule.published":
      return t("audit.rule.published", {
        ruleKey: str(d.ruleKey),
        version: str(d.version),
        state: t(d.verified ? "rules.verified" : "rules.unverified"),
      });
    case "task.data_requested":
      return t(d.reminder ? "audit.task.reminder" : "audit.task.data_requested");
    case "import.uploaded":
      return t("audit.import.uploaded", { file: str(d.file), rows: str(d.rows) });
    case "import.processed":
      return t("audit.import.processed", { file: str(d.file), matched: str(d.matched), ticked: str(d.ticked), proposals: str(d.proposals) });
    case "telegram.code":
    case "telegram.linked":
    case "telegram.unlinked":
      return t(`audit.${a.action}`);
    default:
      return t("audit.unknown", { action: a.action });
  }
}

export function AuditList({ rows, t, showContext }: { rows: AuditRow[]; t: Translator; showContext?: boolean }) {
  if (!rows.length) return <p className="muted">{t("audit.empty")}</p>;
  return (
    <ol className="audit">
      {rows.map((a) => (
        <li key={a.id}>
          <div className="audit-meta">
            <time dateTime={a.at}>{formatDateTime(a.at)}</time> · <strong>{a.actor_name}</strong>
            {showContext && (a.company_label || a.form_label) ? (
              <>
                {" "}
                · {a.task_id ? <a href={`/tasks/${a.task_id}`}>{[a.company_label, a.form_label].filter(Boolean).join(" / ")}</a> : a.company_label}
              </>
            ) : null}
          </div>
          <div>{auditText(a, t)}</div>
        </li>
      ))}
    </ol>
  );
}
