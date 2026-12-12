/*
 * The bell's counts, kept in memory and fed by response headers.
 *
 * Every authenticated API response carries X-Unread-Count / X-Notif-Total, so
 * the badge follows what the user does without a poll of its own. api.ts writes
 * here from its response interceptor; the bell subscribes.
 */
export type UnreadCounts = { count: number; total: number };

let current: UnreadCounts = { count: 0, total: 0 };
const listeners = new Set<(c: UnreadCounts) => void>();

export function getUnread(): UnreadCounts {
  return current;
}

/* When the counts last arrived from the server (0 = never, this page load).
   Lets the bell tell "no notifications" from "not heard yet", and skip a call
   of its own when another response has just delivered the same numbers. */
let fedAt = 0;
export function unreadFedAt(): number {
  return fedAt;
}

export function setUnread(next: UnreadCounts): void {
  fedAt = Date.now();
  if (next.count === current.count && next.total === current.total) return;
  current = next;
  listeners.forEach((fn) => fn(current));
}

export function subscribeUnread(fn: (c: UnreadCounts) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
