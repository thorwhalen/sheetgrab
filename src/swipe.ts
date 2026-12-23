/**
 * A swipe down closes a sheet: a phone's usual gesture, beside its X, its backdrop and Back.
 *
 * The finger may start anywhere on the sheet. Over a scrolled list the drag scrolls it; only with
 * everything under the finger at its top does a downward drag move the sheet, which then follows the
 * finger. The grabber always moves the sheet, whatever is scrolled. Let go far enough down, or with a
 * flick, the sheet slides away and closes; otherwise it springs back. A drag that starts sideways or
 * upwards, or with a second finger, is not a swipe; nor is one on a control with a drag of its own (a
 * slider, the text field being typed in, anything with `touch-action: none` or `data-own-drag`).
 *
 * Touch events, not pointer events, for a finger: a browser that starts scrolling cancels the pointer,
 * and only a `touchmove` can be refused (`preventDefault`) so that it does not. The choice is made once
 * the finger has gone {@link SwipeTuning.slopPx}: less is a tap's own jitter and stays a tap; much more,
 * and the browser has begun to scroll and no longer asks. A mouse or a pen drags the grabber.
 */

/** What counts as closing. Distances in CSS px, speeds in px/ms, times in ms. */
export interface SwipeTuning {
  /** Let go this far down, or at `closeShare` of the sheet's height if that is less, the sheet closes. */
  closePx: number;
  closeShare: number;
  /** A flick closes it sooner: at least this fast over the last `flickWindowMs`, having gone `flickMinPx`. */
  flickSpeed: number;
  flickMinPx: number;
  flickWindowMs: number;
  /** A finger that moved less than this has not chosen yet. */
  slopPx: number;
  /** A swipe is this many times steeper than it is wide. */
  steepness: number;
  /** How long the sheet takes to slide away, or back. */
  slideMs: number;
}

export const SWIPE_DEFAULTS: Readonly<SwipeTuning> = { closePx: 120, closeShare: 0.25, flickSpeed: 0.5, flickMinPx: 24, flickWindowMs: 100, slopPx: 6, steepness: 1.5, slideMs: 180 };

export interface SwipeOptions {
  /** Close the sheet (called once it has slid away). */
  onClose(): void;
  /** Whether the element is a sheet now (a panel at the side is not); read at each touch. Default: always. */
  enabled?(): boolean;
  /** Whether to skip the slide. Default: the person asked the system for less motion. */
  reducedMotion?(): boolean;
  /** The handle: a drag that starts on it moves the sheet even when its content is scrolled. */
  grabber?: HTMLElement | null;
  tuning?: Partial<SwipeTuning>;
}

/** Controls a vertical drag belongs to. */
export const OWN_DRAG = 'input[type="range"], [role="slider"], textarea, [data-own-drag]';
const TEXT_FIELD = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** Whether a drag let go after `dy` px at `speed` px/ms closes a sheet `height` px tall. Pure. */
export function swipeCloses({ dy, speed, height }: { dy: number; speed: number; height: number }, tuning: Partial<SwipeTuning> = {}): boolean {
  const t = { ...SWIPE_DEFAULTS, ...tuning };
  if (dy >= t.flickMinPx && speed >= t.flickSpeed) return true;
  return dy >= Math.min(t.closePx, height * t.closeShare);
}

/** Whether the page is pinched larger: then a drag pans it, and nothing here may refuse that. */
export const pinchZoomed = (): boolean => (globalThis.visualViewport?.scale ?? 1) > 1.01;

export const prefersLessMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Whether something between `from` and the sheet takes the drag: scrolled down, being typed in, or with a drag of its own. */
function dragTaken(from: Element | null, sheet: Element): boolean {
  if (from?.closest?.(OWN_DRAG)) return true;
  const field = from?.closest?.(TEXT_FIELD);
  if (field && field === from!.ownerDocument.activeElement) return true;
  for (let el = from; el; el = el.parentElement) {
    if (el.scrollTop > 0 || getComputedStyle(el).touchAction === 'none') return true;
    if (el === sheet) return false;
  }
  return false;
}

/** Close `sheet` on a swipe down. Returns the detach. */
export function attachSwipe(sheet: HTMLElement, { onClose, enabled = () => true, reducedMotion = prefersLessMotion, grabber = null, tuning }: SwipeOptions): () => void {
  const T = { ...SWIPE_DEFAULTS, ...tuning };
  let start: { x: number; y: number } | null = null;
  let dragging = false;
  let recent: { t: number; y: number }[] = [];
  let sliding: ReturnType<typeof setTimeout> | undefined;

  const place = (dy: number | null, ms = 0): void => {
    sheet.style.transition = ms > 0 ? `transform ${ms}ms ease-out` : '';
    sheet.style.transform = dy === null ? '' : `translateY(${dy}px)`;
  };
  const forget = (): void => {
    start = null;
    dragging = false;
    recent = [];
  };
  const springBack = (): void => {
    if (dragging) place(null, reducedMotion() ? 0 : T.slideMs);
  };

  const begin = (x: number, y: number, t: number): void => {
    start = { x, y };
    recent = [{ t, y }];
  };
  /** The pointer moved: whether the sheet took it. `free`: the browser has not begun a scroll of its own. */
  const move = (x: number, y: number, t: number, free: boolean): boolean => {
    if (!start) return false;
    const dy = y - start.y;
    if (!dragging) {
      const dx = Math.abs(x - start.x);
      if (Math.max(dx, Math.abs(dy)) < T.slopPx) return false;
      // Sideways, upwards, or already the browser's own scroll: not a swipe.
      if (dy < dx * T.steepness || dy < 0 || !free) {
        forget();
        return false;
      }
      dragging = true;
    }
    recent = [...recent.filter((p) => t - p.t <= T.flickWindowMs), { t, y }];
    place(Math.max(0, dy));
    return true;
  };
  const end = (t: number): void => {
    if (!dragging || !start) return forget();
    const last = recent[recent.length - 1]!;
    // The moves still recent when the finger lifts: a drag that came to rest first is no flick.
    const moving = recent.filter((p) => t - p.t <= T.flickWindowMs);
    const span = moving.length > 1 ? last.t - moving[0]!.t : 0;
    const speed = span > 0 ? (last.y - moving[0]!.y) / span : 0;
    const height = sheet.offsetHeight;
    if (!swipeCloses({ dy: last.y - start.y, speed, height }, T)) {
      springBack();
      return forget();
    }
    forget();
    if (reducedMotion()) {
      onClose();
      return place(null);
    }
    place(height, T.slideMs);
    sliding = setTimeout(() => {
      sliding = undefined;
      onClose();
      // Still there (the host kept it open): never left off the screen.
      place(null);
    }, T.slideMs);
  };
  const cancel = (): void => {
    springBack();
    forget();
  };

  const onGrabber = (target: EventTarget | null): boolean => !!grabber && !!target && grabber.contains(target as Node);

  const onStart = (e: TouchEvent): void => {
    cancel();
    if (sliding !== undefined || e.touches.length !== 1 || !enabled() || pinchZoomed()) return;
    if (!onGrabber(e.target) && dragTaken(e.target as Element | null, sheet)) return;
    const { clientX, clientY } = e.touches[0]!;
    // A <dialog>'s own backdrop reports the dialog as its target: a drag that starts there is not on the sheet.
    if (e.target === sheet && outside(sheet, clientX, clientY)) return;
    begin(clientX, clientY, e.timeStamp);
  };
  const onMove = (e: TouchEvent): void => {
    const p = e.touches[0];
    if (p && move(p.clientX, p.clientY, e.timeStamp, e.cancelable) && e.cancelable) e.preventDefault();
  };
  const onEnd = (e: TouchEvent): void => end(e.timeStamp);

  // A mouse or a pen, on the grabber alone (elsewhere it selects text and presses buttons).
  let dragged = false;
  const onDown = (e: PointerEvent): void => {
    dragged = false;
    if (e.pointerType === 'touch' || e.button !== 0 || sliding !== undefined || !enabled()) return;
    grabber?.setPointerCapture?.(e.pointerId);
    begin(e.clientX, e.clientY, e.timeStamp);
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch' && move(e.clientX, e.clientY, e.timeStamp, true)) dragged = true;
  };
  const onUp = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') end(e.timeStamp);
  };
  const onLost = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') cancel();
  };
  /** The click that ends a mouse's drag of the grabber is not a press of it. */
  const onClick = (e: MouseEvent): void => {
    if (!dragged) return;
    dragged = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  sheet.addEventListener('touchstart', onStart, { passive: true });
  sheet.addEventListener('touchmove', onMove, { passive: false });
  sheet.addEventListener('touchend', onEnd);
  sheet.addEventListener('touchcancel', cancel);
  grabber?.addEventListener('pointerdown', onDown);
  grabber?.addEventListener('pointermove', onPointerMove);
  grabber?.addEventListener('pointerup', onUp);
  grabber?.addEventListener('pointercancel', onLost);
  grabber?.addEventListener('click', onClick, { capture: true });
  return () => {
    clearTimeout(sliding);
    sheet.removeEventListener('touchstart', onStart);
    sheet.removeEventListener('touchmove', onMove);
    sheet.removeEventListener('touchend', onEnd);
    sheet.removeEventListener('touchcancel', cancel);
    grabber?.removeEventListener('pointerdown', onDown);
    grabber?.removeEventListener('pointermove', onPointerMove);
    grabber?.removeEventListener('pointerup', onUp);
    grabber?.removeEventListener('pointercancel', onLost);
    grabber?.removeEventListener('click', onClick, { capture: true });
  };
}

/** Whether a point lies outside an element's box. An element with no box (not laid out) has no outside. */
export function outside(el: Element, x: number, y: number): boolean {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  return x < r.left || x > r.right || y < r.top || y > r.bottom;
}
