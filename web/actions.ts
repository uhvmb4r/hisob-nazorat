/**
 * Обёртка над src/app/actions.ts для браузера: те же действия (через тот же сервисный слой),
 * но redirect() превращается в переход маршрутизатора, а после действия база сохраняется.
 */
import * as real from "@real-actions";
import { navigate } from "./router";
import { RedirectSignal } from "./shims/navigation";
import { scheduleSave } from "./store";

function wrap(fn: (f: FormData) => Promise<void>) {
  return async (f: FormData) => {
    try {
      await fn(f);
    } catch (e) {
      if (e instanceof RedirectSignal) {
        scheduleSave();
        navigate(e.to);
        return;
      }
      throw e;
    }
    scheduleSave();
  };
}

export const loginAs = wrap(real.loginAs);
export const logout = wrap(real.logout);
export const setLang = wrap(real.setLang);
export const createCompanyAction = wrap(real.createCompanyAction);
export const updateProfileAction = wrap(real.updateProfileAction);
export const assignAction = wrap(real.assignAction);
export const unassignAction = wrap(real.unassignAction);
export const createTaskAction = wrap(real.createTaskAction);
export const toggleChecklistAction = wrap(real.toggleChecklistAction);
export const addChecklistAction = wrap(real.addChecklistAction);
export const changeStatusAction = wrap(real.changeStatusAction);
export const reassignAction = wrap(real.reassignAction);
export const internalDueAction = wrap(real.internalDueAction);
export const manualDueAction = wrap(real.manualDueAction);
export const recheckAction = wrap(real.recheckAction);
export const publishRuleAction = wrap(real.publishRuleAction);
export const uploadImportAction = wrap(real.uploadImportAction);
export const sampleImportAction = wrap(real.sampleImportAction);
export const processImportAction = wrap(real.processImportAction);
export const applyProposalAction = wrap(real.applyProposalAction);
export const dismissProposalAction = wrap(real.dismissProposalAction);
export const applySuggestionAction = wrap(real.applySuggestionAction);
export const applySafeSuggestionsAction = wrap(real.applySafeSuggestionsAction);
export const telegramCodeAction = wrap(real.telegramCodeAction);
export const telegramUnlinkAction = wrap(real.telegramUnlinkAction);
