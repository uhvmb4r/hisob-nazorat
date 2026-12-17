import Link from "next/link";
import { getT } from "@/lib/server";

export default async function NotFound() {
  const t = await getT();
  return (
    <div className="page">
      <h1>404</h1>
      <p>{t("err.not_found")}</p>
      <Link href="/">{t("task.back")}</Link>
    </div>
  );
}
