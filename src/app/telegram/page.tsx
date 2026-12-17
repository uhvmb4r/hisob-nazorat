import { Flash, Hidden } from "@/components/ui";
import { getT, requireCtx } from "@/lib/server";
import { getLink, normalizeCode } from "@/lib/telegram/link";
import { formatDateTime } from "@/lib/time";
import { telegramCodeAction, telegramUnlinkAction } from "../actions";

const COMMANDS = ["today", "tasks", "assistant", "digest", "lang", "stop"];

export default async function TelegramPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx } = await requireCtx();
  const t = await getT();
  const isStatic = !!process.env.HISOB_STATIC;
  const link = isStatic ? null : getLink(ctx);
  const code = sp.code ? normalizeCode(sp.code) : null;
  const back = "/telegram";

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("tg.page.title")}</h1>
          <p className="lead">{t("tg.page.lead")}</p>
        </div>
      </div>
      <Flash sp={sp.err ? sp : {}} t={t} />

      <div className="grid-main">
        <div className="col">
          {isStatic ? (
            <section className="card callout callout-warn">
              <h2>{t("tg.page.static.title")}</h2>
              <p>{t("tg.page.static.body")}</p>
            </section>
          ) : (
            <section className="card">
              <h2>{t("tg.page.link.title")}</h2>
              {link ? (
                <>
                  <p>
                    <span className="tag tag-ok">{t("tg.page.linked")}</span>{" "}
                    <span className="muted small">{t("tg.page.linkedAt", { at: formatDateTime(link.linked_at) })}</span>
                  </p>
                  <form action={telegramUnlinkAction}>
                    <Hidden values={{ back }} />
                    <button className="btn-secondary">{t("tg.page.unlink")}</button>
                  </form>
                </>
              ) : (
                <p className="muted">{t("tg.page.notLinked")}</p>
              )}
              {code ? (
                <div className="tg-code">
                  <p>{t("tg.page.code.send")}</p>
                  <code className="tg-code-value">/start {code}</code>
                  <p className="muted small">{t("tg.page.code.ttl")}</p>
                </div>
              ) : (
                <form action={telegramCodeAction}>
                  <Hidden values={{ back }} />
                  <button className="btn-primary">{t(link ? "tg.page.code.relink" : "tg.page.code.get")}</button>
                </form>
              )}
              <ol className="small steps">
                <li>{t("tg.page.step1")}</li>
                <li>{t("tg.page.step2")}</li>
                <li>{t("tg.page.step3")}</li>
              </ol>
            </section>
          )}

          <section className="card">
            <h2>{t("tg.page.commands")}</h2>
            <dl className="kv">
              {COMMANDS.flatMap((c) => [
                <dt key={`${c}-t`}>
                  <code>/{c}</code>
                </dt>,
                <dd key={`${c}-d`}>{t(`tg.cmd.${c}`)}</dd>,
              ])}
            </dl>
            <p className="muted small">{t("tg.page.digest")}</p>
          </section>
        </div>

        <aside className="side">
          <section className="card">
            <h2>{t("asst.rules.title")}</h2>
            <ul className="small rules-list">
              <li>{t("tg.page.does")}</li>
              <li>{t("tg.page.web")}</li>
              <li>{t("tg.page.never")}</li>
              <li>{t("tg.page.privacy")}</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
