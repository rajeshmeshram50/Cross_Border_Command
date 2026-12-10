import '../scss/velzon.scss';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import { createRoot } from 'react-dom/client';
import App from './components/App';
import { mountBrowserSupportNotice } from './utils/browserSupport';
try {
    const root = document.documentElement;
    const seed = (key: string, attr: string, allowed?: readonly string[]) => {
        const v = window.localStorage.getItem(key);
        if (!v) return;
        if (allowed && !allowed.includes(v)) return;
        root.setAttribute(attr, v);
    };

    seed('cbc-layout-mode',     'data-bs-theme',         ['light', 'dark']);
    seed('cbc-layout',          'data-layout',           ['vertical', 'horizontal']);
    root.setAttribute('data-sidebar', 'dark');
    root.setAttribute('data-layout-width', 'fluid');
    root.setAttribute('data-layout-position', 'fixed');
    root.setAttribute('data-topbar', 'light');
    root.setAttribute('data-sidebar-size', 'lg');
    root.setAttribute('data-layout-style', 'default');
    root.setAttribute('data-sidebar-image', 'none');
} catch { }

try {
    mountBrowserSupportNotice();
} catch { }

const container = document.getElementById('app');
if (container) {
    createRoot(container).render(<App />);
}
