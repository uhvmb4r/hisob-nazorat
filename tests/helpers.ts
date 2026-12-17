import { migrate, openDb } from "@/lib/db";
import { seed } from "@/lib/seed";
import type { Ctx } from "@/lib/services";

/** Фиксированное «сейчас»: 17.12.2026 12:00 по Ташкенту (07:00 UTC). */
export const NOW = new Date("2026-12-17T07:00:00Z");

export function setup(now: Date = NOW) {
  const db = openDb(":memory:");
  migrate(db);
  const data = seed(db, now);
  const { users: u, workspaces: w } = data;
  const ctx = (userId: string, workspaceId: string, at: Date = now): Ctx => ({ db, userId, workspaceId, now: at });
  return {
    db,
    ...data,
    manager: ctx(u.dilnoza, w.a),
    aziz: ctx(u.aziz, w.a),
    malika: ctx(u.malika, w.a),
    /** Руководитель чужой фирмы, действующий в своём пространстве. */
    outsider: ctx(u.sardor, w.b),
    /** Руководитель чужой фирмы, подставивший чужой workspaceId. */
    outsiderSpoofed: ctx(u.sardor, w.a),
    ctx,
  };
}
