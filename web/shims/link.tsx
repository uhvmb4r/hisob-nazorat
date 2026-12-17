import type { AnchorHTMLAttributes } from "react";
/** Внутренние ссылки перехватывает общий обработчик кликов (см. router.ts). */
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a {...props} />;
}
