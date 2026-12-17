import ru from "./ru";
import uz from "./uz";

export type Lang = "ru" | "uz";
export const LANGS: Lang[] = ["ru", "uz"];
export type Params = Record<string, string | number | null | undefined>;
export type Translator = ((key: string, params?: Params) => string) & { lang: Lang };

export function isLang(v: unknown): v is Lang {
  return v === "ru" || v === "uz";
}

/** Переводчик с откатом на русский, если для узбекского ключа нет перевода. */
export function makeT(lang: Lang): Translator {
  const dict = lang === "uz" ? uz : ru;
  const t = ((key: string, params?: Params) => {
    let s = dict[key] ?? ru[key] ?? key;
    if (params) s = s.replace(/\{(\w+)\}/g, (_, n: string) => (params[n] == null ? "" : String(params[n])));
    return s;
  }) as Translator;
  t.lang = lang;
  return t;
}
