import Link from "next/link";
import { notFound } from "next/navigation";
import { ProposalCard, SuggestionCard } from "@/components/assistant";
import { AuditList, Flash, Hidden, StatusBadge } from "@/components/ui";
import * as wk from "@/lib/assistant/work";
import { AppError, type TaskStatus } from "@/lib/domain";
import { getT, requireCtx } from "@/lib/server";
import * as s from "@/lib/services";
import { formatDate, formatDateTime, formatPeriod } from "@/lib/time";
import {
  addChecklistAction,
  changeStatusAction,
  internalDueAction,
  manualDueAction,
  reassignAction,
  recheckAction,
  toggleChecklistAction,
} from "../../actions";

export default async function TaskPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const { ctx } = await requireCtx();
  const t = await getT();

  let v: ReturnType<typeof s.getTask>;
  try {
    v = s.getTask(ctx, id); // проверка Workspace + назначения на сервере
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const { task, company, me } = v;
  const today = s.todayOf(ctx);
  const back = { back: `/tasks/${task.id}`, taskId: task.id };
  const nextAttempt = task.attempt + 1;
  const proposals = wk.listProposals(ctx, { taskId: task.id });
  const suggestions = wk.listSuggestions(ctx, { taskId: task.id });

  return (
    <div className="page">
      <p>
        <Link href="/" className="link-small">
          {t("task.back")}
        </Link>
      </p>
      <div className="page-head task-head">
        <div>
          <p className="muted">{company.name}</p>
          <h1>
            {task.form_label} · {formatPeriod(task.period_code, t.lang)}
          </h1>
          <div className="flags">
            <StatusBadge status={task.status} t={t} />
            <span className="chip">{t("task.attempt", { n: task.attempt })}</span>
            {task.overdue && <span className="chip chip-danger">{t("flag.overdue", { n: -task.days_left })}</span>}
            {!task.overdue && task.internal_late && <span className="chip chip-warn">{t("flag.internalLate")}</span>}
            {!!task.needs_recheck && <span className="chip chip-info">{t("flag.recheck")}</span>}
          </div>
        </div>
        <div className="portal-box">
          {v.portalUrl ? (
            <a href={v.portalUrl} target="_blank" rel="noopener noreferrer" className="btn-primary">
              {t("task.openPortal")}
            </a>
          ) : (
            <span className="needs-check">{t("task.portalNone")}</span>
          )}
          <p className="muted small">{t("task.portalHint")}</p>
        </div>
      </div>
      <Flash sp={sp} t={t} />

      {!!task.needs_recheck && (
        <section className="card callout callout-info">
          <h2>{t("task.recheck.title")}</h2>
          <p>{task.recheck_note === "profile_changed" ? t("task.recheck.profile") : t("task.recheck.rule")}</p>
          <div className="row-form">
            <form action={recheckAction}>
              <Hidden values={{ ...back, mode: "apply" }} />
              <button className="btn-primary">{t("task.recheck.apply")}</button>
            </form>
            <form action={recheckAction}>
              <Hidden values={{ ...back, mode: "keep" }} />
              <button className="btn-secondary">{t("task.recheck.keep")}</button>
            </form>
          </div>
        </section>
      )}

      {proposals.length + suggestions.length > 0 && (
        <section className="card assistant-box">
          <h2>
            {t("asst.onTask")} <span className="tag">{t("assistant.badge")}</span>
          </h2>
          <div className="props">
            {proposals.map((p) => (
              <ProposalCard key={p.id} p={p} t={t} back={back.back} today={today} showTask={false} />
            ))}
            {suggestions.map((x) => (
              <SuggestionCard key={x.kind} s={x} t={t} back={back.back} showTask={false} />
            ))}
          </div>
        </section>
      )}

      <div className="grid-main">
        <div className="col">
          <section className="card">
            <h2>{t("task.section.details")}</h2>
            <dl className="kv">
              <dt>{t("task.officialDue")}</dt>
              <dd>
                {task.official_due ? (
                  <>
                    <strong>{formatDate(task.official_due)}</strong>{" "}
                    <span className="muted small">
                      {task.official_due_source === "manual"
                        ? t("task.dueManual", { note: task.official_due_note ?? "" })
                        : t("task.dueByRule", { rule: v.rule ? `${v.rule.rule_key} v${v.rule.version}` : "" })}
                    </span>
                  </>
                ) : (
                  <div className="callout callout-warn">
                    <strong>{t("task.missingTitle")}</strong>
                    <p className="small">{t("task.missingHint")}</p>
                    <ul className="small">
                      {(v.resolution?.missing ?? []).map((m) => (
                        <li key={m}>{t(`missing.${m}`)}</li>
                      ))}
                    </ul>
                    <details>
                      <summary>{t("task.manualDue.title")}</summary>
                      <form action={manualDueAction} className="stack">
                        <Hidden values={back} />
                        <label>
                          <span>{t("field.date")}</span>
                          <input type="date" name="date" required />
                        </label>
                        <label>
                          <span>{t("field.sourceRef")}</span>
                          <input name="sourceRef" required maxLength={300} />
                        </label>
                        <label className="check">
                          <input type="checkbox" name="checked" required />
                          {t("field.manualCheck")}
                        </label>
                        <button className="btn-secondary">{t("task.manualDue.submit")}</button>
                      </form>
                    </details>
                  </div>
                )}
              </dd>

              <dt>{t("task.internalDue")}</dt>
              <dd>
                <span className={task.internal_late ? "late" : undefined}>{formatDate(task.internal_due)}</span>
                <details className="inline-details">
                  <summary>{t("task.changeInternalDue")}</summary>
                  <form action={internalDueAction} className="row-form">
                    <Hidden values={back} />
                    <input type="date" name="internalDue" defaultValue={task.internal_due} required />
                    <button className="btn-secondary">{t("common.save")}</button>
                  </form>
                </details>
              </dd>

              <dt>{t("task.assignee")}</dt>
              <dd>
                {task.assignee_name ?? <span className="chip chip-warn">{t("flag.noAssignee")}</span>}
                {me.role === "manager" && (
                  <details className="inline-details">
                    <summary>{t("task.reassign")}</summary>
                    <form action={reassignAction} className="row-form">
                      <Hidden values={back} />
                      <select name="assigneeId" defaultValue={task.assignee_id ?? ""}>
                        <option value="">{t("field.noAssignee")}</option>
                        {v.assignable.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({t(`role.${u.role}`)})
                          </option>
                        ))}
                      </select>
                      <button className="btn-secondary">{t("common.save")}</button>
                    </form>
                  </details>
                )}
              </dd>

              <dt>{t("task.rule")}</dt>
              <dd>
                {v.rule ? (
                  <>
                    <Link href="/rules">
                      {v.rule.rule_key} v{v.rule.version}
                    </Link>{" "}
                    — {v.rule.title}{" "}
                    <span className={`tag ${v.rule.verification_status === "verified" ? "tag-ok" : "tag-warn"}`}>
                      {t(v.rule.verification_status === "verified" ? "rules.verified" : "rules.unverified")}
                    </span>{" "}
                    <span className="tag">{t("rules.fictional")}</span>
                    {v.latestRule && v.latestRule.id !== v.rule.id && (
                      <div className="muted small">{t("task.ruleOutdated", { v: v.latestRule.version })}</div>
                    )}
                  </>
                ) : (
                  t("task.ruleNone")
                )}
              </dd>

              <dt>{t("task.source")}</dt>
              <dd>
                {task.source_url ? (
                  <a href={task.source_url} target="_blank" rel="noopener noreferrer">
                    {task.source_url}
                  </a>
                ) : (
                  <span className="muted">{t("task.sourceNone")}</span>
                )}
                {v.rule?.source_ref && <div className="muted small">{v.rule.source_ref}</div>}
              </dd>

              {task.waiting_note && (
                <>
                  <dt>{t("task.waitingNote")}</dt>
                  <dd className="warn-text">{task.waiting_note}</dd>
                </>
              )}
              {task.submitted_on && (
                <>
                  <dt>{t("task.submittedOn")}</dt>
                  <dd>
                    {formatDate(task.submitted_on)}
                    {task.submission_note ? <span className="muted"> — {task.submission_note}</span> : null}
                  </dd>
                </>
              )}
              {task.rejection_reason && (
                <>
                  <dt>{t("task.rejectionReason")}</dt>
                  <dd className="danger-text">{task.rejection_reason}</dd>
                </>
              )}
            </dl>
          </section>

          <section className="card">
            <h2>
              {t("task.section.checklist")}{" "}
              <span className="muted small">
                {t("checklist.progress", { done: v.checklist.filter((c) => c.done).length, total: v.checklist.length })}
              </span>
            </h2>
            {v.checklist.length === 0 && <p className="muted">{t("checklist.empty")}</p>}
            <ul className="checklist">
              {v.checklist.map((item) => (
                <li key={item.id} className={item.done ? "done" : undefined}>
                  <form action={toggleChecklistAction}>
                    <Hidden values={{ ...back, itemId: item.id, done: item.done ? "0" : "1" }} />
                    <button className="check-btn" aria-pressed={!!item.done} title={t(item.done ? "checklist.unmark" : "checklist.mark")}>
                      <span className="box" aria-hidden>
                        {item.done ? "✓" : ""}
                      </span>
                      <span className="text">{item.text}</span>
                    </button>
                  </form>
                  {item.done && item.done_at ? (
                    <span className="muted small">
                      {item.done_by_name}, {formatDateTime(item.done_at)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <form action={addChecklistAction} className="row-form">
              <Hidden values={back} />
              <input name="text" required maxLength={200} placeholder={t("checklist.add")} />
              <button className="btn-secondary">+</button>
            </form>
          </section>

          <section className="card">
            <h2>{t("task.section.actions")}</h2>
            {v.transitions.length === 0 && <p className="muted">{t("action.none")}</p>}
            {task.status === "rejected" && <p className="callout callout-info small">{t("action.hint.rework", { n: nextAttempt })}</p>}
            <div className="actions">
              {v.transitions.map((to) => (
                <StatusForm key={to} to={to} back={back} t={t} today={today} submittedOn={task.submitted_on} />
              ))}
            </div>
          </section>

          <section className="card">
            <h2>{t("task.section.evidence")}</h2>
            {v.evidence.length === 0 && <p className="muted">{t("evidence.empty")}</p>}
            <ul className="evidence">
              {v.evidence.map((e) => (
                <li key={e.id} className={e.current ? "current" : "stale"}>
                  <div className="flags">
                    <strong>{e.reference}</strong>
                    <span className="chip">{t("evidence.attempt", { n: e.attempt })}</span>
                    <span className={`chip ${e.current ? "chip-ok" : ""}`}>{t(e.current ? "evidence.current" : "evidence.stale")}</span>
                  </div>
                  <div className="small">
                    {t("evidence.acceptedOn", { date: formatDate(e.accepted_on) })} · {t("evidence.label")}
                  </div>
                  {e.note && <div className="small muted">{e.note}</div>}
                  <div className="small muted">{t("evidence.by", { name: e.recorded_by_name ?? "", at: formatDateTime(e.recorded_at) })}</div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className="side">
          <section className="card">
            <h2>{t("task.section.audit")}</h2>
            <AuditList rows={v.audit} t={t} />
          </section>
        </aside>
      </div>
    </div>
  );
}

function StatusForm({
  to,
  back,
  t,
  today,
  submittedOn,
}: {
  to: TaskStatus;
  back: Record<string, string>;
  t: Awaited<ReturnType<typeof getT>>;
  today: string;
  submittedOn: string | null;
}) {
  const hintKey = `action.hint.${to}`;
  const hint = t(hintKey) === hintKey ? null : t(hintKey);
  const simple = to === "new" || to === "ready";
  const primary = to === "ready" || to === "submitted" || to === "accepted";
  if (simple) {
    return (
      <form action={changeStatusAction} className="action-simple">
        <Hidden values={{ ...back, to }} />
        <button className={primary ? "btn-primary" : "btn-secondary"}>{t(`action.to.${to}`)}</button>
        {hint && <span className="muted small">{hint}</span>}
      </form>
    );
  }
  return (
    <details className={`action action-${to}`} open={to === "accepted" || to === "submitted"}>
      <summary>{t(`action.to.${to}`)}</summary>
      <form action={changeStatusAction} className="stack">
        <Hidden values={{ ...back, to }} />
        {hint && <p className="muted small">{hint}</p>}
        {to === "waiting_data" && (
          <label>
            <span>{t("field.waitingNote")}</span>
            <textarea name="waitingNote" required rows={2} maxLength={300} />
          </label>
        )}
        {to === "submitted" && (
          <>
            <label>
              <span>{t("field.submittedOn")}</span>
              <input type="date" name="submittedOn" required defaultValue={today} max={today} />
            </label>
            <label>
              <span>{t("field.submissionNote")}</span>
              <input name="submissionNote" maxLength={300} />
            </label>
          </>
        )}
        {to === "accepted" && (
          <>
            <label>
              <span>{t("field.reference")}</span>
              <input name="reference" required minLength={3} maxLength={120} />
            </label>
            <label>
              <span>{t("field.acceptedOn")}</span>
              <input type="date" name="acceptedOn" required defaultValue={today} min={submittedOn ?? undefined} max={today} />
            </label>
            <label>
              <span>{t("field.evidenceNote")}</span>
              <input name="evidenceNote" maxLength={300} />
            </label>
            <label className="check check-strong">
              <input type="checkbox" name="portalChecked" required />
              {t("field.portalChecked")}
            </label>
          </>
        )}
        {to === "rejected" && (
          <label>
            <span>{t("field.reason")}</span>
            <textarea name="reason" required rows={2} maxLength={500} />
          </label>
        )}
        <button className={primary ? "btn-primary" : to === "rejected" ? "btn-danger" : "btn-secondary"}>{t(`action.to.${to}`)}</button>
      </form>
    </details>
  );
}
