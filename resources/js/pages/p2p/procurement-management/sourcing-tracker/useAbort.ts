import { useCallback, useEffect, useRef } from 'react';

/**
 * For a screen that reads one thing at a time: `next()` cancels the read before it and gives the signal of the new one;
 * closing the screen cancels the last. A cancelled read rejects, so check `signal.aborted` before showing an error.
 * Reads only: cancelling a save would not stop the server from doing it.
 */
export function useAbort() {
  const ref = useRef<AbortController | null>(null);
  useEffect(() => () => ref.current?.abort(), []);
  return useCallback(() => {
    ref.current?.abort();
    ref.current = new AbortController();
    return ref.current.signal;
  }, []);
}
