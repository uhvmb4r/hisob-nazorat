"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AppError, type TaskStatus } from "@/lib/domain";
import { isLang } from "@/lib/i18n";
import { cookies, headers } from "next/headers";
import { clearSession, getDb, requireCtx, setSession } from "@/lib/server";
import { one } from "@/lib/db";
import * as s from "@/lib/services";
import { createLinkCode, unlink } from "@/lib/telegram/link";
import * as wk from "@/lib/assistant/work";
import { IMPORT_FIELDS, type ImportKind, type Mapping } from "@/lib/imports";

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};
const bool = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "1";

/** Возврат только на внутренние пути (защита от открытого редиректа). */
function safeBack(f: FormData, fallback = "/") {
  const b = str(f, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
}

function withParam(url: string, key: string, value: string) {
  const u = new URL(url, "http://local");
  u.searchParams.delete("ok");
  u.searchParams.delete("err");
  u.searchParams.set(key, value);
  return `${u.pathname}${u.search}${u.hash}`;
}

/** Выполняет действие через сервисный слой; ошибки домена показываются на той же странице. */
async function act(f: FormData, fn: (c: s.Ctx) => unknown, opts: { to?: (r: unknown) => string } = {}) {
  const { ctx } = await requireCtx();
  let target = safeBack(f);
  try {
    const r = fn(ctx);
    target = withParam(opts.to ? opts.to(r) : target, "ok", "ok.saved");
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    target = withParam(target, "err", e.key);
  }
  revalidatePath("/", "layout");
  redirect(target);
}

// ---- вход / язык

export async function loginAs(f: FormData) {
  const db = getDb();
  const uid = str(f, "uid");
  const m = one<{ workspace_id: string }>(db, "SELECT workspace_id FROM memberships WHERE user_id = ? ORDER BY created_at LIMIT 1", uid);
  if (!m) redirect("/login?err=err.not_member");
  await setSession({ uid, ws: m.workspace_id });
  redirect("/");
}

export async function logout() {
  await clearSession();
  redirect("/login");
}

export async function setLang(f: FormData) {
  const lang = str(f, "lang");
  if (isLang(lang)) (await cookies()).set("hn_lang", lang, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  // Возвращаемся на ту же страницу (только путь этого же сайта).
  let back = "/";
  try {
    const ref = new URL((await headers()).get("referer") ?? "/", "http://local");
    back = `${ref.pathname}${ref.search}`;
  } catch {}
  revalidatePath("/", "layout");
  redirect(back.startsWith("/") && !back.startsWith("//") ? back : "/");
}

// ---- компании

export async function createCompanyAction(f: FormData) {
  await act(f, (c) =>
    s.createCompany(c, {
      name: str(f, "name"),
      shortLabel: str(f, "shortLabel"),
      tin: str(f, "tin"),
      taxProfile: str(f, "taxProfile"),
      profileVerified: bool(f, "profileVerified"),
    }),
  );
}

export async function updateProfileAction(f: FormData) {
  await act(f, (c) => s.updateCompanyProfile(c, str(f, "companyId"), { taxProfile: str(f, "taxProfile"), profileVerified: bool(f, "profileVerified") }));
}

export async function assignAction(f: FormData) {
  await act(f, (c) => s.assignAccountant(c, str(f, "companyId"), str(f, "userId")));
}

export async function unassignAction(f: FormData) {
  await act(f, (c) => s.unassignAccountant(c, str(f, "companyId"), str(f, "userId")));
}

// ---- задачи

export async function createTaskAction(f: FormData) {
  await act(
    f,
    (c) =>
      s.createTask(c, {
        companyId: str(f, "companyId"),
        formLabel: str(f, "formLabel"),
        periodCode: str(f, "periodCode"),
        internalDue: str(f, "internalDue"),
        assigneeId: str(f, "assigneeId"),
        ruleKey: str(f, "ruleKey"),
        portalKey: str(f, "portalKey"),
        sourceUrl: str(f, "sourceUrl"),
        checklist: str(f, "checklist").split(/\r?\n/),
      }),
    { to: (id) => `/tasks/${id}` },
  );
}

export async function toggleChecklistAction(f: FormData) {
  await act(f, (c) => s.toggleChecklistItem(c, str(f, "taskId"), str(f, "itemId"), bool(f, "done")));
}

export async function addChecklistAction(f: FormData) {
  await act(f, (c) => s.addChecklistItem(c, str(f, "taskId"), str(f, "text")));
}

export async function changeStatusAction(f: FormData) {
  await act(f, (c) =>
    s.changeStatus(c, str(f, "taskId"), str(f, "to") as TaskStatus, {
      waitingNote: str(f, "waitingNote"),
      submittedOn: str(f, "submittedOn"),
      submissionNote: str(f, "submissionNote"),
      reference: str(f, "reference"),
      acceptedOn: str(f, "acceptedOn"),
      portalChecked: bool(f, "portalChecked"),
      evidenceNote: str(f, "evidenceNote"),
      reason: str(f, "reason"),
    }),
  );
}

export async function reassignAction(f: FormData) {
  await act(f, (c) => s.reassignTask(c, str(f, "taskId"), str(f, "assigneeId") || null));
}

export async function internalDueAction(f: FormData) {
  await act(f, (c) => s.setInternalDue(c, str(f, "taskId"), str(f, "internalDue")));
}

export async function manualDueAction(f: FormData) {
  await act(f, (c) =>
    s.confirmOfficialDueManually(c, str(f, "taskId"), { date: str(f, "date"), sourceRef: str(f, "sourceRef"), checked: bool(f, "checked") }),
  );
}

export async function recheckAction(f: FormData) {
  await act(f, (c) => s.resolveRecheck(c, str(f, "taskId"), str(f, "mode") === "apply" ? "apply" : "keep"));
}

// ---- правила

export async function publishRuleAction(f: FormData) {
  await act(f, (c) =>
    s.publishRuleVersion(c, {
      ruleKey: str(f, "ruleKey"),
      title: str(f, "title"),
      formCode: str(f, "formCode"),
      appliesToProfile: str(f, "appliesToProfile"),
      periodType: str(f, "periodType") as "month" | "quarter",
      deadlineDays: Number(str(f, "deadlineDays")),
      holidayShiftPolicy: str(f, "holidayShiftPolicy"),
      sourceUrl: str(f, "sourceUrl"),
      sourceRef: str(f, "sourceRef"),
      portalKey: str(f, "portalKey"),
      effectiveFrom: str(f, "effectiveFrom"),
      effectiveTo: str(f, "effectiveTo"),
      verified: bool(f, "verified"),
      verificationNote: str(f, "verificationNote"),
    }),
  );
}

// ---- ассистент: импорт файлов, предложения, подсказки


export async function uploadImportAction(f: FormData) {
  const file = f.get("file");
  const kind = str(f, "kind");
  let bytes = new Uint8Array();
  let fileName = "file.csv";
  if (file && typeof file === "object" && "arrayBuffer" in file) {
    bytes = new Uint8Array(await file.arrayBuffer());
    fileName = (file as File).name || fileName;
  }
  await act(f, (c) => wk.createImport(c, { kind, fileName, bytes }), { to: (id) => `/imports/${id}` });
}

export async function sampleImportAction(f: FormData) {
  await act(f, (c) => wk.createSampleImport(c, str(f, "kind")), { to: (id) => `/imports/${id}` });
}

export async function processImportAction(f: FormData) {
  const id = str(f, "id");
  await act(f, (c) => {
    const kind = wk.getImport(c, id).kind as ImportKind;
    const mapping: Mapping = {};
    for (const field of IMPORT_FIELDS[kind].fields) {
      const v = str(f, `map_${field}`);
      mapping[field] = v === "" ? null : Number(v);
    }
    return wk.processImport(c, id, mapping);
  });
}

export async function applyProposalAction(f: FormData) {
  await act(f, (c) =>
    wk.applyProposal(c, str(f, "id"), {
      date: str(f, "date") || undefined,
      reference: f.has("reference") ? str(f, "reference") : undefined,
      reason: str(f, "reason") || undefined,
      portalChecked: bool(f, "portalChecked"),
    }),
  );
}

export async function dismissProposalAction(f: FormData) {
  await act(f, (c) => wk.dismissProposal(c, str(f, "id")));
}

export async function applySuggestionAction(f: FormData) {
  await act(f, (c) => wk.applySuggestion(c, str(f, "kind"), str(f, "taskId")));
}

export async function applySafeSuggestionsAction(f: FormData) {
  await act(f, (c) => wk.applySafeSuggestions(c));
}

// ---- Telegram-агент


export async function telegramCodeAction(f: FormData) {
  await act(f, (c) => createLinkCode(c).code, { to: (code) => `/telegram?code=${code}` });
}

export async function telegramUnlinkAction(f: FormData) {
  await act(f, (c) => unlink(c));
}
