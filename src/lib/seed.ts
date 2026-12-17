/**
 * Демонстрационные данные. ВСЁ ВЫМЫШЛЕНО: фирмы, люди, ИНН, формы, правило и сроки.
 * Даты строятся относительно «сегодня» по Ташкенту, чтобы демо выглядело одинаково в любой день.
 * Данные создаются через сервисный слой — так журнал и проверки работают так же, как в интерфейсе.
 */
import { randomUUID } from "node:crypto";
import { one, run, type DB } from "./db";
import { LINKS } from "./domain";
import * as s from "./services";
import { addDays, monthCode, quarterCode, tashkentToday } from "./time";

export const DEMO_USERS = {
  dilnoza: { email: "dilnoza@demo.local", name: "Дилноза Каримова" },
  aziz: { email: "aziz@demo.local", name: "Азиз Рахимов" },
  malika: { email: "malika@demo.local", name: "Малика Юсупова" },
  sardor: { email: "sardor@demo.local", name: "Сардор Тошев" },
} as const;

export function isSeeded(db: DB): boolean {
  return !!one(db, "SELECT 1 FROM workspaces LIMIT 1");
}

export function seed(db: DB, now: Date = new Date()) {
  const created = new Date(now.getTime() - 9 * 86_400_000).toISOString();
  const today = tashkentToday(now);
  const ids: Record<string, string> = {};

  for (const [key, u] of Object.entries(DEMO_USERS)) {
    ids[key] = randomUUID();
    run(db, "INSERT INTO users (id, name, email, created_at) VALUES (?,?,?,?)", ids[key], u.name, u.email, created);
  }
  const wsA = randomUUID();
  const wsB = randomUUID();
  run(db, "INSERT INTO workspaces (id, name, created_at) VALUES (?,?,?)", wsA, "Demo Buxgalteriya Servis", created);
  run(db, "INSERT INTO workspaces (id, name, created_at) VALUES (?,?,?)", wsB, "Boshqa Firma (чужая демо-фирма)", created);
  const member = (ws: string, user: string, role: string) =>
    run(db, "INSERT INTO memberships (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)", ws, user, role, created);
  member(wsA, ids.dilnoza, "manager");
  member(wsA, ids.aziz, "accountant");
  member(wsA, ids.malika, "accountant");
  member(wsB, ids.sardor, "manager");

  const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
  const mgr = (daysAgo = 8): s.Ctx => ({ db, userId: ids.dilnoza, workspaceId: wsA, now: at(daysAgo) });
  const acc = (who: "aziz" | "malika", daysAgo: number): s.Ctx => ({ db, userId: ids[who], workspaceId: wsA, now: at(daysAgo) });

  // --- Вымышленное правило (проверено «для демо») и черновик без проверки
  s.publishRuleVersion(mgr(9), {
    ruleKey: "DF-1",
    title: "Демо-форма ДФ-1 (ежемесячная, вымышленная)",
    formCode: "ДФ-1",
    appliesToProfile: "DEMO-A",
    periodType: "month",
    deadlineDays: 20,
    holidayShiftPolicy: "Демо: перенос с выходных не применяется (вымышленное условие)",
    sourceUrl: LINKS.lexEso,
    sourceRef: "Правовая основа ЕСО (ПП-8). Сам срок ДФ-1 вымышлен и нормой не является.",
    portalKey: "hisobot",
    effectiveFrom: "2025-01-01",
    verified: true,
    verificationNote: "Демо: «проверено» только чтобы показать механизм. Не использовать для реальной сдачи.",
  });
  s.publishRuleVersion(mgr(9), {
    ruleKey: "DF-2",
    title: "Демо-форма ДФ-2 (квартальная, черновик)",
    formCode: "ДФ-2",
    appliesToProfile: "DEMO-A",
    periodType: "quarter",
    deadlineDays: 25,
    sourceUrl: LINKS.lexEso,
    sourceRef: "Черновик: применимость и перенос срока не подтверждены.",
    portalKey: "hisobot",
    effectiveFrom: "2025-01-01",
    verified: false,
  });

  // --- Компании (вымышленные)
  const chinor = s.createCompany(mgr(), { name: "OOO «Chinor Servis» (демо)", shortLabel: "Chinor", tin: "300000001", taxProfile: "DEMO-A", profileVerified: true });
  const bahor = s.createCompany(mgr(), { name: "OOO «Bahor Konsalting» (демо)", shortLabel: "Bahor", tin: "300000002", taxProfile: "DEMO-A", profileVerified: true });
  const yulduz = s.createCompany(mgr(), { name: "OOO «Yulduz IT» (демо)", shortLabel: "Yulduz", tin: "300000003", taxProfile: "unknown" });
  const oqtosh = s.createCompany(mgr(), { name: "OOO «Oqtosh Logistika» (демо)", shortLabel: "Oqtosh", tin: "300000004", taxProfile: "DEMO-A", profileVerified: true });
  s.assignAccountant(mgr(), chinor, ids.aziz);
  s.assignAccountant(mgr(), bahor, ids.aziz);
  s.assignAccountant(mgr(), yulduz, ids.malika);
  s.assignAccountant(mgr(), oqtosh, ids.malika);

  const prevMonth = monthCode(today, -1);
  const prev2Month = monthCode(today, -2);
  const checklistDF1 = [
    "Получены первичные документы за период",
    "Получена банковская выписка за период",
    "Данные сверены с учётной системой (1С/1UZ/Excel)",
    "Отчёт подготовлен в учётной системе",
  ];
  const doAll = (c: s.Ctx, taskId: string) => {
    for (const item of s.getTask(c, taskId).checklist) s.toggleChecklistItem(c, taskId, item.id, true);
  };

  // 1) Заблокированная: ждём данные от клиента
  const t1 = s.createTask(mgr(7), {
    companyId: chinor, formLabel: "ДФ-1", periodCode: prevMonth, internalDue: addDays(today, 2),
    assigneeId: ids.aziz, ruleKey: "DF-1", checklist: checklistDF1,
  });
  const t1items = s.getTask(acc("aziz", 5), t1).checklist;
  s.toggleChecklistItem(acc("aziz", 5), t1, t1items[0].id, true);
  s.changeStatus(acc("aziz", 4), t1, "waiting_data", {
    waitingNote: "Банковская выписка за период — запросить у директора клиента",
  });

  // 2) С подтверждением приёма (позапрошлый месяц)
  const t2 = s.createTask(mgr(8), {
    companyId: chinor, formLabel: "ДФ-1", periodCode: prev2Month, internalDue: addDays(today, -25),
    assigneeId: ids.aziz, ruleKey: "DF-1", checklist: checklistDF1,
  });
  doAll(acc("aziz", 7), t2);
  s.changeStatus(acc("aziz", 7), t2, "ready");
  s.changeStatus(acc("aziz", 6), t2, "submitted", { submittedOn: addDays(today, -6), submissionNote: "Подано вручную на портале" });
  s.changeStatus(acc("aziz", 5), t2, "accepted", {
    reference: "DEMO-ACK-000123", acceptedOn: addDays(today, -5), portalChecked: true,
    evidenceNote: "Статус «принят» сверен на портале (демо-реквизиты)",
  });

  // 3) Просроченная по официальному сроку и отклонённая — нужна доработка
  const t3 = s.createTask(mgr(8), {
    companyId: bahor, formLabel: "ДФ-1", periodCode: prev2Month, internalDue: addDays(today, -30),
    assigneeId: ids.aziz, ruleKey: "DF-1", checklist: checklistDF1,
  });
  doAll(acc("aziz", 7), t3);
  s.changeStatus(acc("aziz", 7), t3, "ready");
  s.changeStatus(acc("aziz", 6), t3, "submitted", { submittedOn: addDays(today, -6) });
  s.changeStatus(acc("aziz", 3), t3, "rejected", { reason: "Демо: на портале указан отказ — не совпадает итоговая строка раздела 2" });

  // 4) Готово к подаче
  const t4 = s.createTask(mgr(6), {
    companyId: bahor, formLabel: "ДФ-1", periodCode: prevMonth, internalDue: addDays(today, 4),
    assigneeId: ids.aziz, ruleKey: "DF-1", checklist: checklistDF1,
  });
  doAll(acc("aziz", 2), t4);
  s.changeStatus(acc("aziz", 2), t4, "ready");

  // 5) Неизвестный профиль: официального срока нет; внутренний срок уже прошёл -> просрочено
  s.createTask(mgr(6), {
    companyId: yulduz, formLabel: "Ежемесячная форма (ярлык уточняется)", periodCode: prevMonth,
    internalDue: addDays(today, -2), assigneeId: ids.malika, ruleKey: "DF-1", portalKey: "hisobot",
    checklist: ["Уточнить налоговый профиль клиента", "Получены первичные документы", "Отчёт подготовлен"],
  });

  // 6) Подано, но приём ещё не подтверждён
  const t6 = s.createTask(mgr(6), {
    companyId: oqtosh, formLabel: "ДФ-1", periodCode: prevMonth, internalDue: addDays(today, 1),
    assigneeId: ids.malika, ruleKey: "DF-1", checklist: checklistDF1.slice(0, 2),
  });
  doAll(acc("malika", 2), t6);
  s.changeStatus(acc("malika", 2), t6, "ready");
  s.changeStatus(acc("malika", 1), t6, "submitted", { submittedOn: addDays(today, -1) });

  // 7) Правило-черновик (не проверено): официальный срок не выдаётся
  s.createTask(mgr(5), {
    companyId: oqtosh, formLabel: "ДФ-2", periodCode: quarterCode(today, -1), internalDue: addDays(today, 6),
    assigneeId: ids.malika, ruleKey: "DF-2", checklist: ["Собраны данные за квартал", "Отчёт подготовлен"],
  });

  // --- Чужая фирма (для проверки изоляции)
  const ctxB: s.Ctx = { db, userId: ids.sardor, workspaceId: wsB, now: at(5) };
  const begona = s.createCompany(ctxB, { name: "OOO «Begona» (чужая демо-компания)", shortLabel: "Begona", taxProfile: "unknown" });
  s.createTask(ctxB, { companyId: begona, formLabel: "Ручная задача", periodCode: prevMonth, internalDue: addDays(today, 3), checklist: ["Пункт"] });

  return { users: ids, workspaces: { a: wsA, b: wsB }, companies: { chinor, bahor, yulduz, oqtosh, begona }, tasks: { t1, t2, t3, t4, t6 } };
}
