// Сборка браузерной версии демо в web/dist: node web/build.mjs
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const r = (p) => path.join(root, p);
const out = r("web/dist");

const redirect = {
  "node:sqlite": "web/shims/sqlite.ts",
  "node:crypto": "web/shims/crypto.ts",
  "node:fs": "web/shims/fs.ts",
  "node:path": "web/shims/path.ts",
  "server-only": "web/shims/empty.ts",
  "next/link": "web/shims/link.tsx",
  "next/navigation": "web/shims/navigation.ts",
  "next/headers": "web/shims/headers.ts",
  "next/cache": "web/shims/cache.ts",
  "@/lib/server": "web/shims/server.ts",
  "@real-actions": "src/app/actions.ts",
  "react/jsx-runtime": "web/jsx.ts",
  "react/jsx-dev-runtime": "web/jsx.ts",
};

const browserShims = {
  name: "browser-shims",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (redirect[args.path]) return { path: r(redirect[args.path]) };
      // Страницы импортируют серверные действия относительным путём — подменяем на обёртку.
      if (/^(\.\.?\/)+actions$/.test(args.path) && args.importer.startsWith(r("src/app"))) return { path: r("web/actions.ts") };
      if (args.path === "@/app/actions") return { path: r("web/actions.ts") };
      return undefined;
    });
  },
};

fs.rmSync(out, { recursive: true, force: true });
await esbuild.build({
  entryPoints: { app: r("web/main.tsx") },
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  outdir: out,
  jsx: "automatic",
  tsconfig: r("tsconfig.json"),
  // HISOB_STATIC: браузерная версия без сервера (страницы прячут то, что требует сервера, — например, Telegram).
  define: { "process.env.NODE_ENV": '"production"', "process.env.HISOB_STATIC": '"1"' },
  plugins: [browserShims],
  logLevel: "warning",
});
// sql.js не входит в сборку: страница грузит его с cdn.jsdelivr.net (версия закреплена в index.html).
// Для локальной проверки: node web/build.mjs --local-sqljs кладёт копию рядом.
if (process.argv.includes("--local-sqljs")) fs.copyFileSync(r("node_modules/sql.js/dist/sql-asm-memory-growth.js"), path.join(out, "sql-asm.js"));
const html = fs.readFileSync(r("web/index.html"), "utf8");
fs.writeFileSync(
  path.join(out, "index.html"),
  process.argv.includes("--local-sqljs") ? html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net[^"]+"><\/script>/, '<script src="sql-asm.js"></script>') : html,
);
// Заголовки безопасности для статического хостинга (Netlify читает _headers из каталога публикации).
fs.copyFileSync(r("web/_headers"), path.join(out, "_headers"));
for (const f of fs.readdirSync(out)) console.log(`${f}\t${(fs.statSync(path.join(out, f)).size / 1024).toFixed(0)} KB`);
