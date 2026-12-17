import { redirect } from "next/navigation";
import { Flash } from "@/components/ui";
import { all } from "@/lib/db";
import { currentCtx, getDb, getT } from "@/lib/server";
import { loginAs } from "../actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (await currentCtx()) redirect("/");
  const sp = await searchParams;
  const t = await getT();
  const accounts = all<{ id: string; name: string; email: string; role: string; workspace: string }>(
    getDb(),
    `SELECT u.id, u.name, u.email, m.role, w.name AS workspace
       FROM users u JOIN memberships m ON m.user_id = u.id JOIN workspaces w ON w.id = m.workspace_id
      ORDER BY w.rowid, m.role DESC, u.name`,
  );
  return (
    <div className="login">
      <h1>{t("login.title")}</h1>
      <p className="muted">{t("login.hint")}</p>
      <Flash sp={sp} t={t} />
      <ul className="accounts">
        {accounts.map((a) => (
          <li key={a.id}>
            <form action={loginAs}>
              <input type="hidden" name="uid" value={a.id} />
              <button className="account">
                <span className="account-name">{a.name}</span>
                <span className="account-meta">
                  {t(`role.${a.role}`)} · {a.workspace}
                </span>
                <span className="account-mail">{a.email}</span>
                <span className="account-go">{t("login.enter")} →</span>
              </button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
