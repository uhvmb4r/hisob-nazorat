import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/domain";
import * as s from "@/lib/services";
import { setup } from "./helpers";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "ok";
};

describe("доступ: чужая фирма и неназначенный бухгалтер", () => {
  it("руководитель чужой фирмы не читает и не меняет задачу по прямой ссылке", () => {
    const env = setup();
    const id = env.tasks.t1; // задача фирмы A, компания Chinor
    // В своём рабочем пространстве задача «не найдена»
    expect(code(() => s.getTask(env.outsider, id))).toBe("not_found");
    expect(code(() => s.changeStatus(env.outsider, id, "ready"))).toBe("not_found");
    expect(code(() => s.addChecklistItem(env.outsider, id, "x"))).toBe("not_found");
    expect(code(() => s.setInternalDue(env.outsider, id, "2026-12-30"))).toBe("not_found");
    // С подменённым workspaceId — нет членства
    expect(code(() => s.getTask(env.outsiderSpoofed, id))).toBe("forbidden");
    expect(code(() => s.listTasks(env.outsiderSpoofed))).toBe("forbidden");
    expect(code(() => s.listRecentAudit(env.outsiderSpoofed))).toBe("forbidden");
    // В своих списках чужих задач нет
    expect(s.listTasks(env.outsider, { view: "all" }).map((t) => t.id)).not.toContain(id);
  });

  it("неназначенный бухгалтер не читает и не меняет задачу, журнал и реквизиты подтверждения", () => {
    const env = setup();
    const t1 = env.tasks.t1; // Chinor — назначен Азиз, не Малика
    const t2 = env.tasks.t2; // Chinor, есть реквизиты подтверждения
    expect(code(() => s.getTask(env.malika, t2))).toBe("not_found"); // getTask включает evidence и журнал
    expect(code(() => s.changeStatus(env.malika, t1, "ready"))).toBe("not_found");
    expect(code(() => s.changeStatus(env.malika, t2, "rejected", { reason: "x" }))).toBe("not_found");
    const item = s.getTask(env.aziz, t1).checklist[1];
    expect(code(() => s.toggleChecklistItem(env.malika, t1, item.id, true))).toBe("not_found");
    expect(code(() => s.confirmOfficialDueManually(env.malika, t1, { date: "2026-12-25", sourceRef: "x", checked: true }))).toBe("not_found");

    const visible = s.listTasks(env.malika, { view: "all" });
    expect(visible.every((t) => ["Yulduz", "Oqtosh"].includes(t.company_label))).toBe(true);
    // Фильтр по чужой компании не раскрывает задачи
    expect(s.listTasks(env.malika, { view: "all", companyId: env.companies.chinor })).toHaveLength(0);
    // Журнал: события чужих компаний не видны
    const auditCompanies = new Set(s.listRecentAudit(env.malika, 500).map((a) => a.company_id).filter(Boolean));
    expect(auditCompanies.has(env.companies.chinor)).toBe(false);
    expect(auditCompanies.has(env.companies.bahor)).toBe(false);
    // Компании: только назначенные
    expect(s.listCompanies(env.malika).map((c) => c.short_label).sort()).toEqual(["Oqtosh", "Yulduz"]);
  });

  it("после снятия назначения бухгалтер теряет доступ", () => {
    const env = setup();
    expect(code(() => s.getTask(env.aziz, env.tasks.t1))).toBe("ok");
    s.unassignAccountant(env.manager, env.companies.chinor, env.users.aziz);
    expect(code(() => s.getTask(env.aziz, env.tasks.t1))).toBe("not_found");
    expect(s.getTask(env.manager, env.tasks.t1).task.assignee_id).toBeNull();
  });

  it("действия руководителя недоступны бухгалтеру", () => {
    const env = setup();
    expect(code(() => s.createCompany(env.aziz, { name: "OOO Test" }))).toBe("forbidden");
    expect(code(() => s.assignAccountant(env.aziz, env.companies.yulduz, env.users.aziz))).toBe("forbidden");
    expect(code(() => s.createTask(env.aziz, { companyId: env.companies.chinor, formLabel: "X", periodCode: "M:2026-11", internalDue: "2026-12-20" }))).toBe("forbidden");
  });

  it("нельзя назначить ответственным бухгалтера, не закреплённого за компанией", () => {
    const env = setup();
    expect(code(() => s.reassignTask(env.manager, env.tasks.t1, env.users.malika))).toBe("validation");
    expect(code(() => s.reassignTask(env.manager, env.tasks.t1, env.users.sardor))).toBe("validation");
  });
});
