/**
 * Маршрутизация браузерной версии. Внутренний путь как в Next.js ("/", "/tasks/<id>?ok=..."),
 * а в адресе — только простой #name (#queue, #companies, #task-<id>…), как требует хост страницы.
 */
let path = "/";
const listeners = new Set<() => void>();

export const currentPath = () => path;
export const subscribe = (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn));

const NAMES: Record<string, string> = {
  "/": "queue", "/companies": "companies", "/rules": "rules", "/help": "help", "/login": "login",
  "/assistant": "assistant", "/imports": "imports", "/telegram": "telegram",
};

export function pathToHash(p: string): string {
  const pathname = p.split("?")[0];
  const m = /^\/tasks\/([A-Za-z0-9-]+)$/.exec(pathname);
  if (m) return `task-${m[1]}`;
  const imp = /^\/imports\/([A-Za-z0-9-]+)$/.exec(pathname);
  if (imp) return `import-${imp[1]}`;
  return NAMES[pathname] ?? "queue";
}

export function hashToPath(hash: string): string {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("task-")) return `/tasks/${h.slice(5)}`;
  if (h.startsWith("import-")) return `/imports/${h.slice(7)}`;
  const entry = Object.entries(NAMES).find(([, n]) => n === h);
  return entry ? entry[0] : "/";
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const samePage = to.split("?")[0] === path.split("?")[0];
  path = to.startsWith("/") && !to.startsWith("//") ? to : "/";
  const h = `#${pathToHash(path)}`;
  try {
    if (location.hash !== h) {
      if (opts.replace) history.replaceState(null, "", h);
      else location.hash = h;
    }
  } catch {
    /* адрес может быть недоступен во встроенном виде — маршрут всё равно в памяти */
  }
  if (!opts.replace && !samePage) window.scrollTo?.(0, 0); // после действия на той же странице прокрутка сохраняется
  for (const l of listeners) l();
}

export function startRouter() {
  path = hashToPath(location.hash);
  addEventListener("hashchange", () => {
    const p = hashToPath(location.hash);
    if (pathToHash(p) !== pathToHash(path)) {
      path = p;
      for (const l of listeners) l();
    }
  });
  // Внутренние ссылки (<a href="/...">) — без перезагрузки страницы.
  document.addEventListener(
    "click",
    (e) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a");
      const href = a?.getAttribute("href");
      if (!a || !href || !href.startsWith("/") || href.startsWith("//") || a.target) return;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate(href);
    },
    true,
  );
  // GET-формы (фильтры очереди) — тоже через маршрутизатор.
  document.addEventListener(
    "submit",
    (e) => {
      const form = e.target as HTMLFormElement;
      if ((form.getAttribute("method") ?? "").toLowerCase() !== "get") return;
      e.preventDefault();
      const q = new URLSearchParams();
      for (const [k, v] of new FormData(form)) if (typeof v === "string" && v) q.set(k, v);
      const action = form.getAttribute("action") ?? "/";
      navigate(q.toString() ? `${action}?${q}` : action);
    },
    true,
  );
}
