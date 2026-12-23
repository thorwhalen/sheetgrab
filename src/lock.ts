/**
 * The page behind an open sheet stays where it is: it neither scrolls nor moves, and its scroll
 * position is the same when the sheet closes.
 *
 * `showModal()` makes the page inert, but its document still scrolls: a drag or a wheel over the sheet,
 * or over its backdrop, chains to the page. Two halves stop it, because neither is enough alone:
 *
 * - the viewport's `overflow` is `hidden`, on whichever of `html` and `body` the viewport takes it from
 *   (setting it on the other one would turn `body` into a scroller of its own and unstick its headers).
 *   That holds a wheel, the keys and most touch browsers;
 * - a `touchmove` is refused unless something inside the sheet can take it. That holds iOS Safari,
 *   which scrolls the page past a hidden overflow (its bars, a focused field). A pinch, a page already
 *   pinched larger and a control with a drag of its own are left alone.
 *
 * Counted: with two sheets open, the page is let go when the last closes.
 */
import { OWN_DRAG, pinchZoomed } from './swipe.js';

interface Held {
  el: HTMLElement;
  overflow: string;
  paddingRight: string;
  x: number;
  y: number;
}

const panels: HTMLElement[] = [];
let held: Held | null = null;
let from: { x: number; y: number } | null = null;

const SCROLLS = /auto|scroll|overlay/;

/** Whether an element from `target` up to (not including) the page can scroll by a drag of (dx, dy). */
export function canTake(target: Element | null, dx: number, dy: number, panel: Element): boolean {
  const upright = Math.abs(dy) >= Math.abs(dx);
  for (let el = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    // Something that holds the sheet is the page behind it, whatever the finger is on.
    if (el !== panel && el.contains(panel)) return false;
    const css = getComputedStyle(el);
    const room = upright
      ? SCROLLS.test(css.overflowY) && (dy > 0 ? el.scrollTop > 0 : Math.ceil(el.scrollTop + el.clientHeight) < el.scrollHeight)
      : SCROLLS.test(css.overflowX) && el.scrollWidth > el.clientWidth;
    if (room) return true;
  }
  return false;
}

const onTouchStart = (e: TouchEvent): void => {
  const p = e.touches[0];
  from = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null;
};
const onTouchMove = (e: TouchEvent): void => {
  const p = e.touches[0];
  const panel = panels[panels.length - 1];
  if (!panel || !p || e.touches.length !== 1 || !from || !e.cancelable || e.defaultPrevented || pinchZoomed()) return;
  const target = e.target as Element | null;
  if (target?.closest?.(OWN_DRAG)) return;
  const [dx, dy] = [p.clientX - from.x, p.clientY - from.y];
  if ((dx !== 0 || dy !== 0) && !canTake(target, dx, dy, panel)) e.preventDefault();
};

/** Hold the page still behind `panel`. Returns the release. */
export function lockPage(panel: HTMLElement): () => void {
  panels.push(panel);
  if (!held) {
    const root = document.documentElement;
    const el = (getComputedStyle(root).overflowY || 'visible') === 'visible' ? document.body : root;
    held = { el, overflow: el.style.overflow, paddingRight: el.style.paddingRight, x: window.scrollX, y: window.scrollY };
    // A classic scrollbar that goes away would shift the page sideways: the width it gave back is kept.
    // Measured, not worked out from `innerWidth`, which is larger too on a phone whose page is too wide.
    const width = root.clientWidth;
    el.style.overflow = 'hidden';
    const gained = root.clientWidth - width;
    if (gained > 0) el.style.paddingRight = `${parseFloat(getComputedStyle(el).paddingRight || '0') + gained}px`;
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    panels.splice(panels.lastIndexOf(panel), 1);
    if (panels.length > 0 || !held) return;
    const { el, overflow, paddingRight, x, y } = held;
    held = null;
    from = null;
    el.style.overflow = overflow;
    el.style.paddingRight = paddingRight;
    document.removeEventListener('touchstart', onTouchStart, { capture: true });
    document.removeEventListener('touchmove', onTouchMove);
    // iOS scrolls the page to show a focused field, a hidden overflow or not.
    if (window.scrollX !== x || window.scrollY !== y) window.scrollTo({ left: x, top: y, behavior: 'instant' });
  };
}
