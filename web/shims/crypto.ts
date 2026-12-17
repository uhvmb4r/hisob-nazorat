export function randomUUID(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** Привязка Telegram работает только в серверной версии: в браузере эти функции не нужны. */
const serverOnly = (name: string) => () => {
  throw new Error(`${name} недоступна в браузерной версии`);
};
export const createHash = serverOnly("createHash");
export const randomBytes = serverOnly("randomBytes");
export default { randomUUID, createHash, randomBytes };
