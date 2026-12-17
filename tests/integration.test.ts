import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/domain";
import {
  classifyStatus,
  decodeBytes,
  guessMapping,
  normForm,
  parseCsv,
  parseDateLoose,
  parsePeriodLoose,
  parseYesNo,
  toCsv,
} from "@/lib/imports";
import * as w from "@/lib/assistant/work";
import * as s from "@/lib/services";
import { setup } from "./helpers";

const err = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.key;
    throw e;
  }
  return "ok";
};
const csv = (rows: string[][]) => new TextEncoder().encode(toCsv(rows));

describe("разбор файлов", () => {
  it("CSV: разделитель, кавычки, BOM, windows-1251", () => {
    expect(parseCsv('a;b\r\n"x;1";"say ""hi"""\r\n\r\n')).toEqual({ headers: ["a", "b"], rows: [["x;1", 'say "hi"']], truncated: false });
    expect(parseCsv("a,b\n1,2").rows).toEqual([["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2").rows).toEqual([["1", "2"]]);
    expect(decodeBytes(new TextEncoder().encode("\uFEFFИНН;Период")).text).toBe("ИНН;Период");
    // «ИНН» в windows-1251
    const cp1251 = new Uint8Array([0xc8, 0xcd, 0xcd]);
    expect(decodeBytes(cp1251)).toEqual({ text: "ИНН", encoding: "windows-1251" });
  });

  it("периоды, даты, да/нет, статусы и формы в вольной записи", () => {
    for (const [inp, out] of [
      ["M:2026-11", "M:2026-11"], ["2026-11", "M:2026-11"], ["11.2026", "M:2026-11"], ["30.11.2026", "M:2026-11"],
      ["Ноябрь 2026", "M:2026-11"], ["noyabr 2026", "M:2026-11"], ["Q4 2026", "Q:2026-4"], ["4 кв. 2026", "Q:2026-4"],
      ["IV квартал 2026", "Q:2026-4"], ["2026 4-chorak", "Q:2026-4"], ["13.2026", null], ["вчера", null],
    ] as const) expect(parsePeriodLoose(inp)).toBe(out);
    expect(parseDateLoose("01.12.2026")).toBe("2026-12-01");
    expect(parseDateLoose("2026-12-01 10:00")).toBe("2026-12-01");
    expect(parseDateLoose("31.02.2026")).toBeNull();
    expect([parseYesNo("Да"), parseYesNo("yoʻq"), parseYesNo("+"), parseYesNo("")]).toEqual([true, false, true, null]);
    expect(classifyStatus("Принят")).toBe("accepted");
    expect(classifyStatus("Не принят: ошибка")).toBe("rejected");
    expect(classifyStatus("Qabul qilindi")).toBe("accepted");
    expect(classifyStatus("Отправлен")).toBe("submitted");
    expect(classifyStatus("Черновик")).toBeNull();
    expect(normForm("ДФ-1")).toBe(normForm("df 1"));
  });

  it("подсказка сопоставления по заголовкам", () => {
    const m = guessMapping("report_statuses", ["ИНН", "Наименование", "Отчёт", "Период", "Статус", "Дата", "Номер квитанции", "Комментарий"]);
    expect(m).toMatchObject({ tin: 0, form: 2, period: 3, status: 4, date: 5, reference: 6, reason: 7 });
    const r = guessMapping("onec_readiness", ["ИНН", "Период", "Первичные документы", "Банковская выписка", "Сверка выполнена", "Отчёт подготовлен"]);
    expect(r).toMatchObject({ tin: 0, period: 1, primary_docs: 2, bank_statement: 3, reconciled: 4, report_prepared: 5 });
  });
});

describe("ассистент: файл готовности из 1С", () => {
  it("сам отмечает пункты, переводит в «Готово к подаче» и готовит запрос клиенту", () => {
    const env = setup();
    const id = w.createSampleImport(env.manager, "onec_readiness");
    const r = w.processImport(env.manager, id);
    expect(r.unknownCompany).toBe(1); // строка «не нашего» ИНН не раскрывается и не применяется
    expect(r.movedReady).toBeGreaterThanOrEqual(1);
    expect(r.movedWaiting).toBe(1);

    const t1 = s.getTask(env.aziz, env.tasks.t1);
    expect(t1.task.status).toBe("ready");
    const tick = t1.audit.find((a) => a.action === "task.checklist" && a.details.via === "assistant")!;
    expect(tick.details.source).toBe("demo-1c-gotovnost.csv");
    expect(tick.actor_name).toBe("Дилноза Каримова"); // действие записано от имени запустившего

    const yulduz = s.listTasks(env.malika, { view: "all" }).find((t) => t.company_label === "Yulduz")!;
    expect(yulduz.status).toBe("waiting_data");
    const req = w.listProposals(env.malika, { taskId: yulduz.id });
    expect(req.map((p) => p.kind)).toEqual(["request_data"]);
    // Повторная обработка не плодит дубли
    w.processImport(env.manager, id);
    expect(w.listProposals(env.malika, { taskId: yulduz.id })).toHaveLength(1);
  });

  it("бухгалтер обрабатывает только свои компании; чужие строки — как неизвестные", () => {
    const env = setup();
    const file = w.sampleFile(env.manager, "onec_readiness");
    const id = w.createImport(env.malika, { kind: "onec_readiness", fileName: file.fileName, bytes: file.bytes });
    const r = w.processImport(env.malika, id);
    expect(s.getTask(env.aziz, env.tasks.t1).task.status).toBe("waiting_data"); // компания Азиза не тронута
    expect(r.unknownCompany).toBe(2);
    // Чужую партию не видят ни другой бухгалтер, ни чужая фирма
    expect(err(() => w.getImport(env.aziz, id))).toBe("err.not_found");
    expect(err(() => w.getImport(env.outsiderSpoofed, id))).toBe("err.not_member");
    expect(err(() => w.getImport(env.outsider, id))).toBe("err.not_found");
    expect(w.getImport(env.manager, id).id).toBe(id);
  });

  it("ассистент не снимает отметки и не трогает задачи после отказа", () => {
    const env = setup();
    const t1 = s.getTask(env.aziz, env.tasks.t1);
    const id = w.createImport(env.aziz, {
      kind: "onec_readiness",
      fileName: "x.csv",
      bytes: csv([["ИНН", "Период", "Первичные документы", "Банковская выписка"], ["300000001", t1.task.period_code, "Нет", "Нет"]]),
    });
    w.processImport(env.aziz, id);
    const after = s.getTask(env.aziz, env.tasks.t1);
    expect(after.checklist[0].done).toBe(1);
    expect(after.task.status).toBe("waiting_data");
  });
});

describe("ассистент: статусы из кабинета", () => {
  it("готовит предложения; официальный статус ставит человек с отметкой о сверке", () => {
    const env = setup();
    const id = w.createSampleImport(env.manager, "report_statuses");
    const r = w.processImport(env.manager, id);
    expect(r.alreadyDone).toBe(2); // уже подтверждённая и уже отклонённая
    expect(r.unknownCompany).toBe(1);
    const props = w.listProposals(env.malika);
    const accept = props.find((p) => p.kind === "confirm_accepted" && p.task_id === env.tasks.t6)!;
    expect(accept.payload.reference).toMatch(/^DEMO-ACK-/);
    expect(s.getTask(env.malika, env.tasks.t6).task.status).toBe("submitted"); // сам ассистент ничего не подтвердил

    expect(err(() => w.applyProposal(env.malika, accept.id, {}))).toBe("err.portal_check_required");
    expect(err(() => w.applyProposal(env.aziz, accept.id, { portalChecked: true }))).toBe("err.not_found");
    w.applyProposal(env.malika, accept.id, { portalChecked: true });
    const t6 = s.getTask(env.malika, env.tasks.t6);
    expect(t6.task.status).toBe("accepted");
    expect(t6.evidence[0].reference).toBe(accept.payload.reference);
    expect(t6.audit[0].details).toMatchObject({ via: "assistant", source: "demo-statusy-otchetov.csv" });
    expect(t6.audit[0].actor_name).toBe("Малика Юсупова");
    expect(err(() => w.applyProposal(env.malika, accept.id, { portalChecked: true }))).toBe("err.proposal_closed");

    const submit = w.listProposals(env.aziz).find((p) => p.kind === "mark_submitted" && p.task_id === env.tasks.t4)!;
    w.applyProposal(env.aziz, submit.id);
    expect(s.getTask(env.aziz, env.tasks.t4).task.status).toBe("submitted");
  });

  it("отказ из кабинета для задачи без готового чек-листа требует сначала закрыть чек-лист", () => {
    const env = setup();
    const t1 = s.getTask(env.aziz, env.tasks.t1);
    const id = w.createImport(env.aziz, {
      kind: "report_statuses",
      fileName: "st.csv",
      bytes: csv([["ИНН", "Форма", "Период", "Статус", "Причина"], ["300000001", "ДФ-1", t1.task.period_code, "Отклонён", "Ошибка в строке 010"]]),
    });
    expect(w.processImport(env.aziz, id).proposals).toBe(1);
    const p = w.listProposals(env.aziz, { taskId: env.tasks.t1 })[0];
    expect(err(() => w.applyProposal(env.aziz, p.id, { date: "2026-12-16" }))).toBe("err.proposal_checklist_first");
    expect(s.getTask(env.aziz, env.tasks.t1).task.status).toBe("waiting_data"); // откат целиком
    w.dismissProposal(env.aziz, p.id);
    expect(w.listProposals(env.aziz, { taskId: env.tasks.t1 })).toHaveLength(0);
  });
});

describe("ассистент: подсказки без файлов", () => {
  it("готовые чек-листы → «Готово к подаче» одним действием; устаревшие подсказки отклоняются", () => {
    const env = setup();
    for (const it of s.getTask(env.aziz, env.tasks.t1).checklist) s.toggleChecklistItem(env.aziz, env.tasks.t1, it.id, true);
    const sug = w.listSuggestions(env.aziz).filter((x) => x.kind === "set_ready");
    expect(sug.map((x) => x.task.id)).toEqual([env.tasks.t1]);
    expect(w.listSuggestions(env.malika).some((x) => x.task.id === env.tasks.t1)).toBe(false);
    expect(w.applySafeSuggestions(env.aziz)).toBe(1);
    expect(s.getTask(env.aziz, env.tasks.t1).task.status).toBe("ready");
    expect(err(() => w.applySuggestion(env.aziz, "set_ready", env.tasks.t1))).toBe("err.suggestion_stale");
    expect(w.listSuggestions(env.malika).some((x) => x.kind === "check_portal")).toBe(false); // подано вчера — рано
  });
});

describe("миграция сохранённой базы", () => {
  it("база прежней версии получает ключи пунктов чек-листа, как новые задачи", async () => {
    const { openDb, migrate, run, all } = await import("@/lib/db");
    const { MIGRATIONS } = await import("@/lib/migrations");
    const { inferAutoKey } = await import("@/lib/domain");
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
    db.exec(MIGRATIONS[0].sql);
    run(db, "INSERT INTO schema_migrations VALUES ('001_init', 'x')");
    run(db, "INSERT INTO users (id, name, email, created_at) VALUES ('u','U','u@x','x')");
    run(db, "INSERT INTO workspaces (id, name, created_at) VALUES ('w','W','x')");
    run(db, "INSERT INTO companies (id, workspace_id, name, short_label, created_at) VALUES ('c','w','C','C','x')");
    run(
      db,
      `INSERT INTO report_tasks (id, workspace_id, company_id, form_label, period_code, period_type, period_start, period_end,
         status, attempt, internal_due, created_by, created_at, updated_at)
       VALUES ('t','w','c','F','M:2026-11','month','2026-11-01','2026-11-30','new',1,'2026-12-20','u','x','x')`,
    );
    const texts = [
      "Получены первичные документы за период", "Получена банковская выписка за период",
      "Данные сверены с учётной системой (1С/1UZ/Excel)", "Отчёт подготовлен в учётной системе",
      "Первичные документы", "Bank koʻchirmasi olindi", "Уточнить налоговый профиль клиента", "Период закрыт в 1С",
    ];
    texts.forEach((text, i) => run(db, "INSERT INTO checklist_items (id, task_id, position, text) VALUES (?,?,?,?)", `i${i}`, "t", i, text));
    migrate(db);
    const rows = all<{ text: string; auto_key: string | null }>(db, "SELECT text, auto_key FROM checklist_items ORDER BY position");
    expect(rows.map((r) => r.auto_key)).toEqual(texts.map((x) => inferAutoKey(x)));
    expect(rows.map((r) => r.auto_key)).toEqual([
      "primary_docs", "bank_statement", "reconciled", "report_prepared", "primary_docs", "bank_statement", null, "period_closed",
    ]);
  });
});
