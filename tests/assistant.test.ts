import { describe, expect, it } from "vitest";
import { LocalAssistant, buildFacts } from "@/lib/assistant";
import { makeT } from "@/lib/i18n";
import * as s from "@/lib/services";
import { setup } from "./helpers";

describe("ассистент", () => {
  it("получает только разрешённые поля, компании — под псевдонимами", () => {
    const env = setup();
    const tasks = s.listTasks(env.manager, { view: "all" });
    const { facts } = buildFacts(tasks, s.todayOf(env.manager), { includeFreeText: false });
    const json = JSON.stringify(facts);
    expect(json).not.toMatch(/Chinor|Bahor|Yulduz|Oqtosh|300000/); // ни названий, ни ИНН
    expect(json).not.toContain("выписка"); // свободный текст не уходит внешнему адаптеру
    expect(Object.keys(facts.tasks[0]).sort()).toEqual(
      ["assignee", "companyAlias", "daysLeft", "form", "internalDue", "needsRecheck", "officialDue", "officialDueMissing", "overdue", "periodCode", "ref", "status"].sort(),
    );
  });

  it("без проверенного правила отвечает «нужно проверить» и называет, чего не хватает", async () => {
    const env = setup();
    const tasks = s.listTasks(env.manager, { view: "all" });
    const { facts } = buildFacts(tasks, s.todayOf(env.manager), { includeFreeText: true });
    const a = await new LocalAssistant().answer("deadline_gaps", facts, makeT("ru"));
    expect(a.items.length).toBe(2); // Yulduz (профиль неизвестен) и ДФ-2 (правило не проверено)
    expect(a.items.map((i) => i.text).join("\n")).toMatch(/нужно проверить: .*неизвестен налоговый профиль/);
    expect(a.items.map((i) => i.text).join("\n")).toMatch(/правило не проверено/);
  });

  it("черновики запросов клиентам строятся по задачам «Ждём данные»", async () => {
    const env = setup();
    const { facts } = buildFacts(s.listTasks(env.manager, { view: "all" }), s.todayOf(env.manager), { includeFreeText: true });
    const a = await new LocalAssistant().answer("data_requests", facts, makeT("uz"));
    expect(a.drafts).toHaveLength(1);
    expect(a.drafts[0].text).toContain("Банковская выписка"); // свободный текст — только локальному адаптеру
    expect(a.drafts[0].text).toContain("Assalomu alaykum");
  });
});
