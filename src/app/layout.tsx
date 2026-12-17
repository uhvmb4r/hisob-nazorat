import type { Metadata } from "next";
import { NavLinks } from "@/components/NavLinks";
import { currentCtx, getT } from "@/lib/server";
import { logout, setLang } from "./actions";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hisob Nazorat — демо",
  description: "Демо кабинета контроля отчётности. Не использовать для реальной сдачи.",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const t = await getT();
  const session = await currentCtx();
  return (
    <html lang={t.lang === "uz" ? "uz-Latn" : "ru"}>
      <body>
        <div className="demo-banner" role="note">
          <strong>DEMO</strong> {t("demo.banner")}
        </div>
        <header className="top">
          <a href="/" className="brand">
            <span className="brand-mark" aria-hidden>
              HN
            </span>
            <span>
              <span className="brand-name">Hisob Nazorat</span>
              <span className="brand-sub">{t("app.tagline")}</span>
            </span>
          </a>
          {session && (
            <NavLinks
              items={[
                { href: "/", label: t("nav.queue") },
                { href: "/assistant", label: t("nav.assistant") },
                { href: "/imports", label: t("nav.imports") },
                { href: "/companies", label: t("nav.companies") },
                { href: "/rules", label: t("nav.rules") },
                { href: "/help", label: t("nav.help") },
              ]}
            />
          )}
          <div className="top-right">
            <form action={setLang} className="lang">
              {(["ru", "uz"] as const).map((l) => (
                <button key={l} name="lang" value={l} className={t.lang === l ? "on" : undefined} aria-pressed={t.lang === l}>
                  {l === "ru" ? "Рус" : "Oʻzb"}
                </button>
              ))}
            </form>
            {session && (
              <>
                <div className="who">
                  <strong>{session.me.name}</strong>
                  <span>
                    {t(`role.${session.me.role}`)} · {session.me.workspaceName}
                  </span>
                  <span className="who-links">
                    <a href="/telegram">Telegram</a>
                  </span>
                </div>
                <form action={logout}>
                  <button className="btn-ghost">{t("nav.logout")}</button>
                </form>
              </>
            )}
          </div>
        </header>
        <main className="main">{children}</main>
      </body>
    </html>
  );
}
