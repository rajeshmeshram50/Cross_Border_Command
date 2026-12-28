import { useEffect, useState, type ComponentProps, type ComponentType } from 'react';
import { lazyPage } from './lazyPage';

/** Lazy popup that can be loaded ahead: once loaded it renders directly, skipping React.lazy's ~300 ms suspend hold. */
// ComponentType<any> mirrors React.lazy's own declaration (see utils/lazyPage).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function preloadable<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let loaded: T | null = null;
  const Lazy = lazyPage(load);
  let loading: Promise<void> | null = null;
  /** Starts the load once; resolves when the code is in, or quietly on failure (the lazy path then retries and reports it). */
  const preload = (): Promise<void> => {
    if (loaded) return Promise.resolve();
    return (loading ??= load().then(m => { loaded = m.default; }, () => { loading = null; }));
  };
  const isLoaded = () => !!loaded;
  function Popup(props: ComponentProps<T>) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [Comp] = useState<ComponentType<any>>(() => loaded ?? Lazy);
    return <Comp {...props} />;
  }
  return Object.assign(Popup, { preload, isLoaded });
}

/** Loads the page's popups once the browser is idle. Pass a list defined outside the component. */
export function useIdlePreload(popups: { preload: () => void }[]) {
  useEffect(() => {
    const warm = () => popups.forEach(p => p.preload());
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(warm, 600);
    return () => clearTimeout(t);
  }, [popups]);
}
