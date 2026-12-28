/**
 * What a sheet does, for an element the host already has: a panel that lies over the page, from the
 * bottom of a phone. {@link attachSheet} when it opens, `detach` when it closes; the look, the content
 * and the focus stay the host's.
 *
 * - It draws the grabber, so a grabber exists only where the swipe works.
 * - A swipe down moves the sheet and closes it, or it springs back (`./swipe`).
 * - The page behind neither scrolls nor takes input (`./lock`; `showModal()` or `inert`).
 * - The backdrop, Escape and Back close it (`./back` where the browser has no close request).
 * - It stands on the on-screen keyboard (`./keyboard`).
 */
import { createSteps, STEP_KEY, type Steps } from './back.js';
import { standOnKeyboard, type Keyboard } from './keyboard.js';
import { lockPage } from './lock.js';
import { attachSwipe, outside, type SwipeTuning } from './swipe.js';

export type CloseReason = 'swipe' | 'grabber' | 'backdrop' | 'escape' | 'back';

export interface SheetOptions {
  /** Close the sheet: hide or remove it, and call `detach` (before scrolling the page, which is put back where it was held). After a `swipe` it has already slid away. */
  onClose(reason: CloseReason): void;
  /**
   * Whether the panel is a sheet now, from the bottom edge: what shows the grabber and lets a swipe
   * close it. Asked again when the window changes. Default: it reaches the bottom of the screen and
   * nearly its whole width, so a panel that becomes a side column or a centred box stops being one.
   */
  enabled?(): boolean;
  /** The element drawn behind the panel, which closes it when pressed. A `<dialog>` has its own. */
  backdrop?: HTMLElement | null;
  /**
   * The grabber's name for a screen reader ("Close"): it is a button, pressed as well as dragged.
   * An empty string makes it a bare handle, for a sheet that has a close button of its own.
   */
  grabberLabel?: string;
  /** Hold the page still. Default true. A function is asked again when the window changes: `() => isBottomSheet(panel)` for a panel the page is used beside when it stands at the side. */
  lock?: boolean | (() => boolean);
  /** Make everything beside the panel inert. Default: true, except for a modal `<dialog>`, which already does. */
  inert?: boolean;
  /** Close on Escape. Default true. */
  escape?: boolean;
  /** Close on Back. Default true. */
  back?: boolean;
  reducedMotion?(): boolean;
  tuning?: Partial<SwipeTuning>;
}

export interface AttachedSheet {
  /** The grabber (hidden while the panel is not a sheet). */
  readonly grabber: HTMLElement;
  detach(): void;
}

/** Marks the panel while its behaviour is attached, and the grabber. A host may place its own empty `[data-sheet-grabber]`. */
export const SHEET_ATTR = 'data-sheet';
export const GRABBER_ATTR = 'data-sheet-grabber';

/** Whether a panel is a sheet from the bottom of the window. */
export function isBottomSheet(panel: Element): boolean {
  const r = panel.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  return r.width >= clientWidth * 0.9 && r.bottom >= clientHeight - 1;
}

function drawGrabber(panel: HTMLElement, label: string): { el: HTMLElement; undo(): void } {
  // Not that of an open sheet inside this one.
  const place = [...panel.querySelectorAll<HTMLElement>(`[${GRABBER_ATTR}]`)].find((el) => el.closest(`[${SHEET_ATTR}]`) === panel);
  const el = document.createElement(label ? 'button' : 'div');
  el.setAttribute(GRABBER_ATTR, '');
  if (el instanceof HTMLButtonElement) {
    el.type = 'button';
    el.setAttribute('aria-label', label);
  } else el.setAttribute('aria-hidden', 'true');
  // Content scrolls under it. Inside a padded panel it stands clear of the panel's round corners, and its own would let the text through.
  const padded = parseFloat(getComputedStyle(panel).paddingLeft) > 0;
  // Inline, so there is no stylesheet to forget; a host restyles it through the custom properties.
  Object.assign(el.style, {
    display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', position: 'sticky', top: '0', zIndex: '1', boxSizing: 'border-box',
    width: '100%', height: 'var(--sheetgrab-height, 24px)', minHeight: '0', margin: '0', padding: '0', border: '0', borderRadius: padded ? '0' : 'inherit', background: 'inherit', color: 'inherit',
    boxShadow: 'none', cursor: 'grab', touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none', webkitTapHighlightColor: 'transparent',
  });
  const bar = document.createElement('span');
  Object.assign(bar.style, { display: 'block', width: '36px', height: '4px', borderRadius: '2px', background: 'var(--sheetgrab-color, currentColor)', opacity: 'var(--sheetgrab-opacity, 0.45)', pointerEvents: 'none' });
  el.append(bar);
  if (!place) {
    panel.prepend(el);
    return { el, undo: () => el.remove() };
  }
  // The host's place holds it without a box of its own, so it sticks to the panel's top as it does anywhere else.
  const { display } = place.style;
  place.style.display = 'contents';
  place.append(el);
  return {
    el,
    undo() {
      el.remove();
      place.style.display = display;
    },
  };
}

interface Open {
  panel: HTMLElement;
  backdrop: HTMLElement | null;
  inert: boolean;
}
/** Whether the browser itself keeps input from everything else, now. */
function isModal(el: Element): boolean {
  try {
    return el.matches(':modal');
  } catch {
    // A browser from before `:modal`.
    return el instanceof HTMLDialogElement && el.open;
  }
}
/** The open sheets, the top one last. */
const open: Open[] = [];
let quieted: Element[] = [];
let newcomers: MutationObserver | null = null;
/** What the page drew late and is not looked at yet, whichever sheets open or close meanwhile. */
const pending = new Set<Element>();
/** Look at what was drawn, with the sheets open now; none when they make nothing inert. */
let judge: ((late: Element[]) => void) | null = null;
/** What the page drew late and was left live, and the panels it was drawn over: live over each of them, also once the topmost has closed. */
const onTopOf = new WeakMap<Element, Element[]>();

/**
 * Whether what the page has just drawn surely lies under the open sheets: it takes room in the page, and no
 * look finds it on top. A control wrongly made inert is dead, one wrongly left live can only be reached unseen:
 * so what floats (a menu, a toast) is left live, wherever it stands as it comes in, and what has no box yet too.
 */
function liesUnder(el: Element, backdrop: boolean): boolean {
  const within = [...el.querySelectorAll('*')];
  if (within.some((e) => getComputedStyle(e).position === 'fixed')) return false;
  const area = (e: Element): boolean => {
    const { width, height } = e.getBoundingClientRect();
    return width > 0 && height > 0;
  };
  // A portal's own element is often empty: what is drawn in it tells.
  const drawn = area(el) ? el : within.find(area);
  if (!drawn) return false;
  for (let e: Element | null = drawn; e && el.contains(e); e = e.parentElement) {
    const { position, zIndex } = getComputedStyle(e);
    if (/^(fixed|absolute|sticky)$/.test(position) || /\d/.test(zIndex)) return false;
  }
  // Drawn beside the panel in a frame of their own, say.
  const { left, top, width, height } = drawn.getBoundingClientRect();
  return !(backdrop && el.contains(document.elementFromPoint?.(left + width / 2, top + height / 2) ?? null));
}

/** Note what the page has drawn, to be looked at a frame later, when it has styled and placed it. */
function noteDrawn(changes: MutationRecord[]): void {
  // One that was only moved stays as it was: the host may have made it live again.
  const moved = new Set(changes.flatMap((c) => [...c.removedNodes]));
  const waiting = pending.size > 0;
  for (const { addedNodes } of changes) for (const el of addedNodes) if (el instanceof Element && !moved.has(el)) pending.add(el);
  if (waiting || pending.size === 0) return;
  requestAnimationFrame(() => {
    const late = [...pending].filter((el) => el.isConnected);
    pending.clear();
    judge?.(late);
  });
}

/**
 * Make inert everything but the open sheets from the topmost that asks for it up, and their backdrops;
 * and what the page draws beside them later, if it lies under them.
 */
function quiet(): void {
  noteDrawn(newcomers?.takeRecords() ?? []);
  newcomers?.disconnect();
  newcomers = null;
  judge = null;
  for (const el of quieted.splice(0)) el.removeAttribute('inert');
  const first = open.map((o) => o.inert).lastIndexOf(true);
  if (first < 0) return;
  const live = open.slice(first).flatMap((o) => (o.backdrop ? [o.panel, o.backdrop] : [o.panel]));
  const backdrop = open.slice(first).some((o) => o.backdrop);
  const { panel } = open[first]!;
  const hush = (el: Element): void => {
    if (live.includes(el as HTMLElement) || el.hasAttribute('inert') || pending.has(el) || onTopOf.get(el)?.includes(panel) || /^(SCRIPT|STYLE|LINK)$/.test(el.tagName)) return;
    if (live.some((l) => el.contains(l))) return walk(el);
    el.setAttribute('inert', '');
    quieted.push(el);
  };
  judge = (late) => {
    // All the looking first: each change made between two looks would lay the page out again.
    const under = new Set(late.filter((el) => liesUnder(el, backdrop)));
    for (const el of late) {
      if (under.has(el)) onTopOf.delete(el), hush(el);
      else onTopOf.set(el, open.map((o) => o.panel));
    }
  };
  newcomers = new MutationObserver(noteDrawn);
  const walk = (parent: Element): void => {
    newcomers!.observe(parent, { childList: true });
    for (const el of parent.children) hush(el);
  };
  walk(document.body);
}

interface Watcher {
  onclose: ((e: Event) => void) | null;
  destroy(): void;
}
const watcherClass = (): (new () => Watcher) | undefined => (globalThis as { CloseWatcher?: new () => Watcher }).CloseWatcher;
/** Chromium sends Android's Back as a close request. Having `CloseWatcher` does not tell: Safari has it, and its Back is only a step in the history. */
const chromium = (): boolean => /Chrom(e|ium)\//.test(navigator.userAgent);
const coarse = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** One for the page, also when it holds two copies of this package: each would take the other's steps for the page's own. */
const STEPS = Symbol.for('sheetgrab.steps');
const history = (): Steps => ((window as unknown as Record<symbol, Steps | undefined>)[STEPS] ??= createSteps(window as unknown as Parameters<typeof createSteps>[0]));

// The page may have been loaded again among steps left behind, or on one (with a sheet open): they are to be crossed before any sheet opens.
if (typeof window !== 'undefined' && !chromium() && (coarse() || STEP_KEY in Object(window.history.state))) history();

/** When Escape was last pressed: what tells its close request from Back's. */
let escaped = -Infinity;
const ESCAPE_MS = 100;
const requested = (e: { timeStamp: number }): CloseReason => (e.timeStamp - escaped < ESCAPE_MS ? 'escape' : 'back');

/** Give an open panel a sheet's behaviour. Call `detach` when it closes, however it closes. */
export function attachSheet(panel: HTMLElement, options: SheetOptions): AttachedSheet {
  const { onClose, enabled = () => isBottomSheet(panel), backdrop = null, grabberLabel = 'Close', lock = true, escape = true, back = true, reducedMotion, tuning } = options;
  const modal = panel instanceof HTMLDialogElement && panel.open;
  const undo: (() => void)[] = [];
  const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opts?: AddEventListenerOptions): void => {
    target.addEventListener(type, fn as EventListener, opts);
    undo.push(() => target.removeEventListener(type, fn as EventListener, opts));
  };
  const top = (): boolean => open[open.length - 1]?.panel === panel;
  let attached = true;
  const close = (reason: CloseReason): void => {
    if (attached) onClose(reason);
  };

  const entry: Open = { panel, backdrop, inert: options.inert ?? !modal };
  open.push(entry);
  panel.setAttribute(SHEET_ATTR, '');
  const overscroll = panel.style.overscrollBehavior;
  // `none`, not `contain`: a sheet at its top that bounced would take the pull that closes it.
  panel.style.overscrollBehavior = 'none';
  undo.push(() => {
    open.splice(open.indexOf(entry), 1);
    quiet();
    panel.removeAttribute(SHEET_ATTR);
    panel.style.overscrollBehavior = overscroll;
  });

  const grabber = drawGrabber(panel, grabberLabel);
  undo.push(grabber.undo);
  let sheet = enabled();
  let keyboard: Keyboard | null = null;
  let letPageGo: (() => void) | null = null;
  undo.push(() => letPageGo?.());
  const measure = (): void => {
    if (keyboard?.up()) return;
    sheet = enabled();
    grabber.el.style.display = sheet ? 'flex' : 'none';
    if (typeof lock === 'function' ? lock() : lock) letPageGo ??= lockPage(panel);
    else {
      letPageGo?.();
      letPageGo = null;
    }
  };
  measure();
  on(window, 'resize', measure);
  /** A drag on a sheet drawn inside this one, or on its backdrop, comes here too: it is that sheet's. */
  const theirs = (o: Open, on: Element): boolean => [o.panel, o.backdrop].some((el) => el?.contains(on) && !el.contains(panel));
  /** So is any drag once a sheet opened over this one takes all the input: a long press opened it, and the finger went on. */
  const covers = (o: Open): boolean => open.indexOf(o) > open.indexOf(entry) && !o.panel.contains(panel) && (o.inert || isModal(o.panel));
  const mine = (on: Element): boolean => !open.some((o) => theirs(o, on) || covers(o));
  undo.push(attachSwipe(panel, { onClose: () => close('swipe'), enabled: (on) => sheet && mine(on), grabber: grabber.el, ...(reducedMotion && { reducedMotion }), ...(tuning && { tuning }) }));
  if (grabber.el instanceof HTMLButtonElement) on(grabber.el, 'click', () => close('grabber'));

  quiet();
  keyboard = standOnKeyboard(panel, () => sheet, measure);
  undo.push(keyboard.release);

  // A backdrop may hold the panel: a press on the panel is not one on it.
  if (backdrop) on(backdrop, 'click', (e) => void (panel.contains(e.target as Node) || close('backdrop')));
  else if (panel instanceof HTMLDialogElement) {
    // The dialog's own backdrop: a press that begins and ends outside its box. (A drag that selects text and ends out there also clicks the dialog.)
    let began = true;
    on<PointerEvent>(panel, 'pointerdown', (e) => void (began = e.target === panel && outside(panel, e.clientX, e.clientY)));
    on<MouseEvent>(panel, 'click', (e) => {
      if (began && e.target === panel && outside(panel, e.clientX, e.clientY)) close('backdrop');
    });
  }

  on<KeyboardEvent>(window, 'keydown', (e) => void (e.key === 'Escape' && (escaped = e.timeStamp)), { capture: true });
  if (panel instanceof HTMLDialogElement) {
    // A modal dialog's own close request: Escape, and Back where the browser sends it one.
    on(panel, 'cancel', (e) => {
      if (e.target !== panel) return;
      e.preventDefault();
      close(requested(e));
    });
    // Closed some other way (`<form method="dialog">`, `dialog.close()`): the page is not left held.
    on(panel, 'close', (e) => void (e.target === panel && !panel.open && detach()));
  }
  if (escape && !modal)
    on<KeyboardEvent>(document, 'keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !top()) return;
      e.preventDefault();
      close('escape');
    });
  if (back) {
    const Watcher = watcherClass();
    if (!chromium()) {
      if (coarse()) undo.push(history().open(() => close('back')));
    } else if (Watcher && !modal) {
      const watcher = new Watcher();
      watcher.onclose = (e) => close(requested(e));
      undo.push(() => {
        watcher.onclose = null;
        watcher.destroy();
      });
    }
  }

  function detach(): void {
    if (!attached) return;
    attached = false;
    for (const f of undo.splice(0).reverse()) f();
  }
  return { grabber: grabber.el, detach };
}
