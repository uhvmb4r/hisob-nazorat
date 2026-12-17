import { currentPath } from "../router";

export class RedirectSignal extends Error {
  constructor(public to: string) {
    super(`redirect:${to}`);
  }
}
export class NotFoundSignal extends Error {}

export function redirect(to: string): never {
  throw new RedirectSignal(to);
}
export function notFound(): never {
  throw new NotFoundSignal("not found");
}
export function usePathname(): string {
  return currentPath().split("?")[0];
}
