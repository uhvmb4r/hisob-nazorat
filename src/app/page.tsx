import Link from "next/link";
import { ASSISTANT_INTENTS, LocalAssistant, buildFacts, type AssistantIntent } from "@/lib/assistant";
import { AuditList, Flash, StatusBadge } from "@/components/ui";
import { getT, requireCtx } from "@/lib/server";
import * as s from "@/lib/services";
import { assistantCounts } from "@/lib/assistant/work";
import { formatDate, formatPeriod } from "@/lib/time";

type SP = Record<string, string | undefined>;

export default async function QueuePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { ctx, me } = await requireCtx();
  const t = await getT();
  const today = s.todayOf(ctx);
  const view = (s.QUEUE_VIEWS as string[]).includes(sp.view ?? "") ? (sp.view as s.QueueView) : "open";

  const allTasks = s.listTasks(ctx, { view: "all" });
  const tasks = s.listTasks(ctx, { view, companyId: sp.company || undefined, assigneeId: sp.assignee || undefined });
  const sum = s.summarize(allTasks, today);
  const companies = s.listCompanies(ctx);
  const members = s.listMembers(ctx);
  const recent = s.listRecentAudit(ctx, 8);
  const work = assistantCounts(ctx);
  const workTotal = work.official + work.safe + work.requests + work.review;

  const href = (patch: SP) => {
    const q = new URLSearchParams();
    const merged = { view, company: sp.company, assignee: sp.assignee, ask: sp.ask, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "view" && v === "open")) q.set(k, v);
    const str = q.toString();
    return str ? `/?${str}` : "/";
  };

  // Ассистент: локальный адаптер, только разрешённые поля
  let answer = null as Awaited<ReturnType<LocalAssistant["answer"]>> | null;
  let refToTask: Record<string, string> = {};
  let aliasToCompany: Record<string, string> = {};
  if (ASSISTANT_INTENTS.includes(sp.ask as AssistantIntent)) {
    const built = buildFacts(allTasks.filter((x) => x.status !== "accepted"), today, { includeFreeText: true });
    refToTask = built.refToTask;
    aliasToCompany = built.aliasToCompany;
    answer = await new LocalAssistant().answer(sp.ask as AssistantIntent, built.facts, t);
  }
  const companyLabel = (id: string) => companies.find((c) => c.id === id)?.short_label ?? "";
  const tasksById = new Map(allTasks.map((x) => [x.id, x]));

  const tiles: { view: s.QueueView; n: number; tone: string }[] = [
    { view: "overdue", n: sum.overdue, tone: "danger" },
    { view: "week", n: sum.week, tone: "warn" },
    { view: "waiting", n: sum.waiting, tone: "warn" },
    { view: "unconfirmed", n: sum.unconfirmed, tone: "info" },
    { view: "recheck", n: sum.recheck, tone: "info" },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("queue.title")}</h1>
          <p className="lead">{t("queue.question")}</p>
        </div>
        <p className="muted small">{t("queue.today", { date: formatDate(today) })} · Asia/Tashkent</p>
      </div>
      <Flash sp={sp} t={t} />

      <div className="tiles">
        {tiles.map((x) => (
          <Link key={x.view} href={href({ view: x.view })} className={`tile tone-${x.tone} ${view === x.view ? "on" : ""} ${x.n === 0 ? "zero" : ""}`}>
            <span className="tile-n">{x.n}</span>
            <span className="tile-l">{t(`view.${x.view}`)}</span>
          </Link>
        ))}
      </div>

      <div className="grid-main">
        <section className="card">
          <div className="toolbar">
            <div className="tabs" role="tablist">
              {s.QUEUE_VIEWS.map((v) => (
                <Link key={v} href={href({ view: v })} className={view === v ? "on" : undefined} role="tab" aria-selected={view === v}>
                  {t(`view.${v}`)}
                </Link>
              ))}
            </div>
            <form className="filters" method="get" action="/">
              {view !== "open" && <input type="hidden" name="view" value={view} />}
              <label>
                <span>{t("filter.company")}</span>
                <select name="company" defaultValue={sp.company ?? ""}>
                  <option value="">{t("common.all")}</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.short_label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t("filter.assignee")}</span>
                <select name="assignee" defaultValue={sp.assignee ?? ""}>
                  <option value="">{t("common.all")}</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn-secondary">{t("common.show")}</button>
              {(sp.company || sp.assignee) && (
                <Link href={href({ company: undefined, assignee: undefined })} className="link-small">
                  {t("common.reset")}
                </Link>
              )}
            </form>
          </div>

          {tasks.length === 0 ? (
            <p className="empty">{t("queue.empty")}</p>
          ) : (
            <div className="table-wrap">
              <table className="queue">
                <thead>
                  <tr>
                    <th>{t("col.company")}</th>
                    <th>{t("col.status")}</th>
                    <th>{t("col.dues")}</th>
                    <th className="col-flags">{t("col.flags")}</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((x) => (
                    <tr key={x.id} className={x.overdue ? "row-overdue" : undefined}>
                      <td>
                        <Link href={`/tasks/${x.id}`} className="strong-link">
                          {x.company_label}
                        </Link>
                        <div>
                          <Link href={`/tasks/${x.id}`}>{x.form_label}</Link> <span className="muted small">· {formatPeriod(x.period_code, t.lang)}</span>
                        </div>
                        <div className="muted small">{x.assignee_name ?? <span className="chip chip-warn">{t("flag.noAssignee")}</span>}</div>
                      </td>
                      <td>
                        <StatusBadge status={x.status} t={t} />
                        {x.checklist_total > 0 && (
                          <div className="muted small">
                            {t("col.checklist")}: {t("checklist.progress", { done: x.checklist_done, total: x.checklist_total })}
                          </div>
                        )}
                      </td>
                      <td className="dues">
                        <div>
                          <span className="due-k">{t("due.official")}</span>
                          {x.official_due ? (
                            <span className={x.overdue && x.official_due ? "late" : undefined}>{formatDate(x.official_due)}</span>
                          ) : (
                            <span className="needs-check" title={x.official_missing.map((m) => t(`missing.${m}`)).join("; ")}>
                              {t("due.needsCheck")}
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="due-k">{t("due.internal")}</span>
                          <span className={x.internal_late ? "late" : undefined}>{formatDate(x.internal_due)}</span>
                        </div>
                      </td>
                      <td>
                        <div className="flags">
                          {x.overdue && <span className="chip chip-danger">{t("flag.overdue", { n: -x.days_left })}</span>}
                          {!x.overdue && x.open && x.days_left === 0 && <span className="chip chip-warn">{t("flag.dueToday")}</span>}
                          {!x.overdue && x.open && x.days_left > 0 && x.days_left <= 7 && (
                            <span className="chip">{t("flag.dueIn", { n: x.days_left })}</span>
                          )}
                          {!x.overdue && x.internal_late && <span className="chip chip-warn">{t("flag.internalLate")}</span>}
                          {x.status === "waiting_data" && x.waiting_note && (
                            <span className="chip chip-warn">{t("flag.waiting", { note: x.waiting_note })}</span>
                          )}
                          {x.status === "rejected" && x.rejection_reason && (
                            <span className="chip chip-danger">{t("flag.rejected", { reason: x.rejection_reason })}</span>
                          )}
                          {!!x.needs_recheck && <span className="chip chip-info">{t("flag.recheck")}</span>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="side">
          <section className="card assistant-work">
            <h2>{t("asst.title")}</h2>
            {workTotal ? (
              <ul className="small work-list">
                {work.official > 0 && <li>{t("asst.q.official")} <strong>{work.official}</strong></li>}
                {work.safe > 0 && <li>{t("asst.q.safe")} <strong>{work.safe}</strong></li>}
                {work.requests > 0 && <li>{t("asst.q.requests")} <strong>{work.requests}</strong></li>}
                {work.review > 0 && <li>{t("asst.q.review")} <strong>{work.review}</strong></li>}
              </ul>
            ) : (
              <p className="muted small">{t("asst.q.none")}</p>
            )}
            <div className="row-form">
              <Link href="/assistant" className="btn-primary">{t("asst.q.open")}</Link>
              <Link href="/imports" className="btn-secondary">{t("asst.q.import")}</Link>
            </div>
          </section>
          <section className="card assistant">
            <h2>
              {t("assistant.title")} <span className="tag">{t("assistant.badge")}</span>
            </h2>
            <p className="muted small">{t("assistant.hint")}</p>
            <div className="ask">
              {ASSISTANT_INTENTS.map((i) => (
                <Link key={i} href={href({ ask: i })} className={sp.ask === i ? "on" : undefined}>
                  {t(`assistant.ask.${i}`)}
                </Link>
              ))}
            </div>
            {answer && (
              <div className="answer">
                <p>
                  <strong>{answer.summary}</strong>
                </p>
                {answer.items.length > 0 && (
                  <ul>
                    {answer.items.map((it) => {
                      const task = tasksById.get(refToTask[it.ref]);
                      return (
                        <li key={it.ref}>
                          <Link href={`/tasks/${refToTask[it.ref]}`} className="strong-link">
                            {task?.company_label}
                          </Link>{" "}
                          — {it.text}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {answer.drafts.map((d) => (
                  <div key={d.ref} className="draft">
                    <div className="muted small">
                      <Link href={`/tasks/${refToTask[d.ref]}`}>{companyLabel(aliasToCompany[d.companyAlias])}</Link>
                    </div>
                    <textarea readOnly rows={4} defaultValue={d.text} aria-label="draft" />
                  </div>
                ))}
                <p className="muted small">{answer.caveat}</p>
                <Link href={href({ ask: undefined })} className="link-small">
                  {t("assistant.close")}
                </Link>
              </div>
            )}
          </section>

          {me.role === "manager" && (
            <section className="card">
              <h2>{t("queue.byAssignee")}</h2>
              <table className="mini">
                <thead>
                  <tr>
                    <th />
                    <th>{t("col.open")}</th>
                    <th>{t("col.overdue")}</th>
                    <th>{t("col.waiting")}</th>
                    <th>{t("col.unconfirmed")}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.byAssignee(allTasks).map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.id ? <Link href={href({ assignee: r.id, view: "open" })}>{r.name}</Link> : <em>{t("queue.unassigned")}</em>}
                      </td>
                      <td>{r.open}</td>
                      <td className={r.overdue ? "late" : undefined}>{r.overdue}</td>
                      <td>{r.waiting}</td>
                      <td>{r.unconfirmed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="card">
            <h2>{t("queue.recent")}</h2>
            <AuditList rows={recent} t={t} showContext />
          </section>
        </aside>
      </div>
    </div>
  );
}
