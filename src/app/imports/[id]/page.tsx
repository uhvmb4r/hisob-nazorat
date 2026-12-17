import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Hidden } from "@/components/ui";
import * as wk from "@/lib/assistant/work";
import { AppError } from "@/lib/domain";
import { IMPORT_FIELDS } from "@/lib/imports";
import { getT, requireCtx } from "@/lib/server";
import { formatDateTime } from "@/lib/time";
import { processImportAction } from "../../actions";

const PREVIEW_ROWS = 8;

export default async function ImportPage({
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
  let b: wk.ImportBatch;
  try {
    b = wk.getImport(ctx, id);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const spec = IMPORT_FIELDS[b.kind];
  const r = b.result;
  const back = `/imports/${b.id}`;
  const usedCols = new Set(Object.values(b.mapping).filter((v): v is number => typeof v === "number"));

  return (
    <div className="page">
      <p>
        <Link href="/imports" className="link-small">
          {t("imp.back")}
        </Link>
      </p>
      <div className="page-head">
        <div>
          <p className="muted">{t(`imp.kind.${b.kind}`)}</p>
          <h1>{b.file_name}</h1>
          <p className="muted small">
            {t("imp.meta", { rows: b.rows.length, by: b.uploaded_by_name ?? "", at: formatDateTime(b.uploaded_at) })}
          </p>
        </div>
        {r && (
          <Link href="/assistant" className="btn-primary">
            {t("imp.toAssistant")}
          </Link>
        )}
      </div>
      <Flash sp={sp} t={t} />

      {r && (
        <section className="card callout callout-info">
          <h2>{t("imp.result.title")}</h2>
          <ul className="result">
            {b.kind === "onec_readiness" ? (
              <>
                <li>{t("imp.result.matched", { n: r.matched, rows: r.rows })}</li>
                <li>{t("imp.result.ticked", { n: r.ticked })}</li>
                <li>{t("imp.result.movedReady", { n: r.movedReady })}</li>
                <li>{t("imp.result.movedWaiting", { n: r.movedWaiting, p: r.proposals })}</li>
              </>
            ) : (
              <>
                <li>{t("imp.result.matched", { n: r.matched, rows: r.rows })}</li>
                <li>{t("imp.result.proposals", { n: r.proposals })}</li>
                <li>{t("imp.result.alreadyDone", { n: r.alreadyDone })}</li>
              </>
            )}
          </ul>
          {r.skipped.length > 0 && (
            <details>
              <summary>{t("imp.result.skipped", { n: r.skipped.length })}</summary>
              <ul className="small">
                {r.skipped.slice(0, 50).map((x) => (
                  <li key={x.line}>{t("imp.skip.line", { line: x.line, why: t(`imp.skip.${x.why}`) })}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="muted small">{t("imp.result.note")}</p>
        </section>
      )}

      <section className="card">
        <h2>{t("imp.mapping.title")}</h2>
        <p className="muted small">{t("imp.mapping.hint")}</p>
        <form action={processImportAction} className="mapping">
          <Hidden values={{ back, id: b.id }} />
          <div className="mapping-grid">
            {spec.fields.map((f) => (
              <label key={f}>
                <span>
                  {t(`imp.field.${f}`)}
                  {spec.required.includes(f) ? " *" : ""}
                </span>
                <select name={`map_${f}`} defaultValue={b.mapping[f] == null ? "" : String(b.mapping[f])}>
                  <option value="">{t("imp.mapping.none")}</option>
                  {b.headers.map((h, i) => (
                    <option key={i} value={String(i)}>
                      {h || `#${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="row-form">
            <button className="btn-primary">{t(r ? "imp.process.again" : "imp.process")}</button>
            <span className="muted small">{t(`imp.process.hint.${b.kind}`)}</span>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>{t("imp.preview", { n: Math.min(PREVIEW_ROWS, b.rows.length), total: b.rows.length })}</h2>
        <div className="table-wrap">
          <table className="preview">
            <thead>
              <tr>
                <th>#</th>
                {b.headers.map((h, i) => (
                  <th key={i} className={usedCols.has(i) ? "mapped" : undefined}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.slice(0, PREVIEW_ROWS).map((row, ri) => (
                <tr key={ri}>
                  <td className="muted">{ri + 2}</td>
                  {b.headers.map((_, i) => (
                    <td key={i} className={usedCols.has(i) ? "mapped" : undefined}>
                      {row[i] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
