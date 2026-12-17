import Link from "next/link";
import type { Proposal, Suggestion } from "@/lib/assistant/work";
import type { Translator } from "@/lib/i18n";
import type { TaskView } from "@/lib/services";
import { formatDate, formatPeriod } from "@/lib/time";
import { applyProposalAction, applySuggestionAction, dismissProposalAction } from "@/app/actions";
import { Hidden, StatusBadge } from "./ui";

/** Черновик письма клиенту. Ассистент ничего не отправляет — текст копирует бухгалтер. */
export function clientDraft(t: Translator, task: TaskView, missing: string[], reminder = false): string {
  const items = missing.length ? missing.map((k) => `— ${t(`draft.item.${k}`)}`).join("\n") : `— ${task.waiting_note ?? ""}`;
  return t(reminder ? "draft.reminder" : "draft.request", {
    company: task.company_name,
    period: formatPeriod(task.period_code, t.lang),
    form: task.form_label,
    items,
  });
}

function TaskLine({ task, t, showTask }: { task: TaskView; t: Translator; showTask: boolean }) {
  if (!showTask) return null;
  return (
    <div className="prop-task">
      <Link href={`/tasks/${task.id}`} className="strong-link">
        {task.company_label} · {task.form_label} · {formatPeriod(task.period_code, t.lang)}
      </Link>{" "}
      <StatusBadge status={task.status} t={t} />
      {task.assignee_name && <span className="muted small"> · {task.assignee_name}</span>}
    </div>
  );
}

export function ProposalCard({ p, t, back, today, showTask = true }: { p: Proposal; t: Translator; back: string; today: string; showTask?: boolean }) {
  const pl = p.payload as Record<string, string | null | undefined>;
  const hidden = { back, id: p.id };
  const from = p.file_name ? t("prop.fromFile", { file: p.file_name }) : t("prop.fromAssistant");
  const date = pl.date ?? today;
  return (
    <div className={`prop prop-${p.kind}`}>
      <TaskLine task={p.task} t={t} showTask={showTask} />
      <div className="prop-head">
        <strong>{t(`prop.${p.kind}`)}</strong>
        <span className="muted small">{from}</span>
      </div>
      {p.kind === "request_data" ? (
        <>
          <p className="small">{t("prop.request_data.hint")}</p>
          <div className="draft">
            <textarea readOnly rows={6} defaultValue={clientDraft(t, p.task, (pl.missing as unknown as string[]) ?? [])} aria-label={t("prop.draft")} />
          </div>
          <div className="row-form">
            <form action={applyProposalAction}>
              <Hidden values={hidden} />
              <button className="btn-primary">{t("prop.request_data.apply")}</button>
            </form>
            <form action={dismissProposalAction}>
              <Hidden values={hidden} />
              <button className="btn-ghost">{t("prop.dismiss")}</button>
            </form>
          </div>
        </>
      ) : (
        <>
          <dl className="kv prop-kv">
            {pl.statusText && (
              <>
                <dt>{t("prop.portalStatus")}</dt>
                <dd>«{pl.statusText}»</dd>
              </>
            )}
            {pl.reference && (
              <>
                <dt>{t("prop.reference")}</dt>
                <dd>{pl.reference}</dd>
              </>
            )}
            {pl.date && (
              <>
                <dt>{t("prop.date")}</dt>
                <dd>{formatDate(pl.date)}</dd>
              </>
            )}
          </dl>
          {p.task.status !== "submitted" && p.kind !== "mark_rejected" && (
            <p className="muted small">{t("prop.pathHint", { status: t(`status.${p.task.status}`) })}</p>
          )}
          <form action={applyProposalAction} className="stack prop-form">
            <Hidden values={hidden} />
            <label>
              <span>{t(p.kind === "confirm_accepted" ? "prop.acceptedOn" : p.kind === "mark_submitted" ? "prop.submittedOn" : "prop.date")}</span>
              <input type="date" name="date" defaultValue={date} max={today} required />
            </label>
            {p.kind === "confirm_accepted" && (
              <>
                <label>
                  <span>{t("prop.reference")}</span>
                  <input name="reference" defaultValue={pl.reference ?? ""} required minLength={3} maxLength={120} />
                </label>
                <label className="check check-strong">
                  <input type="checkbox" name="portalChecked" required />
                  {t("prop.portalChecked")}
                </label>
              </>
            )}
            {p.kind === "mark_rejected" && (
              <label>
                <span>{t("prop.reason")}</span>
                <textarea name="reason" rows={2} defaultValue={pl.reason ?? ""} required maxLength={500} />
              </label>
            )}
            <div className="row-form">
              <button className="btn-primary">{t(`prop.${p.kind}.apply`)}</button>
            </div>
          </form>
          <form action={dismissProposalAction}>
            <Hidden values={hidden} />
            <button className="btn-ghost small">{t("prop.dismiss")}</button>
          </form>
        </>
      )}
    </div>
  );
}

export function SuggestionCard({ s, t, back, showTask = true }: { s: Suggestion; t: Translator; back: string; showTask?: boolean }) {
  const hidden = { back, kind: s.kind, taskId: s.task.id };
  return (
    <div className={`prop prop-${s.kind}`}>
      <TaskLine task={s.task} t={t} showTask={showTask} />
      <div className="prop-head">
        <strong>{t(`sug.${s.kind}`, { name: s.assignTo?.name ?? "", n: s.days ?? 0 })}</strong>
      </div>
      <p className="small muted">{t(`sug.${s.kind}.hint`, { n: s.days ?? 0 })}</p>
      {s.kind === "remind" && (
        <div className="draft">
          <textarea readOnly rows={5} defaultValue={clientDraft(t, s.task, [], true)} aria-label={t("prop.draft")} />
        </div>
      )}
      {s.kind === "set_ready" || s.kind === "assign" || s.kind === "remind" ? (
        <form action={applySuggestionAction}>
          <Hidden values={hidden} />
          <button className="btn-secondary">{t(`sug.${s.kind}.apply`)}</button>
        </form>
      ) : (
        <Link href={`/tasks/${s.task.id}`} className="btn-secondary">
          {t(`sug.${s.kind}.apply`)}
        </Link>
      )}
    </div>
  );
}
