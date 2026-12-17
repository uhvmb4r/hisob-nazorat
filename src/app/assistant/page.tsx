import Link from "next/link";
import { ProposalCard, SuggestionCard } from "@/components/assistant";
import { AuditList, Flash, Hidden } from "@/components/ui";
import * as wk from "@/lib/assistant/work";
import { getT, requireCtx } from "@/lib/server";
import * as s from "@/lib/services";
import { applySafeSuggestionsAction } from "../actions";

export default async function AssistantPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx } = await requireCtx();
  const t = await getT();
  const today = s.todayOf(ctx);
  const proposals = wk.listProposals(ctx);
  const suggestions = wk.listSuggestions(ctx);
  const official = proposals.filter((p) => p.kind !== "request_data");
  const requests = proposals.filter((p) => p.kind === "request_data");
  const safe = suggestions.filter((x) => x.kind === "set_ready" || x.kind === "assign");
  const reminders = suggestions.filter((x) => x.kind === "remind");
  const review = suggestions.filter((x) => x.kind === "check_portal" || x.kind === "recheck");
  const done = s.listRecentAudit(ctx, 60).filter((a) => (a.details as Record<string, unknown>).via === "assistant").slice(0, 12);
  const back = "/assistant";
  const empty = !proposals.length && !suggestions.length;

  const tiles = [
    { id: "official", n: official.length, tone: "danger" },
    { id: "safe", n: safe.length, tone: "info" },
    { id: "requests", n: requests.length + reminders.length, tone: "warn" },
    { id: "review", n: review.length, tone: "info" },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("asst.title")}</h1>
          <p className="lead">{t("asst.lead")}</p>
        </div>
        <Link href="/imports" className="btn-primary">
          {t("asst.toImports")}
        </Link>
      </div>
      <Flash sp={sp} t={t} />

      <div className="tiles tiles-4">
        {tiles.map((x) => (
          <a key={x.id} href={`#sec-${x.id}`} className={`tile tone-${x.tone} ${x.n === 0 ? "zero" : ""}`}>
            <span className="tile-n">{x.n}</span>
            <span className="tile-l">{t(`asst.sec.${x.id}`)}</span>
          </a>
        ))}
      </div>

      <div className="grid-main">
        <div className="col">
          {empty && (
            <section className="card empty">
              <p>{t("asst.empty")}</p>
              <Link href="/imports">{t("asst.toImports")}</Link>
            </section>
          )}

          {official.length > 0 && (
            <section className="card" id="sec-official">
              <h2>{t("asst.sec.official")}</h2>
              <p className="muted small">{t("asst.sec.official.hint")}</p>
              <div className="props">
                {official.map((p) => (
                  <ProposalCard key={p.id} p={p} t={t} back={back} today={today} />
                ))}
              </div>
            </section>
          )}

          {safe.length > 0 && (
            <section className="card" id="sec-safe">
              <div className="sec-head">
                <h2>{t("asst.sec.safe")}</h2>
                <form action={applySafeSuggestionsAction}>
                  <Hidden values={{ back }} />
                  <button className="btn-primary">{t("asst.applyAll", { n: safe.length })}</button>
                </form>
              </div>
              <p className="muted small">{t("asst.sec.safe.hint")}</p>
              <div className="props">
                {safe.map((x) => (
                  <SuggestionCard key={`${x.kind}-${x.task.id}`} s={x} t={t} back={back} />
                ))}
              </div>
            </section>
          )}

          {requests.length + reminders.length > 0 && (
            <section className="card" id="sec-requests">
              <h2>{t("asst.sec.requests")}</h2>
              <p className="muted small">{t("asst.sec.requests.hint")}</p>
              <div className="props">
                {requests.map((p) => (
                  <ProposalCard key={p.id} p={p} t={t} back={back} today={today} />
                ))}
                {reminders.map((x) => (
                  <SuggestionCard key={`${x.kind}-${x.task.id}`} s={x} t={t} back={back} />
                ))}
              </div>
            </section>
          )}

          {review.length > 0 && (
            <section className="card" id="sec-review">
              <h2>{t("asst.sec.review")}</h2>
              <div className="props">
                {review.map((x) => (
                  <SuggestionCard key={`${x.kind}-${x.task.id}`} s={x} t={t} back={back} />
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="side">
          <section className="card">
            <h2>{t("asst.rules.title")}</h2>
            <ul className="small rules-list">
              <li>{t("asst.rules.1")}</li>
              <li>{t("asst.rules.2")}</li>
              <li>{t("asst.rules.3")}</li>
              <li>{t("asst.rules.4")}</li>
            </ul>
          </section>
          <section className="card">
            <h2>{t("asst.done.title")}</h2>
            <AuditList rows={done} t={t} showContext />
          </section>
        </aside>
      </div>
    </div>
  );
}
