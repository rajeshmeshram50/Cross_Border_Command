import { useEffect, useRef } from 'react';
import api from '../api';

/**
 * While `open`, notes whether any write (POST / PUT / PATCH / DELETE) went through the api client,
 * from the popup itself or anything nested in it. Read `.current` on close: reload the list only
 * when it is true. Reset each time the popup opens.
 */
export function useWritesWhileOpen(open: boolean) {
  const wrote = useRef(false);
  useEffect(() => {
    if (!open) return;
    wrote.current = false;
    const id = api.interceptors.request.use(cfg => {
      if ((cfg.method ?? 'get').toLowerCase() !== 'get') wrote.current = true;
      return cfg;
    });
    return () => api.interceptors.request.eject(id);
  }, [open]);
  return wrote;
}
