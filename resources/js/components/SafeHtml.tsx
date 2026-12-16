import { createElement, useMemo, type ElementType, type HTMLAttributes, type Ref } from 'react';
import { sanitizeHtml } from '../utils/sanitizeHtml';

type SafeHtmlProps = Omit<HTMLAttributes<HTMLElement>, 'children' | 'dangerouslySetInnerHTML'> & {
  /** Untrusted HTML (server content, user input). Sanitised with DOMPurify. */
  html: string | null | undefined;
  /** Element to render. Defaults to `div`. */
  as?: ElementType;
  ref?: Ref<HTMLElement>;
};

/** Renders HTML after sanitising it — the safe replacement for dangerouslySetInnerHTML. */
export default function SafeHtml({ html, as = 'div', ...rest }: SafeHtmlProps) {
  const clean = useMemo(() => sanitizeHtml(html), [html]);
  return createElement(as, { ...rest, dangerouslySetInnerHTML: { __html: clean } });
}
