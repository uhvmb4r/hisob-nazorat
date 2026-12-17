import Link from "next/link";
import { Flash, Hidden } from "@/components/ui";
import { OFFICIAL_PORTALS, TAX_PROFILES } from "@/lib/domain";
import { getT, requireCtx } from "@/lib/server";
import * as s from "@/lib/services";
import { addDays, formatPeriod, monthCode, periodOptions } from "@/lib/time";
import { assignAction, createCompanyAction, createTaskAction, unassignAction, updateProfileAction } from "../actions";

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx, me } = await requireCtx();
  const t = await getT();
  const companies = s.listCompanies(ctx);
  const members = s.listMembers(ctx);
  const accountants = members.filter((m) => m.role === "accountant");
  const rules = s.listCurrentRules(ctx);
  const today = s.todayOf(ctx);
  const isManager = me.role === "manager";
  const back = { back: "/companies" };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("companies.title")}</h1>
          <p className="lead">{t("companies.hint")}</p>
        </div>
      </div>
      <Flash sp={sp} t={t} />

      <div className={isManager ? "grid-main" : undefined}>
        <section className="company-list">
          {companies.length === 0 && <p className="empty">{t(isManager ? "companies.empty" : "companies.emptyAccountant")}</p>}
          {companies.map((c) => (
            <article key={c.id} className="card company">
              <header className="company-head">
                <div>
                  <h2>{c.name}</h2>
                  <p className="muted small">
                    {c.short_label}
                    {c.tin ? ` · ${t("companies.tin")} ${c.tin}` : ""}
                  </p>
                </div>
                <Link href={`/?company=${c.id}`} className="link-small">
                  {t("companies.toQueue")}
                </Link>
              </header>
              <dl className="kv">
                <dt>{t("field.taxProfile")}</dt>
                <dd>
                  <span className={c.tax_profile === "unknown" ? "needs-check" : undefined}>{t(`profile.${c.tax_profile}`)}</span>{" "}
                  {c.tax_profile !== "unknown" && (
                    <span className={`tag ${c.profile_verified ? "tag-ok" : "tag-warn"}`}>
                      {t(c.profile_verified ? "profile.verified" : "profile.unverified")}
                    </span>
                  )}
                </dd>
                <dt>{t("companies.assignees")}</dt>
                <dd>
                  {c.assignees.length === 0 && <span className="chip chip-warn">{t("companies.noAssignee")}</span>}
                  {c.assignees.map((a) => (
                    <span key={a.id} className="person">
                      {a.name}
                      {isManager && (
                        <form action={unassignAction} className="inline">
                          <Hidden values={{ ...back, companyId: c.id, userId: a.id }} />
                          <button className="btn-x" title={t("companies.unassign")} aria-label={`${t("companies.unassign")}: ${a.name}`}>
                            ×
                          </button>
                        </form>
                      )}
                    </span>
                  ))}
                </dd>
                <dt>{t("nav.queue")}</dt>
                <dd>{t("companies.tasks", { open: c.open_tasks, overdue: c.overdue_tasks })}</dd>
              </dl>

              {isManager && (
                <div className="company-actions">
                  <form action={assignAction} className="row-form">
                    <Hidden values={{ ...back, companyId: c.id }} />
                    <select name="userId" required defaultValue="">
                      <option value="" disabled>
                        {t("role.accountant")}…
                      </option>
                      {accountants
                        .filter((a) => !c.assignees.some((x) => x.id === a.id))
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                    <button className="btn-secondary">{t("companies.assign")}</button>
                  </form>
                  <form action={updateProfileAction} className="row-form">
                    <Hidden values={{ ...back, companyId: c.id }} />
                    <select name="taxProfile" defaultValue={c.tax_profile}>
                      {TAX_PROFILES.map((p) => (
                        <option key={p} value={p}>
                          {t(`profile.${p}`)}
                        </option>
                      ))}
                    </select>
                    <label className="check">
                      <input type="checkbox" name="profileVerified" defaultChecked={!!c.profile_verified} />
                      {t("field.profileVerified")}
                    </label>
                    <button className="btn-secondary">{t("companies.profileSave")}</button>
                  </form>
                </div>
              )}
            </article>
          ))}
        </section>

        {isManager && (
          <aside className="side">
            <section className="card">
              <h2>{t("taskCreate.title")}</h2>
              <p className="muted small">{t("taskCreate.hint")}</p>
              <form action={createTaskAction} className="stack">
                <Hidden values={back} />
                <label>
                  <span>{t("field.company")}</span>
                  <select name="companyId" required>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.short_label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{t("field.formLabel")}</span>
                  <input name="formLabel" required maxLength={120} placeholder="ДФ-1" />
                </label>
                <div className="two">
                  <label>
                    <span>{t("field.period")}</span>
                    <select name="periodCode" defaultValue={monthCode(today, -1)}>
                      {periodOptions(today).map((p) => (
                        <option key={p} value={p}>
                          {formatPeriod(p, t.lang)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>{t("field.internalDue")}</span>
                    <input type="date" name="internalDue" required defaultValue={addDays(today, 7)} />
                  </label>
                </div>
                <label>
                  <span>{t("field.assignee")}</span>
                  <select name="assigneeId" defaultValue="">
                    <option value="">{t("field.noAssignee")}</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({t(`role.${m.role}`)})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{t("field.rule")}</span>
                  <select name="ruleKey" defaultValue="">
                    <option value="">{t("field.noRule")}</option>
                    {rules.map((r) => (
                      <option key={r.id} value={r.rule_key}>
                        {r.rule_key} v{r.version} — {r.title} ({t(r.verification_status === "verified" ? "rules.verified" : "rules.unverified")})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{t("field.portal")}</span>
                  <select name="portalKey" defaultValue="">
                    <option value="">{t("field.noPortal")}</option>
                    {Object.entries(OFFICIAL_PORTALS).map(([k, url]) => (
                      <option key={k} value={k}>
                        {new URL(url).host}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{t("field.sourceUrl")}</span>
                  <input name="sourceUrl" type="url" placeholder="https://" />
                </label>
                <label>
                  <span>{t("field.checklist")}</span>
                  <textarea name="checklist" rows={4} defaultValue={t("field.checklistDefault")} />
                </label>
                <button className="btn-primary">{t("taskCreate.submit")}</button>
              </form>
            </section>

            <section className="card">
              <h2>{t("companies.add")}</h2>
              <form action={createCompanyAction} className="stack">
                <Hidden values={back} />
                <label>
                  <span>{t("field.name")}</span>
                  <input name="name" required maxLength={120} placeholder="OOO «…» (демо)" />
                </label>
                <div className="two">
                  <label>
                    <span>{t("field.shortLabel")}</span>
                    <input name="shortLabel" maxLength={40} />
                  </label>
                  <label>
                    <span>{t("field.tin")}</span>
                    <input name="tin" inputMode="numeric" pattern="\d{9}" maxLength={9} />
                  </label>
                </div>
                <label>
                  <span>{t("field.taxProfile")}</span>
                  <select name="taxProfile" defaultValue="unknown">
                    {TAX_PROFILES.map((p) => (
                      <option key={p} value={p}>
                        {t(`profile.${p}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="check">
                  <input type="checkbox" name="profileVerified" />
                  {t("field.profileVerified")}
                </label>
                <button className="btn-secondary">{t("companies.add")}</button>
              </form>
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}
