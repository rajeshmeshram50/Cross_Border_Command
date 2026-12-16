import { useEffect } from 'react';

/**
 * Puts `cls` on <body> while the calling component is mounted. Page-scoped CSS should use it
 * (body.sup-list-on .x) instead of body:has(.page-root) .x: a :has() on body makes Chrome re-check
 * it against the whole page on every DOM / class change (hover, typing, a popup opening), which is
 * what made these pages heavy. A plain body class costs nothing after the one change at mount.
 */
export function useBodyClass(cls: string): void {
  useEffect(() => {
    document.body.classList.add(cls);
    return () => document.body.classList.remove(cls);
  }, [cls]);
}
