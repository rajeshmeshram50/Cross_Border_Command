/* Import template columns: the column shape and the helpers every module's template preview uses. */

/** One column of an import template. */
export type ImportCol = {
  k: string;
  h: string;
  req: boolean;
  /** Dropdown list shown in the preview. */
  l?: string;
  t?: 'text' | 'code' | 'num' | 'int' | 'url' | 'email';
  /** Column width (characters, as in the Excel template); the preview scales it. */
  w: number;
  s: string;
  n: string;
  /** Allowed format, when the column has its own (e.g. "15 characters, e.g. 27AAAAA0000A1Z5"). */
  fmt?: string;
  /** Comma-separated values allowed (Instructions says so). */
  multi?: boolean;
};

/** Column letter: 0 → A, 26 → AA. */
export function colL(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/** Type badge of a column: label + modifier. */
export function colType(c: ImportCol): [string, 't' | 'l' | 'd' | 'n' | 'c'] {
  if (c.l) return ['List', 'l'];
  if (c.t === 'int') return ['Days', 'd'];
  if (c.t === 'num') return ['Number', 'n'];
  if (c.t === 'code') return ['Code', 'c'];
  if (c.t === 'url') return ['URL', 'c'];
  if (c.t === 'email') return ['Email', 'c'];
  return ['Text', 't'];
}

/** Allowed values / format text for a column (Instructions). */
export function colFormat(c: ImportCol): string {
  if (c.fmt) return c.fmt;
  if (c.t === 'int') return 'Whole number of days (0 – 3650)';
  if (c.t === 'num') return /Temp/.test(c.h) ? 'Number between -80 and 60' : 'Number, 0 or more';
  if (c.t === 'code') return '4, 6 or 8 digits';
  if (c.t === 'url') return 'URL starting with http(s)://';
  if (c.t === 'email') return 'name@company.com';
  return 'Free text';
}
