import Link from "next/link";
import { Flash, Hidden } from "@/components/ui";
import * as wk from "@/lib/assistant/work";
import { IMPORT_FIELDS, IMPORT_KINDS } from "@/lib/imports";
import { getT, requireCtx } from "@/lib/server";
import { formatDateTime } from "@/lib/time";
import { sampleImportAction, uploadImportAction } from "../actions";

/** Подключения, которых нет. Ассистент не имитирует синхронизацию — только честный статус. */
const CONNECTORS = [
  { id: "soliq", state: "unconfirmed" },
  { id: "edo", state: "contract" },
  { id: "onec", state: "file" },
] as const;

export default async function ImportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx } = await requireCtx();
  const t = await getT();
  const batches = wk.listImports(ctx);
  const back = "/imports";

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("imp.title")}</h1>
          <p className="lead">{t("imp.lead")}</p>
        </div>
        <Link href="/assistant" className="btn-secondary">
          {t("imp.toAssistant")}
        </Link>
      </div>
      <Flash sp={sp} t={t} />

      <div className="grid-main">
        <div className="col">
          <section className="card">
            <h2>{t("imp.upload.title")}</h2>
            <form action={uploadImportAction} className="stack">
              <Hidden values={{ back }} />
              <label>
                <span>{t("imp.kind")}</span>
                <select name="kind" defaultValue="onec_readiness">
                  {IMPORT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`imp.kind.${k}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t("imp.file")}</span>
                <input type="file" name="file" accept=".csv,.txt,text/csv" required />
              </label>
              <p className="muted small">{t("imp.file.hint")}</p>
              <div className="row-form">
                <button className="btn-primary">{t("imp.upload")}</button>
              </div>
            </form>
            <div className="sample-row">
              <span className="muted small">{t("imp.sample.hint")}</span>
              {IMPORT_KINDS.map((k) => (
                <form key={k} action={sampleImportAction}>
                  <Hidden values={{ back, kind: k }} />
                  <button className="btn-secondary">{t(`imp.sample.${k}`)}</button>
                </form>
              ))}
            </div>
          </section>

          <section className="card">
            <h2>{t("imp.history")}</h2>
            {batches.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t("imp.col.file")}</th>
                      <th>{t("imp.col.kind")}</th>
                      <th>{t("imp.col.rows")}</th>
                      <th>{t("imp.col.state")}</th>
                      <th>{t("imp.col.by")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <Link href={`/imports/${b.id}`} className="strong-link">
                            {b.file_name}
                          </Link>
                        </td>
                        <td className="small">{t(`imp.kind.${b.kind}`)}</td>
                        <td>{b.rows.length}</td>
                        <td>
                          {b.status === "processed" ? (
                            <span className="tag tag-ok">
                              {t("imp.state.processed", { matched: b.result?.matched ?? 0, n: b.result?.ticked ?? 0, p: b.result?.proposals ?? 0 })}
                            </span>
                          ) : (
                            <span className="tag tag-warn">{t("imp.state.uploaded")}</span>
                          )}
                        </td>
                        <td className="small">
                          {b.uploaded_by_name}
                          <div className="muted">{formatDateTime(b.uploaded_at)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">{t("imp.history.empty")}</p>
            )}
          </section>
        </div>

        <aside className="side">
          <section className="card">
            <h2>{t("imp.formats.title")}</h2>
            {IMPORT_KINDS.map((k) => (
              <div key={k} className="format">
                <h3>{t(`imp.kind.${k}`)}</h3>
                <p className="small">{t(`imp.format.${k}`)}</p>
                <p className="small">
                  {IMPORT_FIELDS[k].fields.map((f, i) => (
                    <span key={f}>
                      {i > 0 && ", "}
                      <code>{t(`imp.field.${f}`)}</code>
                      {IMPORT_FIELDS[k].required.includes(f) ? "*" : ""}
                    </span>
                  ))}
                </p>
              </div>
            ))}
            <p className="muted small">{t("imp.formats.required")}</p>
          </section>

          <section className="card">
            <h2>{t("imp.conn.title")}</h2>
            <ul className="conn">
              {CONNECTORS.map((x) => (
                <li key={x.id}>
                  <div className="conn-head">
                    <strong>{t(`imp.conn.${x.id}`)}</strong>
                    <span className={`tag ${x.state === "file" ? "tag-ok" : "tag-warn"}`}>{t(`imp.conn.state.${x.state}`)}</span>
                  </div>
                  <p className="small muted">{t(`imp.conn.${x.id}.hint`)}</p>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
