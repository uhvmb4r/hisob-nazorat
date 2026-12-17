/**
 * Браузерная версия демо: те же страницы и сервисы, что в Next.js-приложении,
 * но сервер заменён кодом в странице (база sql.js, маршрутизатор на #name).
 */
import type { ReactElement, ReactNode } from "react";
import { isValidElement, render as paint } from "./jsx";
import RootLayout from "@/app/layout";
import QueuePage from "@/app/page";
import LoginPage from "@/app/login/page";
import CompaniesPage from "@/app/companies/page";
import TaskPage from "@/app/tasks/[id]/page";
import RulesPage from "@/app/rules/page";
import HelpPage from "@/app/help/page";
import AssistantPage from "@/app/assistant/page";
import ImportsPage from "@/app/imports/page";
import ImportPage from "@/app/imports/[id]/page";
import TelegramPage from "@/app/telegram/page";
import NotFound from "@/app/not-found";
import { currentPath, navigate, startRouter, subscribe } from "./router";
import { NotFoundSignal, RedirectSignal } from "./shims/navigation";
import { setSqlJs } from "./shims/sqlite";
import { connectAccountStorage, loadInitial, onStorageMode, prefs, resetDemo, storageMode } from "./store";

type SP = Record<string, string | undefined>;
type ElemWithChildren = ReactElement<{ children?: ReactNode; lang?: string }>;

async function routePage(pathname: string, sp: SP) {
  const searchParams = Promise.resolve(sp);
  if (pathname === "/login") return LoginPage({ searchParams });
  if (pathname === "/") return QueuePage({ searchParams });
  if (pathname === "/companies") return CompaniesPage({ searchParams });
  if (pathname === "/rules") return RulesPage({ searchParams });
  if (pathname === "/help") return HelpPage();
  if (pathname === "/assistant") return AssistantPage({ searchParams });
  if (pathname === "/imports") return ImportsPage({ searchParams });
  if (pathname === "/telegram") return TelegramPage({ searchParams });
  const imp = /^\/imports\/([^/]+)$/.exec(pathname);
  if (imp) return ImportPage({ params: Promise.resolve({ id: imp[1] }), searchParams });
  const m = /^\/tasks\/([^/]+)$/.exec(pathname);
  if (m) return TaskPage({ params: Promise.resolve({ id: m[1] }), searchParams });
  return NotFound();
}

async function resolve(path: string): Promise<ReactNode | null> {
  const [pathname, qs = ""] = path.split("?");
  const sp: SP = Object.fromEntries(new URLSearchParams(qs));
  let page: ReactNode;
  try {
    page = await routePage(pathname, sp);
  } catch (e) {
    if (e instanceof RedirectSignal) {
      navigate(e.to, { replace: true });
      return null;
    }
    if (e instanceof NotFoundSignal) page = await NotFound();
    else throw e;
  }
  // Корневой layout возвращает <html><body>…</body></html>: берём содержимое body.
  const html = (await RootLayout({ children: page })) as ElemWithChildren;
  if (html.props.lang) document.documentElement.lang = html.props.lang;
  const body = html.props.children;
  return isValidElement(body) ? (body.props.children as ReactNode) : body;
}

const L = () => (prefs.get("hn_lang") === "uz" ? "uz" : "ru");
const TEXT = {
  ru: {
    account: "Данные сохраняются в вашем аккаунте Claude (видны только вам).",
    browser: "Данные сохраняются только в этом браузере.",
    memory: "Данные не сохраняются: хранилище недоступно, после перезагрузки демо начнётся заново.",
    reset: "Сбросить демо-данные",
    resetConfirm: "Все изменения будут удалены. Сбросить?",
    yes: "Да, сбросить",
    no: "Отмена",
    web: "Браузерная версия демо: тот же код, база SQLite работает прямо в странице.",
  },
  uz: {
    account: "Maʼlumotlar Claude akkauntingizda saqlanadi (faqat sizga koʻrinadi).",
    browser: "Maʼlumotlar faqat shu brauzerda saqlanadi.",
    memory: "Maʼlumotlar saqlanmaydi: qayta yuklangandan soʻng demo boshidan boshlanadi.",
    reset: "Demo maʼlumotlarini tiklash",
    resetConfirm: "Barcha oʻzgarishlar oʻchiriladi. Tiklansinmi?",
    yes: "Ha, tiklash",
    no: "Bekor qilish",
    web: "Demo brauzer versiyasi: xuddi shu kod, SQLite bazasi sahifaning oʻzida ishlaydi.",
  },
};

let confirming = false;
function Footer() {
  const t = TEXT[L()];
  return (
    <footer className="web-foot">
      <span>{t[storageMode()]}</span>
      <span className="muted">{t.web}</span>
      {confirming ? (
        <span className="row-form" role="group">
          <strong>{t.resetConfirm}</strong>
          <button
            className="btn-danger"
            onClick={() => {
              confirming = false;
              resetDemo();
              navigate("/login");
            }}
          >
            {t.yes}
          </button>
          <button
            className="btn-secondary"
            onClick={() => {
              confirming = false;
              void render();
            }}
          >
            {t.no}
          </button>
        </span>
      ) : (
        <button
          className="btn-ghost"
          onClick={() => {
            confirming = true;
            void render();
          }}
        >
          {t.reset}
        </button>
      )}
    </footer>
  );
}

const rootEl = document.getElementById("root")!;
let seq = 0;

async function render() {
  const my = ++seq;
  try {
    const node = await resolve(currentPath());
    if (my !== seq || node === null) return;
    paint(
      <>
        {node}
        <Footer />
      </>,
      rootEl,
    );
  } catch (e) {
    console.error(e);
    paint(
      <div className="page">
        <h1>Ошибка / Xato</h1>
        <pre>{String(e)}</pre>
        <Footer />
      </div>,
      rootEl,
    );
  }
}

async function boot() {
  const initSqlJs = (globalThis as unknown as { initSqlJs?: () => Promise<unknown> }).initSqlJs;
  if (!initSqlJs) throw new Error("sql.js не загрузился");
  setSqlJs((await initSqlJs()) as Parameters<typeof setSqlJs>[0]);
  await loadInitial();
  startRouter();
  subscribe(() => void render());
  onStorageMode(() => void render());
  await render();
  // Хранилище аккаунта подключается позже; если там более свежая копия — показываем её.
  if (await connectAccountStorage()) await render();
}

boot().catch((e) => {
  rootEl.textContent = `Не удалось запустить демо: ${String(e)}`;
});
