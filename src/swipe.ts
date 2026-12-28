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
  /** Let go this far down, or at `closeShare` of the sheet's height if that is less, the sheet closes; never before `closeMinPx`, so a pull that means nothing does not close a low sheet. */
  closePx: number;
  closeShare: number;
  closeMinPx: number;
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

export const SWIPE_DEFAULTS: Readonly<SwipeTuning> = { closePx: 120, closeShare: 0.25, closeMinPx: 56, flickSpeed: 0.5, flickMinPx: 24, flickWindowMs: 100, slopPx: 6, steepness: 1.5, slideMs: 180 };

export interface SwipeOptions {
  /** Close the sheet (called once it has slid away). */
  onClose(): void;
  /** Whether the element is a sheet now (a panel at the side is not) and a drag from `on`, what the finger came down on, is its own; asked at each touch, and again when the drag is chosen. Default: always. */
  enabled?(on: Element): boolean;
  /** Whether to skip the slide. Default: the person asked the system for less motion. */
  reducedMotion?(): boolean;
  /** The handle: a drag that starts on it moves the sheet even when its content is scrolled. */
  grabber?: HTMLElement | null;
  tuning?: Partial<SwipeTuning>;
}

/** How long a host may take to hide a sheet that has slid away before it is put back in place. */
const HIDE_MS = 100;

/** Controls a vertical drag belongs to. */
export const OWN_DRAG = 'input[type="range"], [role="slider"], textarea, [data-own-drag]';
const TEXT_FIELD = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** Whether a drag let go after `dy` px at `speed` px/ms closes a sheet `height` px tall. Pure. */
export function swipeCloses({ dy, speed, height }: { dy: number; speed: number; height: number }, tuning: Partial<SwipeTuning> = {}): boolean {
  const t = { ...SWIPE_DEFAULTS, ...tuning };
  if (dy >= t.flickMinPx && speed >= t.flickSpeed) return true;
  return dy >= Math.min(t.closePx, Math.max(t.closeMinPx, height * t.closeShare));
}

/** Whether the page is pinched larger: then a drag pans it, and nothing here may refuse that. */
export const pinchZoomed = (): boolean => (globalThis.visualViewport?.scale ?? 1) > 1.01;

export const prefersLessMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Whether a drag that starts here belongs to the control under it: a slider, or the field being typed in (its caret, its selection). */
export function ownsDrag(from: Element | null): boolean {
  if (from?.closest?.(OWN_DRAG)) return true;
  const field = from?.closest?.(TEXT_FIELD);
  return !!field && field === from!.ownerDocument.activeElement;
}

/** How long a mouse may move with no button held before its drag is over. */
const UNHEARD_MS = 100;

/** A slider's track is no thicker than this, lying or standing: what is larger both ways is content with a slider in it. */
const TRACK_PX = 100;

/** Whether `el` takes the finger for a slider in it: one with two thumbs often does, its thumbs taking no pointer themselves. */
function dragsThumbs(el: Element): boolean {
  const thumb = [...el.children].some((c) => c.matches('[role="slider"]:not([aria-disabled="true"], [aria-readonly="true"])') && getComputedStyle(c).pointerEvents === 'none');
  if (!thumb) return false;
  const { width, height } = el.getBoundingClientRect();
  return Math.min(width, height) <= TRACK_PX;
}

/** Whether something between `from` and the sheet takes the drag: scrolled down, or with a drag of its own. */
function dragTaken(from: Element | null, sheet: Element): boolean {
  if (ownsDrag(from)) return true;
  for (let el = from; el; el = el.parentElement) {
    if (el !== sheet && dragsThumbs(el)) return true;
    if (el.scrollTop > 0 || getComputedStyle(el).touchAction === 'none') return true;
    if (el === sheet) return false;
  }
  return false;
}

/** Close `sheet` on a swipe down. Returns the detach. */
export function attachSwipe(sheet: HTMLElement, { onClose, enabled = () => true, reducedMotion = prefersLessMotion, grabber = null, tuning }: SwipeOptions): () => void {
  const T = { ...SWIPE_DEFAULTS, ...tuning };
  let start: { x: number; y: number; on: Element } | null = null;
  let dragging = false;
  let recent: { t: number; y: number }[] = [];
  /** What the finger came down on: its touch is told to it alone, so once a redraw has taken it out of the sheet the sheet hears no more. */
  let held: HTMLElement | null = null;
  let sliding: ReturnType<typeof setTimeout> | undefined;
  let tidying: ReturnType<typeof setTimeout> | undefined;
  /** The host's own inline values, and the transform it draws the sheet with, while a drag has replaced them. */
  let was: { transform: string; transition: string; drawn: string } | null = null;

  const place = (dy: number, ms = 0): void => {
    clearTimeout(tidying);
    if (!was) {
      const { transform } = getComputedStyle(sheet);
      was = { transform: sheet.style.transform, transition: sheet.style.transition, drawn: transform && transform !== 'none' ? ` ${transform}` : '' };
    }
    sheet.style.transition = ms > 0 ? `transform ${ms}ms ease-out` : 'none';
    sheet.style.transform = `translateY(${dy}px)${was.drawn}`;
  };
  /** Put the host's own values back, after `ms`. */
  const restore = (ms = 0): void => {
    clearTimeout(tidying);
    if (!was) return;
    const { transform, transition } = was;
    sheet.style.transform = transform;
    if (ms > 0) sheet.style.transition = `transform ${ms}ms ease-out`;
    const done = (): void => {
      sheet.style.transition = transition;
      was = null;
    };
    if (ms > 0) tidying = setTimeout(done, ms);
    else done();
  };
  const forget = (): void => {
    letGo();
    start = null;
    dragging = false;
    recent = [];
  };
  const springBack = (): void => {
    if (dragging) restore(reducedMotion() ? 0 : T.slideMs);
  };

  const begin = (x: number, y: number, t: number, on: Element): void => {
    start = { x, y, on };
    recent = [{ t, y }];
  };
  /** The pointer moved: whether the sheet took it. `free`: the browser has not begun a scroll of its own. */
  const move = (x: number, y: number, t: number, free: boolean): boolean => {
    if (!start) return false;
    const dy = y - start.y;
    if (!dragging) {
      const dx = Math.abs(x - start.x);
      if (Math.max(dx, Math.abs(dy)) < T.slopPx) return false;
      // Sideways, upwards, or already the browser's own scroll: not a swipe. Nor is it this sheet's when another has opened since.
      if (dy < dx * T.steepness || dy < 0 || !free || !enabled(start.on)) {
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
      return restore();
    }
    place(height, T.slideMs);
    sliding = setTimeout(() => {
      sliding = undefined;
      onClose();
      // Still attached: the host kept it open, or hides it a render later. Never left off the screen, nor flashed back.
      if (was) tidying = setTimeout(restore, HIDE_MS);
    }, T.slideMs);
  };
  const cancel = (): void => {
    springBack();
    forget();
  };

  const onGrabber = (target: EventTarget | null): boolean => !!grabber && !!target && grabber.contains(target as Node);

  const onStart = (e: TouchEvent): void => {
    cancel();
    if (sliding !== undefined || e.touches.length !== 1 || !enabled(e.target as Element) || pinchZoomed()) return;
    if (!onGrabber(e.target) && dragTaken(e.target as Element | null, sheet)) return;
    const { clientX, clientY } = e.touches[0]!;
    // A <dialog>'s own backdrop reports the dialog as its target: a drag that starts there is not on the sheet.
    if (e.target === sheet && outside(sheet, clientX, clientY)) return;
    begin(clientX, clientY, e.timeStamp, e.target as Element);
    hold(e.target);
  };
  const onMove = (e: TouchEvent): void => {
    const p = e.touches[0];
    // A scroll the browser has begun has nothing to move in a sheet at its top that does not bounce: the drag is still the sheet's.
    const free = e.cancelable || getComputedStyle(sheet).overscrollBehaviorY === 'none';
    if (p && move(p.clientX, p.clientY, e.timeStamp, free) && e.cancelable) e.preventDefault();
  };
  const onEnd = (e: TouchEvent): void => end(e.timeStamp);
  const gone = (e: TouchEvent): void => {
    if (sheet.contains(e.target as Node)) return;
    if (e.type === 'touchmove') onMove(e);
    else if (e.type === 'touchend') onEnd(e);
    else cancel();
  };
  function hold(target: EventTarget | null): void {
    held = target as HTMLElement | null;
    held?.addEventListener('touchmove', gone, { passive: false });
    held?.addEventListener('touchend', gone);
    held?.addEventListener('touchcancel', gone);
  }
  function letGo(): void {
    held?.removeEventListener('touchmove', gone);
    held?.removeEventListener('touchend', gone);
    held?.removeEventListener('touchcancel', gone);
    held = null;
  }

  // A mouse or a pen, on the grabber alone (elsewhere it selects text and presses buttons).
  let pressed: { x: number; y: number } | null = null;
  /** It has gone further than a press wanders, whichever way. */
  let dragged = false;
  let settling: ReturnType<typeof setTimeout> | undefined;
  const settled = (): void => {
    clearTimeout(settling);
    settling = undefined;
  };
  const onDown = (e: PointerEvent): void => {
    settled();
    pressed = null;
    dragged = false;
    if (e.pointerType === 'touch' || e.button !== 0 || sliding !== undefined || !enabled(e.target as Element)) return;
    grabber?.setPointerCapture?.(e.pointerId);
    pressed = { x: e.clientX, y: e.clientY };
    begin(e.clientX, e.clientY, e.timeStamp, e.target as Element);
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (pressed && Math.max(Math.abs(e.clientX - pressed.x), Math.abs(e.clientY - pressed.y)) >= T.slopPx) dragged = true;
    if (pressed && e.buttons & 1) settled();
    else if (pressed) {
      // The one button let go while another is held is told by a move.
      if (e.button === 0) return onUp(e);
      // Let go where the page did not hear of it (over a dialog of the browser's own); or Safari tells the last moves of a drag late, and its end comes next.
      settling ??= setTimeout(() => onLost(e), UNHEARD_MS);
    }
    move(e.clientX, e.clientY, e.timeStamp, true);
  };
  const onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    pressed = null;
    settled();
    // The click that ends the drag, if there is one, comes at once: a later one is a press (or a key).
    settling = setTimeout(() => (dragged = false));
    end(e.timeStamp);
  };
  const onLost = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    pressed = null;
    settled();
    dragged = false;
    cancel();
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
    letGo();
    clearTimeout(sliding);
    clearTimeout(settling);
    restore();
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
