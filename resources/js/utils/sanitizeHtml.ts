import DOMPurify from 'dompurify';

/**
 * Sanitise server- or user-supplied HTML before it reaches the DOM.
 *
 * Keeps everything a rich-text document legitimately uses — headings, lists,
 * tables, inline `style`, `class`, `data-*` attributes (template tokens),
 * `<style>` blocks and images with `https:` / `data:` sources — so generated
 * letters, agreements and DOCX conversions render exactly as before. Strips
 * scripts, event-handler attributes, `javascript:` URLs, iframes, forms etc.
 */
const CONFIG = {
  // Keep a leading <style> block (DOCX → HTML output starts with one); without
  // this the parser hoists it into <head>, where DOMPurify drops it.
  FORCE_BODY: true,
  ADD_ATTR: ['target'],
  FORBID_TAGS: ['form', 'button', 'iframe', 'object', 'embed'],
};

let hooked = false;
function ensureHooks() {
  if (hooked) return;
  hooked = true;
  // A sanitised link that opens a new tab must not hand the opener to the target.
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node instanceof Element && node.tagName === 'A' && node.getAttribute('target') === '_blank') {
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

export function sanitizeHtml(html: string | null | undefined): string {
  if (!html) return '';
  ensureHooks();
  return DOMPurify.sanitize(String(html), CONFIG) as string;
}

export default sanitizeHtml;
