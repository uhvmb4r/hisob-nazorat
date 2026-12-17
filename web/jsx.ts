/**
 * Минимальная JSX-среда для браузерной версии вместо React.
 * Страницы приложения — чистые функции без состояния, поэтому достаточно построить DOM заново
 * при каждом переходе. Текст всегда вставляется как текст (createTextNode), не как разметка.
 * Формы с action-функцией (как в React 19): отправка -> action(new FormData(form, submitter)).
 */
export const Fragment = Symbol("Fragment");

type Props = Record<string, unknown> & { children?: unknown };
type Component = (props: Props) => unknown;
export type VNode = { $$vnode: true; type: string | Component | typeof Fragment; props: Props };

export function jsx(type: VNode["type"], props: Props): VNode {
  return { $$vnode: true, type, props: props ?? {} };
}
export const jsxs = jsx;
export const jsxDEV = jsx;

export function isValidElement(v: unknown): v is VNode {
  return !!v && typeof v === "object" && (v as VNode).$$vnode === true;
}

const BOOL = new Set(["required", "readOnly", "disabled", "open", "hidden", "multiple", "autoFocus"]);
const RENAME: Record<string, string> = { className: "class", htmlFor: "for", readOnly: "readonly", autoFocus: "autofocus" };

function applyProps(el: HTMLElement, props: Props) {
  for (const [k, v] of Object.entries(props)) {
    if (k === "children" || k === "key" || k === "defaultValue" || k === "defaultChecked") continue;
    if (k === "action" && typeof v === "function") {
      const fn = v as (f: FormData) => unknown;
      el.addEventListener("submit", (e) => {
        e.preventDefault();
        const form = el as HTMLFormElement;
        const submitter = (e as SubmitEvent).submitter as HTMLElement | null;
        let data: FormData;
        try {
          data = new FormData(form, submitter);
        } catch {
          data = new FormData(form);
        }
        if (submitter?.getAttribute("name")) data.set(submitter.getAttribute("name")!, submitter.getAttribute("value") ?? "");
        void Promise.resolve(fn(data)).catch((err) => console.error(err));
      });
      continue;
    }
    if (/^on[A-Z]/.test(k) && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      continue;
    }
    if (v == null || v === false && !k.startsWith("aria-")) continue;
    const name = RENAME[k] ?? k;
    if (k.startsWith("aria-")) el.setAttribute(k, String(v));
    else if (BOOL.has(k) || v === true) el.setAttribute(name, "");
    else el.setAttribute(name, String(v));
  }
  if ("defaultChecked" in props && props.defaultChecked) (el as HTMLInputElement).checked = true;
}

function setDefaultValue(el: HTMLElement, props: Props) {
  if (!("defaultValue" in props) || props.defaultValue == null) return;
  const value = String(props.defaultValue);
  if (el instanceof HTMLTextAreaElement) el.textContent = value;
  else if (el instanceof HTMLSelectElement) el.value = value;
  else el.setAttribute("value", value);
}

function append(parent: Node, node: unknown) {
  if (node == null || node === false || node === true) return;
  if (Array.isArray(node)) {
    for (const n of node) append(parent, n);
    return;
  }
  if (!isValidElement(node)) {
    parent.appendChild(document.createTextNode(String(node)));
    return;
  }
  const { type, props } = node;
  if (type === Fragment) return append(parent, props.children);
  if (typeof type === "function") {
    const out = type(props);
    if (out instanceof Promise) throw new Error("async component inside tree is not supported");
    return append(parent, out);
  }
  const el = document.createElement(type);
  applyProps(el, props);
  append(el, props.children);
  setDefaultValue(el, props); // после детей: у <select> уже есть <option>
  parent.appendChild(el);
}

/** Заменяет содержимое контейнера деревом. */
export function render(node: unknown, container: HTMLElement) {
  const frag = document.createDocumentFragment();
  append(frag, node);
  container.replaceChildren(frag);
}
