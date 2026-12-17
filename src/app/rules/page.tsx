import { Flash, Hidden } from "@/components/ui";
import { OFFICIAL_PORTALS, TAX_PROFILES, type RuleVersion } from "@/lib/domain";
import type { Translator } from "@/lib/i18n";
import { getT, requireCtx } from "@/lib/server";
import * as s from "@/lib/services";
import { formatDate, formatDateTime } from "@/lib/time";
import { publishRuleAction } from "../actions";

export default async function RulesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx, me } = await requireCtx();
  const t = await getT();
  const rules = s.listRules(ctx);
  const keys = [...new Set(rules.map((r) => r.rule_key))];
  const isManager = me.role === "manager";

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("rules.title")}</h1>
          <p className="lead">{t("rules.hint")}</p>
        </div>
      </div>
      <Flash sp={sp} t={t} />
      {!isManager && <p className="muted">{t("rules.managerOnly")}</p>}

      {keys.map((key) => {
        const versions = rules.filter((r) => r.rule_key === key);
        const current = versions.find((r) => !r.superseded_by) ?? versions[0];
        return (
          <section key={key} className="card">
            <h2>
              {key} — {current.title}
            </h2>
            <ol className="versions">
              {versions.map((r) => (
                <li key={r.id} className={r.superseded_by ? "superseded" : "current"}>
                  <div className="flags">
                    <strong>v{r.version}</strong>
                    <span className="tag">{t(r.superseded_by ? "rules.superseded" : "rules.current")}</span>
                    <span className={`tag ${r.verification_status === "verified" ? "tag-ok" : "tag-warn"}`}>
                      {t(r.verification_status === "verified" ? "rules.verified" : "rules.unverified")}
                    </span>
                    <span className="tag">{t("rules.fictional")}</span>
                  </div>
                  <div className="small">
                    {r.form_code} · {t(`profile.${r.applies_to_profile}`)} · {t(`period.${r.period_type}`)} ·{" "}
                    {t("rules.deadline", { n: r.deadline_days_after_period_end })}
                  </div>
                  <div className="small muted">
                    {t("rules.effective", { from: formatDate(r.effective_from), to: r.effective_to ? formatDate(r.effective_to) : "…" })} ·{" "}
                    {t("rules.holiday", { v: r.holiday_shift_policy ?? "—" })}
                  </div>
                  <div className="small muted">
                    {t("rules.source", { ref: r.source_ref })} —{" "}
                    <a href={r.source_url} target="_blank" rel="noopener noreferrer">
                      {r.source_url}
                    </a>
                  </div>
                  {r.verified_by_name && r.verified_at && (
                    <div className="small muted">
                      {t("rules.verifiedBy", { name: r.verified_by_name, at: formatDateTime(r.verified_at) })}
                      {r.verification_note ? ` — ${r.verification_note}` : ""}
                    </div>
                  )}
                </li>
              ))}
            </ol>
            {isManager && (
              <details>
                <summary>{t("rules.newVersion")}</summary>
                <RuleForm t={t} base={current} />
              </details>
            )}
          </section>
        );
      })}

      {isManager && (
        <section className="card">
          <details>
            <summary>{t("rules.newRule")}</summary>
            <RuleForm t={t} />
          </details>
        </section>
      )}
    </div>
  );
}

function RuleForm({ t, base }: { t: Translator; base?: RuleVersion }) {
  return (
    <form action={publishRuleAction} className="stack rule-form">
      <Hidden values={{ back: "/rules" }} />
      <div className="two">
        <label>
          <span>{t("rules.f.ruleKey")}</span>
          {base ? <input name="ruleKey" value={base.rule_key} readOnly /> : <input name="ruleKey" required pattern="[A-Za-z0-9_\-]{2,40}" />}
        </label>
        <label>
          <span>{t("rules.f.formCode")}</span>
          <input name="formCode" required defaultValue={base?.form_code} />
        </label>
      </div>
      <label>
        <span>{t("rules.f.title")}</span>
        <input name="title" required defaultValue={base?.title} />
      </label>
      <div className="three">
        <label>
          <span>{t("rules.f.appliesTo")}</span>
          <select name="appliesToProfile" defaultValue={base?.applies_to_profile ?? "DEMO-A"}>
            {TAX_PROFILES.filter((p) => p !== "unknown").map((p) => (
              <option key={p} value={p}>
                {t(`profile.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("rules.f.periodType")}</span>
          <select name="periodType" defaultValue={base?.period_type ?? "month"}>
            <option value="month">{t("period.month")}</option>
            <option value="quarter">{t("period.quarter")}</option>
          </select>
        </label>
        <label>
          <span>{t("rules.f.deadlineDays")}</span>
          <input type="number" name="deadlineDays" min={0} max={365} required defaultValue={base?.deadline_days_after_period_end ?? 20} />
        </label>
      </div>
      <label>
        <span>{t("rules.f.holiday")}</span>
        <input name="holidayShiftPolicy" defaultValue={base?.holiday_shift_policy ?? ""} />
      </label>
      <div className="two">
        <label>
          <span>{t("rules.f.sourceUrl")}</span>
          <input name="sourceUrl" type="url" required defaultValue={base?.source_url} />
        </label>
        <label>
          <span>{t("rules.f.sourceRef")}</span>
          <input name="sourceRef" required defaultValue={base?.source_ref} />
        </label>
      </div>
      <div className="three">
        <label>
          <span>{t("rules.f.effectiveFrom")}</span>
          <input type="date" name="effectiveFrom" required defaultValue={base?.effective_from} />
        </label>
        <label>
          <span>{t("rules.f.effectiveTo")}</span>
          <input type="date" name="effectiveTo" defaultValue={base?.effective_to ?? ""} />
        </label>
        <label>
          <span>{t("field.portal")}</span>
          <select name="portalKey" defaultValue={base?.portal_key ?? ""}>
            <option value="">{t("field.noPortal")}</option>
            {Object.entries(OFFICIAL_PORTALS).map(([k, url]) => (
              <option key={k} value={k}>
                {new URL(url).host}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        <span>{t("rules.f.verificationNote")}</span>
        <input name="verificationNote" />
      </label>
      <label className="check check-strong">
        <input type="checkbox" name="verified" />
        {t("rules.f.verified")}
      </label>
      <button className="btn-primary">{t("rules.newVersion")}</button>
    </form>
  );
}
