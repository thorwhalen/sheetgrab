/**
 * Finds grabbers drawn by hand: a short thin rounded bar, centred, in a stylesheet, a style object or
 * utility classes. Drawn by hand, nothing says that a swipe works; `attachSheet` draws one that does. Say
 * `grabber-ok: <why>` in a comment on the same line or the line above to keep one.
 *
 * It reads text, not a page. It misses a bar whose classes are split over several strings, whose rule
 * holds other rules (CSS nesting), or that only its parent's stylesheet centres.
 */
export interface DrawnGrabber {
  line: number;
  text: string;
}

const RULE = /([^{}]*)\{([^{}]*)\}/g;
const px = (body: string, prop: string): number | null => {
  // A bare number is a style object's px.
  const m = new RegExp(`(?:^|[;,\\s])(?:${prop})\\s*:\\s*['"]?(\\d*\\.?\\d+)(?:(px)|(rem|em))?(?![\\w.%])`).exec(body);
  return m ? parseFloat(m[1]!) * (m[3] ? 16 : 1) : null;
};
const between = (n: number | null, lo: number, hi: number): boolean => n !== null && n >= lo && n <= hi;
/** A bar 24 to 72 px wide and 3 to 8 px high. */
const bar = (w: number | null, h: number | null): boolean => between(w, 24, 72) && between(h, 3, 8);
const CENTRED = /margin(?:-?inline|-?left)?\s*:[^;,]*\bauto\b|left\s*:\s*['"]?50%|(?:(?:justify|place|align)-self|(?:justify|place|align)Self)\s*:\s*['"]?center/i;
/** Not `handleClose`, a function's name. */
const NAMED = /grab|grip|handle(?![a-z(])|pill/i;

const tw = (cls: string, side: 'h' | 'w'): number | null => {
  const m = new RegExp(`(?:^|\\s|:)${side}-(?:\\[(\\d*\\.?\\d+)(px|rem)\\]|(\\d*\\.?\\d+))(?=\\s|$)`).exec(cls);
  if (!m) return null;
  return m[1] ? parseFloat(m[1]) * (m[2] === 'px' ? 1 : 16) : parseFloat(m[3]!) * 4;
};

/** The hand-drawn grabbers in one file's text (CSS, or markup and code with utility classes). */
export function drawnGrabbers(source: string): DrawnGrabber[] {
  const lines = source.split('\n');
  const found = new Map<number, string>();
  const add = (index: number): void => {
    const line = source.slice(0, index).split('\n').length;
    const near = [lines[line - 1], lines[line - 2]].join('\n');
    if (!/grabber-ok:\s*\S/.test(near)) found.set(line, lines[line - 1]!.trim().slice(0, 160));
  };
  for (const m of source.matchAll(RULE)) {
    const [, selector, body] = m as unknown as [string, string, string];
    if (bar(px(body, 'width|inline-size'), px(body, 'height|block-size')) && /border-?radius/i.test(body) && (CENTRED.test(body) || NAMED.test(selector))) add(m.index + selector.length);
  }
  for (const m of source.matchAll(/(["'`])([^"'`]*\brounded(?:-full|-\S+)?\b[^"'`]*)\1/g)) {
    const cls = m[2]!;
    if (!bar(tw(cls, 'w'), tw(cls, 'h'))) continue;
    // Centred by itself, or by the element that holds it, on this line or the two above.
    const line = source.slice(0, m.index).split('\n').length;
    const holder = lines.slice(Math.max(0, line - 3), line).join('\n').replace(m[0], '');
    if (/(?:^|\s|:)(?:mx-auto|self-center|left-1\/2)(?=\s|$)/.test(cls) || NAMED.test(cls) || /\bjustify-center\b|\bmx-auto\b/.test(holder) || NAMED.test(holder)) add(m.index);
  }
  return [...found].sort(([a], [b]) => a - b).map(([line, text]) => ({ line, text }));
}
