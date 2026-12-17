import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/domain";
import * as s from "@/lib/services";
import { addDays, quarterCode, tashkentToday } from "@/lib/time";
import { NOW, setup } from "./helpers";

const err = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.key;
    throw e;
  }
  return "ok";
};

describe("подтверждение приёма", () => {
  it("нельзя без реквизитов и без отметки о сверке на портале", () => {
    const env = setup();
    const id = setupSubmitted(env);
    const today = tashkentToday(NOW);
    expect(err(() => s.changeStatus(env.aziz, id, "accepted", { acceptedOn: today, portalChecked: true }))).toBe("err.reference_required");
    expect(err(() => s.changeStatus(env.aziz, id, "accepted", { reference: "  ", acceptedOn: today, portalChecked: true }))).toBe("err.reference_required");
    expect(err(() => s.changeStatus(env.aziz, id, "accepted", { reference: "ACK-1", acceptedOn: today }))).toBe("err.portal_check_required");
    expect(err(() => s.changeStatus(env.aziz, id, "accepted", { reference: "ACK-1", acceptedOn: today, portalChecked: false }))).toBe("err.portal_check_required");
    expect(err(() => s.changeStatus(env.aziz, id, "accepted", { reference: "ACK-1", portalChecked: true }))).toBe("err.accepted_on_required");
    expect(s.getTask(env.aziz, id).task.status).toBe("submitted");
    expect(s.getTask(env.aziz, id).evidence).toHaveLength(0);

    s.changeStatus(env.aziz, id, "accepted", { reference: "ACK-1", acceptedOn: today, portalChecked: true });
    const after = s.getTask(env.aziz, id);
    expect(after.task.status).toBe("accepted");
    expect(after.evidence).toHaveLength(1);
    expect(after.evidence[0]).toMatchObject({ reference: "ACK-1", attempt: 1, portal_checked: 1, current: true });
    // Журнал фиксирует автора, время и суть
    const ev = after.audit.find((a) => a.action === "task.status" && a.details.to === "accepted")!;
    expect(ev.actor_name).toBe("Азиз Рахимов");
    expect(ev.at).toBe(NOW.toISOString());
    expect(ev.details).toMatchObject({ from: "submitted", reference: "ACK-1" });
  });

  it("БД сама не принимает подтверждение без отметки о сверке", () => {
    const env = setup();
    expect(() =>
      env.db
        .prepare("INSERT INTO evidence (id, task_id, attempt, reference, accepted_on, portal_checked, recorded_by, recorded_at) VALUES ('x', ?, 1, 'R', '2026-12-01', 0, ?, '2026')")
        .run(env.tasks.t1, env.users.aziz),
    ).toThrow();
  });

  it("принятый статус нельзя выставить в обход порядка (из «Новая»/«Готово»)", () => {
    const env = setup();
    const p = { reference: "ACK-1", acceptedOn: tashkentToday(NOW), portalChecked: true };
    expect(err(() => s.changeStatus(env.aziz, env.tasks.t4, "accepted", p))).toBe("err.transition_not_allowed");
  });
});

describe("отказ и повторная подача", () => {
  it("отказ требует причину, допускает исправление и повторную подачу; прежнее подтверждение не переносится", () => {
    const env = setup();
    const id = env.tasks.t2; // уже принят, попытка 1
    expect(err(() => s.changeStatus(env.aziz, id, "rejected", {}))).toBe("err.reason_required");
    s.changeStatus(env.aziz, id, "rejected", { reason: "Портал сообщил об ошибке" });
    let v = s.getTask(env.aziz, id);
    expect(v.task.status).toBe("rejected");
    expect(v.task.rejection_reason).toBe("Портал сообщил об ошибке");
    expect(v.evidence[0].current).toBe(false); // подтверждение попытки 1 больше не действует

    // Повторная работа -> попытка 2
    s.changeStatus(env.aziz, id, "ready");
    v = s.getTask(env.aziz, id);
    expect(v.task.attempt).toBe(2);
    expect(v.task.submitted_on).toBeNull();
    const today = tashkentToday(NOW);
    s.changeStatus(env.aziz, id, "submitted", { submittedOn: today });
    // Нельзя «принять» без новых реквизитов — старые не засчитываются
    expect(err(() => s.changeStatus(env.aziz, id, "accepted", { acceptedOn: today, portalChecked: true }))).toBe("err.reference_required");
    s.changeStatus(env.aziz, id, "accepted", { reference: "ACK-2", acceptedOn: today, portalChecked: true });
    v = s.getTask(env.aziz, id);
    expect(v.task.status).toBe("accepted");
    expect(v.evidence.map((e) => [e.reference, e.attempt, e.current])).toEqual(
      expect.arrayContaining([
        ["ACK-2", 2, true],
        ["DEMO-ACK-000123", 1, false],
      ]),
    );
  });

  it("«Ждём данные» требует описания, «Готово» — закрытого чек-листа", () => {
    const env = setup();
    const id = env.tasks.t1; // ждём данные, чек-лист не закрыт
    expect(err(() => s.changeStatus(env.aziz, id, "ready"))).toBe("err.checklist_incomplete");
    s.changeStatus(env.aziz, id, "new");
    expect(err(() => s.changeStatus(env.aziz, id, "waiting_data", { waitingNote: " " }))).toBe("err.waiting_note_required");
  });
});

describe("правила и официальные сроки", () => {
  it("непроверенное правило не выдаёт официальный срок", () => {
    const env = setup();
    const id = s.createTask(env.manager, {
      companyId: env.companies.chinor, formLabel: "ДФ-2", periodCode: quarterCode(tashkentToday(NOW), -1),
      internalDue: "2026-12-28", ruleKey: "DF-2",
    });
    const v = s.getTask(env.manager, id);
    expect(v.task.official_due).toBeNull();
    expect(v.resolution?.missing).toContain("rule_unverified");
    expect(v.task.effective_due).toBe("2026-12-28"); // для очереди используется внутренний срок
  });

  it("неизвестный профиль компании — срок не выдаётся даже по проверенному правилу", () => {
    const env = setup();
    const t = s.listTasks(env.manager, { view: "all", companyId: env.companies.yulduz })[0];
    expect(t.official_due).toBeNull();
    expect(t.official_missing).toContain("profile_unknown");
  });

  it("проверенное правило с подтверждённым профилем выдаёт срок и сохраняет ссылку на версию", () => {
    const env = setup();
    const v = s.getTask(env.manager, env.tasks.t1);
    expect(v.task.official_due).toBe("2026-12-20"); // период 11.2026: 30.11 + 20 дней (вымышленное правило)
    expect(v.task.official_due_source).toBe("rule");
    expect(v.rule?.rule_key).toBe("DF-1");
    expect(v.rule?.version).toBe(1);
  });

  it("новая версия правила не переписывает прошлые сроки, открытые задачи идут на перепроверку", () => {
    const env = setup();
    const before = Object.fromEntries(s.listTasks(env.manager, { view: "all" }).map((t) => [t.id, t.official_due]));
    const base = s.listRules(env.manager).find((r) => r.rule_key === "DF-1")!;
    s.publishRuleVersion(env.manager, {
      ruleKey: "DF-1", title: base.title, formCode: base.form_code, appliesToProfile: "DEMO-A", periodType: "month",
      deadlineDays: 25, holidayShiftPolicy: "демо", sourceUrl: base.source_url, sourceRef: base.source_ref,
      portalKey: "hisobot", effectiveFrom: base.effective_from, verified: true, verificationNote: "демо v2",
    });
    const after = s.listTasks(env.manager, { view: "all" });
    for (const t of after) expect(t.official_due).toBe(before[t.id]); // снимок не изменился

    const flagged = after.filter((t) => t.needs_recheck).map((t) => t.id).sort();
    // t1 (ждём данные), t3 (отклонено), t4 (готово), Yulduz (новая) — открытые по DF-1; t2 (принято) и t6 (подано) — нет
    expect(flagged).toContain(env.tasks.t1);
    expect(flagged).toContain(env.tasks.t3);
    expect(flagged).toContain(env.tasks.t4);
    expect(flagged).not.toContain(env.tasks.t2);
    expect(flagged).not.toContain(env.tasks.t6);

    // Перепроверка: «оставить» сохраняет прежний срок, «пересчитать» берёт v2
    s.resolveRecheck(env.aziz, env.tasks.t4, "keep");
    expect(s.getTask(env.aziz, env.tasks.t4).task.official_due).toBe(before[env.tasks.t4]);
    s.resolveRecheck(env.aziz, env.tasks.t1, "apply");
    const t1 = s.getTask(env.aziz, env.tasks.t1);
    expect(t1.task.official_due).toBe(addDays(before[env.tasks.t1]!, 5));
    expect(t1.rule?.version).toBe(2);
    // Принятая задача по-прежнему ссылается на v1
    expect(s.getTask(env.manager, env.tasks.t2).rule?.version).toBe(1);
  });

  it("ручное подтверждение срока требует источник и отметку о сверке", () => {
    const env = setup();
    const yulduzTask = s.listTasks(env.malika, { view: "all", companyId: env.companies.yulduz })[0].id;
    expect(err(() => s.confirmOfficialDueManually(env.malika, yulduzTask, { date: "2026-12-25", sourceRef: "", checked: true }))).toBe("err.source_ref_required");
    expect(err(() => s.confirmOfficialDueManually(env.malika, yulduzTask, { date: "2026-12-25", sourceRef: "п. X", checked: false }))).toBe("err.manual_due_check_required");
    s.confirmOfficialDueManually(env.malika, yulduzTask, { date: "2026-12-25", sourceRef: "п. X", checked: true });
    expect(s.getTask(env.malika, yulduzTask).task).toMatchObject({ official_due: "2026-12-25", official_due_source: "manual" });
  });
});

describe("просрочка по Asia/Tashkent", () => {
  it("считается по дате в Ташкенте, а не по UTC", () => {
    // 15.12.2026 19:30 UTC = 16.12.2026 00:30 в Ташкенте (UTC+5)
    const lateEvening = new Date("2026-12-15T19:30:00Z");
    const env = setup(lateEvening);
    const id = s.createTask(env.manager, {
      companyId: env.companies.yulduz, formLabel: "Ручная", periodCode: "M:2026-11", internalDue: "2026-12-15",
    });
    const atUtcSameDay = env.ctx(env.users.dilnoza, env.workspaces.a, lateEvening);
    expect(lateEvening.toISOString().slice(0, 10)).toBe("2026-12-15"); // по UTC ещё 15-е
    expect(s.getTask(atUtcSameDay, id).task.overdue).toBe(true); // а в Ташкенте уже 16-е
    expect(s.listTasks(atUtcSameDay, { view: "overdue" }).map((t) => t.id)).toContain(id);

    // За минуту до ташкентской полуночи — ещё не просрочено
    const beforeMidnight = env.ctx(env.users.dilnoza, env.workspaces.a, new Date("2026-12-15T18:59:00Z"));
    expect(s.getTask(beforeMidnight, id).task.overdue).toBe(false);
  });

  it("просрочка — признак, а не статус; поданная задача не считается просроченной", () => {
    const env = setup();
    const overdue = s.listTasks(env.manager, { view: "overdue" });
    expect(overdue.length).toBeGreaterThanOrEqual(1);
    for (const t of overdue) expect(["new", "waiting_data", "ready", "rejected"]).toContain(t.status);
  });
});

function setupSubmitted(env: ReturnType<typeof setup>) {
  const id = env.tasks.t4; // «Готово к подаче»
  s.changeStatus(env.aziz, id, "submitted", { submittedOn: tashkentToday(NOW) });
  return id;
}
