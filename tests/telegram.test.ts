import { describe, expect, it } from "vitest";
import * as w from "@/lib/assistant/work";
import * as s from "@/lib/services";
import { handleUpdate, sendDueDigests, type TgApi, type TgUpdate } from "@/lib/telegram/bot";
import { createLinkCode, getLink, unlink } from "@/lib/telegram/link";
import { NOW, setup } from "./helpers";

type Sent = { chatId: string; html: string; buttons?: { text: string; callback_data: string }[][] };

function fakeApi() {
  const sent: Sent[] = [];
  const answers: { id: string; text?: string }[] = [];
  const cleared: number[] = [];
  const api: TgApi = {
    sendMessage: async (chatId, html, opts) => void sent.push({ chatId, html, buttons: opts?.buttons }),
    answerCallbackQuery: async (id, text) => void answers.push({ id, text }),
    clearButtons: async (_c, id) => void cleared.push(id),
  };
  return { api, sent, answers, cleared, last: () => sent[sent.length - 1] };
}

let uid = 1;
const msg = (chatId: number, text: string, type = "private"): TgUpdate => ({
  update_id: uid++,
  message: { message_id: uid, chat: { id: chatId, type }, text },
});
const press = (chatId: number, data: string, messageId = 77): TgUpdate => ({
  update_id: uid++,
  callback_query: { id: `q${uid}`, data, message: { message_id: messageId, chat: { id: chatId, type: "private" } } },
});

describe("Telegram: привязка", () => {
  it("одноразовый код из кабинета привязывает чат к сотруднику", async () => {
    const env = setup();
    const tg = fakeApi();
    const opts = { now: NOW };
    await handleUpdate(env.db, tg.api, msg(1001, "/today"), opts);
    expect(tg.last().html).toContain("/start");
    expect(tg.last().html).not.toContain("Chinor"); // без привязки — никаких данных

    const { code } = createLinkCode(env.aziz);
    await handleUpdate(env.db, tg.api, msg(1001, `/start ${code.toLowerCase()}`), opts);
    expect(tg.last().html).toContain("Азиз Рахимов");
    expect(getLink(env.aziz)?.chat_id).toBe("1001");
    // Повторно тот же код — не работает
    await handleUpdate(env.db, tg.api, msg(1002, `/start ${code}`), opts);
    expect(tg.last().html).toMatch(/неверный|использован/);
    // Устаревший код
    const old = createLinkCode(env.malika).code;
    await handleUpdate(env.db, tg.api, msg(1003, old), { now: new Date(NOW.getTime() + 11 * 60_000) });
    expect(tg.last().html).toMatch(/устарел/);
    expect(getLink(env.malika)).toBeNull();
  });

  it("группы не обслуживаются; отключение из кабинета и из бота", async () => {
    const env = setup();
    const tg = fakeApi();
    const { code } = createLinkCode(env.aziz);
    await handleUpdate(env.db, tg.api, msg(-500, `/start ${code}`, "group"), { now: NOW });
    expect(getLink(env.aziz)).toBeNull();
    await handleUpdate(env.db, tg.api, msg(1001, `/start ${code}`), { now: NOW });
    unlink(env.aziz);
    await handleUpdate(env.db, tg.api, msg(1001, "/tasks"), { now: NOW });
    expect(tg.last().html).not.toContain("Chinor");
    const again = createLinkCode(env.aziz).code;
    await handleUpdate(env.db, tg.api, msg(1001, `/start ${again}`), { now: NOW });
    await handleUpdate(env.db, tg.api, msg(1001, "/stop"), { now: NOW });
    expect(getLink(env.aziz)).toBeNull();
  });
});

describe("Telegram: работа", () => {
  async function linked(env: ReturnType<typeof setup>, who: "aziz" | "malika" | "manager", chat: number) {
    const tg = fakeApi();
    await handleUpdate(env.db, tg.api, msg(chat, `/start ${createLinkCode(env[who]).code}`), { now: NOW });
    return tg;
  }

  it("сводка и задачи — только по своим компаниям", async () => {
    const env = setup();
    const tg = await linked(env, "aziz", 1001);
    await handleUpdate(env.db, tg.api, msg(1001, "/today"), { now: NOW, webUrl: "https://example.test" });
    const d = tg.last().html;
    expect(d).toContain("Bahor"); // просрочено
    expect(d).toContain("Chinor"); // ждём данные
    expect(d).not.toContain("Yulduz");
    expect(d).not.toContain("Begona");
    expect(d).toContain("https://example.test");
    await handleUpdate(env.db, tg.api, msg(1001, "/tasks"), { now: NOW });
    expect(tg.last().html).not.toContain("Oqtosh");
  });

  it("внутренний шаг — кнопкой; официальные статусы — только в кабинете", async () => {
    const env = setup();
    for (const it of s.getTask(env.aziz, env.tasks.t1).checklist) s.toggleChecklistItem(env.aziz, env.tasks.t1, it.id, true);
    w.processImport(env.manager, w.createSampleImport(env.manager, "report_statuses"));
    const tg = await linked(env, "aziz", 1001);
    await handleUpdate(env.db, tg.api, msg(1001, "/assistant"), { now: NOW });
    const ready = tg.sent.find((m) => m.buttons?.[0][0].callback_data === `s:set_ready:${env.tasks.t1}`)!;
    expect(ready).toBeTruthy();
    // Официальное предложение показано списком, без кнопки
    const official = tg.sent.find((m) => m.html.includes("Ждут подтверждения в кабинете"))!;
    expect(official.buttons).toBeUndefined();
    expect(tg.sent.some((m) => m.buttons?.some((r) => r.some((b) => b.callback_data.startsWith("p:") && m.html.includes("Отчёт"))))).toBe(false);

    await handleUpdate(env.db, tg.api, press(1001, `s:set_ready:${env.tasks.t1}`), { now: NOW });
    expect(tg.answers.at(-1)?.text).toContain("Готово");
    expect(tg.cleared).toEqual([77]);
    const t1 = s.getTask(env.aziz, env.tasks.t1);
    expect(t1.task.status).toBe("ready");
    expect(t1.audit[0]).toMatchObject({ actor_name: "Азиз Рахимов", details: { via: "assistant" } });
    // Повторное нажатие — подсказка уже неактуальна
    await handleUpdate(env.db, tg.api, press(1001, `s:set_ready:${env.tasks.t1}`), { now: NOW });
    expect(tg.answers.at(-1)?.text).toMatch(/неактуальна/);

    // Подделанная кнопка: официальное предложение через бота не применяется
    const p = w.listProposals(env.aziz).find((x) => x.kind === "mark_submitted")!;
    await handleUpdate(env.db, tg.api, press(1001, `p:${p.id}`), { now: NOW });
    expect(tg.answers.at(-1)?.text).toMatch(/только в веб-кабинете/);
    expect(s.getTask(env.aziz, p.task_id).task.status).toBe("ready");
    // Подделанная кнопка на чужую задачу
    const yulduz = s.listTasks(env.malika, { view: "all" }).find((x) => x.company_label === "Yulduz")!;
    await handleUpdate(env.db, tg.api, press(1001, `s:set_ready:${yulduz.id}`), { now: NOW });
    expect(tg.answers.at(-1)?.text).toMatch(/неактуальна/);
  });

  it("черновик запроса клиенту и отметка об отправке", async () => {
    const env = setup();
    w.processImport(env.manager, w.createSampleImport(env.manager, "onec_readiness"));
    const tg = await linked(env, "malika", 2002);
    await handleUpdate(env.db, tg.api, msg(2002, "/assistant"), { now: NOW });
    const card = tg.sent.find((m) => m.buttons?.[0][0].callback_data.startsWith("p:"))!;
    expect(card.html).toContain("первичные документы");
    await handleUpdate(env.db, tg.api, press(2002, card.buttons![0][0].callback_data), { now: NOW });
    expect(w.listProposals(env.malika).filter((p) => p.kind === "request_data")).toHaveLength(0);
  });

  it("утренняя сводка: после 9:00 по Ташкенту, раз в день, на выбранном языке", async () => {
    const env = setup();
    const tg = await linked(env, "aziz", 1001);
    await handleUpdate(env.db, tg.api, msg(1001, "/lang uz"), { now: NOW });
    const early = new Date("2026-12-17T03:30:00Z"); // 8:30 в Ташкенте
    expect(await sendDueDigests(env.db, tg.api, { now: early })).toBe(0);
    const later = new Date("2026-12-17T04:05:00Z"); // 9:05
    expect(await sendDueDigests(env.db, tg.api, { now: later })).toBe(1);
    expect(tg.last().html).toContain("holatiga hisobot");
    expect(await sendDueDigests(env.db, tg.api, { now: new Date("2026-12-17T10:00:00Z") })).toBe(0);
    await handleUpdate(env.db, tg.api, msg(1001, "/digest off"), { now: NOW });
    expect(await sendDueDigests(env.db, tg.api, { now: new Date("2026-12-18T05:00:00Z") })).toBe(0);
  });
});
