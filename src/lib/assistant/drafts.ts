import type { Translator } from "../i18n";
import type { TaskView } from "../services";
import { formatPeriod } from "../time";

/** Черновик письма клиенту. Ассистент ничего не отправляет — текст пересылает бухгалтер. */
export function clientDraft(t: Translator, task: TaskView, missing: string[], reminder = false): string {
  const items = missing.length ? missing.map((k) => `— ${t(`draft.item.${k}`)}`).join("\n") : `— ${task.waiting_note ?? ""}`;
  return t(reminder ? "draft.reminder" : "draft.request", {
    company: task.company_name,
    period: formatPeriod(task.period_code, t.lang),
    form: task.form_label,
    items,
  });
}
