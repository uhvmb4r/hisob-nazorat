import { StatusBadge } from "@/components/ui";
import { LINKS, TASK_STATUSES } from "@/lib/domain";
import { getT, requireCtx } from "@/lib/server";

export default async function HelpPage() {
  await requireCtx();
  const t = await getT();
  const ext = { target: "_blank", rel: "noopener noreferrer" } as const;
  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("help.title")}</h1>
      </div>

      <div className="grid-help">
        <section className="card ecp">
          <div className="flags">
            <h2>{t("help.ecp.title")}</h2>
            <span className="tag tag-info">{t("help.ecp.badge")}</span>
          </div>
          <p>{t("help.ecp.body")}</p>
          <h3>{t("help.ecp.checkTitle")}</h3>
          <ul>
            <li>{t("help.ecp.check1")}</li>
            <li>{t("help.ecp.check2")}</li>
            <li>{t("help.ecp.check3")}</li>
          </ul>
          <p className="callout callout-warn small">{t("help.ecp.noStore")}</p>
          <a className="btn-primary" href={LINKS.ecpService} {...ext}>
            {t("help.ecp.open")}
          </a>
          <p className="muted small">{LINKS.ecpService}</p>
        </section>

        <section className="card">
          <h2>{t("help.links.title")}</h2>
          <ul className="links">
            <li>
              <a href={LINKS.lexEso} {...ext}>
                {t("help.links.lex")} ↗
              </a>
            </li>
            <li>
              <a href={LINKS.hisobot} {...ext}>
                {t("help.links.hisobot")} ↗
              </a>
            </li>
            <li>
              <a href={LINKS.soliqMy3News} {...ext}>
                {t("help.links.my3")} ↗
              </a>
            </li>
          </ul>
          <p className="muted small">{t("help.links.api")}</p>
        </section>

        <section className="card">
          <h2>{t("help.what.title")}</h2>
          <ul>
            <li>{t("help.what.1")}</li>
            <li>{t("help.what.2")}</li>
            <li>{t("help.what.3")}</li>
          </ul>
          <h3>{t("help.not.title")}</h3>
          <p className="small">{t("help.not.list")}</p>
        </section>

        <section className="card">
          <h2>{t("help.statuses.title")}</h2>
          <dl className="kv kv-wide">
            {TASK_STATUSES.map((st) => (
              <div key={st} className="kv-row">
                <dt>
                  <StatusBadge status={st} t={t} />
                </dt>
                <dd className="small">{t(`help.status.${st}`)}</dd>
              </div>
            ))}
          </dl>
          <p className="small muted">{t("help.overdue")}</p>
        </section>
      </div>
    </div>
  );
}
