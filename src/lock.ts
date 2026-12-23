/**
 * The page behind an open sheet stays where it is: it neither scrolls nor moves, and its scroll
 * position is the same when the sheet closes.
 *
 * `showModal()` makes the page inert, but its document still scrolls: a drag or a wheel over the sheet,
 * or over its backdrop, chains to the page. No one means holds it in every browser, so there are three:
 *
 * - the viewport's `overflow` is `hidden`, on whichever of `html` and `body` the viewport takes it from
 *   (setting it on the other one would turn `body` into a scroller of its own and unstick its headers).
 *   That holds a wheel, the keys and most touch browsers;
 * - `touch-action: pinch-zoom` on `html`: a finger pans nothing but what scrolls inside the sheet (a
 *   scroller starts afresh), and taps and a pinch are untouched. That holds iOS Safari, which scrolls the
 *   page past a hidden overflow;
 * - a `touchmove` is refused once the finger has gone far enough to have a direction, if nothing inside
 *   the sheet can take it. Never sooner: in iOS Safari a refused move cancels the whole touch, so refusing
 *   the pixel a tap wanders would lose the tap, and refusing on the first sample would lose a scroll.
 *
 * Counted: with two sheets open, the page is let go when the last closes.
 */
import { ownsDrag, pinchZoomed, SWIPE_DEFAULTS } from './swipe.js';

interface Held {
  el: HTMLElement;
  overflow: string;
  paddingRight: string;
  touchAction: string;
  x: number;
  y: number;
}

const panels: HTMLElement[] = [];
let held: Held | null = null;
/** The one finger down: where it began, and once it has a direction, whether its drag is refused. */
let from: { x: number; y: number; refuse?: boolean } | null = null;

const TOUCHES = ['touchstart', 'touchend', 'touchcancel'] as const;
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

/** A finger went down or up: the drag, if one finger is left, begins here. */
const onTouches = (e: TouchEvent): void => {
  const p = e.touches[0];
  from = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null;
};
const onTouchMove = (e: TouchEvent): void => {
  const p = e.touches[0];
  const panel = panels[panels.length - 1];
  if (!panel || !p || e.touches.length !== 1 || pinchZoomed()) return;
  // Already down when the sheet opened (a long press opened it).
  from ??= { x: p.clientX, y: p.clientY };
  if (from.refuse === undefined) {
    const [dx, dy] = [p.clientX - from.x, p.clientY - from.y];
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_DEFAULTS.slopPx) return;
    const target = e.target as Element | null;
    from.refuse = !ownsDrag(target) && !canTake(target, dx, dy, panel);
  }
  if (from.refuse && e.cancelable) e.preventDefault();
};

/**
 * A panel that is a scroller lets a finger pan, and in iOS Safari a pan with nothing to move there is the
 * page's: while the panel shows all it has, a finger pans nothing on it either. Returns the release.
 */
function holdShortPanel(panel: HTMLElement): () => void {
  if (typeof ResizeObserver !== 'function' || panel.style.touchAction) return () => undefined;
  const fit = (): void => {
    const short = panel.scrollHeight <= panel.clientHeight && panel.scrollWidth <= panel.clientWidth;
    panel.style.touchAction = short ? 'pinch-zoom' : '';
  };
  // What makes it longer is a child that grows, or a new one.
  const sizes = new ResizeObserver(fit);
  const watch = (): void => [panel, ...panel.children].forEach((el) => sizes.observe(el));
  const children = new MutationObserver(() => (watch(), fit()));
  watch();
  children.observe(panel, { childList: true });
  fit();
  return () => {
    sizes.disconnect();
    children.disconnect();
    panel.style.touchAction = '';
  };
}

/** Hold the page still behind `panel`. Returns the release. */
export function lockPage(panel: HTMLElement): () => void {
  panels.push(panel);
  if (!held) {
    const root = document.documentElement;
    const el = (getComputedStyle(root).overflowY || 'visible') === 'visible' ? document.body : root;
    held = { el, overflow: el.style.overflow, paddingRight: el.style.paddingRight, touchAction: root.style.touchAction, x: window.scrollX, y: window.scrollY };
    // A classic scrollbar that goes away would shift the page sideways: the width it gave back is kept.
    // Measured, not worked out from `innerWidth`, which is larger too on a phone whose page is too wide.
    const width = root.clientWidth;
    el.style.overflow = 'hidden';
    root.style.touchAction = 'pinch-zoom';
    const gained = root.clientWidth - width;
    if (gained > 0) el.style.paddingRight = `${parseFloat(getComputedStyle(el).paddingRight || '0') + gained}px`;
    for (const type of TOUCHES) document.addEventListener(type, onTouches, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
  }
  const free = holdShortPanel(panel);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    free();
    panels.splice(panels.lastIndexOf(panel), 1);
    if (panels.length > 0 || !held) return;
    const { el, overflow, paddingRight, touchAction, x, y } = held;
    held = null;
    from = null;
    el.style.overflow = overflow;
    el.style.paddingRight = paddingRight;
    document.documentElement.style.touchAction = touchAction;
    for (const type of TOUCHES) document.removeEventListener(type, onTouches, { capture: true });
    document.removeEventListener('touchmove', onTouchMove);
    // iOS scrolls the page to show a focused field, a hidden overflow or not.
    if (window.scrollX !== x || window.scrollY !== y) window.scrollTo({ left: x, top: y, behavior: 'instant' });
  };
}
