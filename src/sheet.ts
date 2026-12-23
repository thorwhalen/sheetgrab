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
import { createSteps, type Steps } from './back.js';
import { standOnKeyboard } from './keyboard.js';
import { lockPage } from './lock.js';
import { attachSwipe, outside, type SwipeTuning } from './swipe.js';

export type CloseReason = 'swipe' | 'grabber' | 'backdrop' | 'escape' | 'back';

export interface SheetOptions {
  /** Close the sheet: hide or remove it, and call `detach`. */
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
  /** Hold the page still. Default true. */
  lock?: boolean;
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
  const own = panel.querySelector<HTMLElement>(`[${GRABBER_ATTR}]`);
  const el = own ?? document.createElement(label ? 'button' : 'div');
  el.setAttribute(GRABBER_ATTR, '');
  if (el instanceof HTMLButtonElement) {
    el.type = 'button';
    el.setAttribute('aria-label', label || 'Close');
  } else el.setAttribute('aria-hidden', 'true');
  // Inline, so there is no stylesheet to forget; a host restyles it through the two custom properties.
  Object.assign(el.style, {
    display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', position: 'sticky', top: '0', zIndex: '1', boxSizing: 'border-box',
    width: '100%', height: 'var(--sheetgrab-height, 24px)', minHeight: '0', margin: '0', padding: '0', border: '0', borderRadius: 'inherit', background: 'inherit', color: 'inherit',
    boxShadow: 'none', cursor: 'grab', touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none', webkitTapHighlightColor: 'transparent',
  });
  const bar = document.createElement('span');
  Object.assign(bar.style, { display: 'block', width: '36px', height: '4px', borderRadius: '2px', background: 'var(--sheetgrab-color, currentColor)', opacity: 'var(--sheetgrab-opacity, 0.45)', pointerEvents: 'none' });
  el.replaceChildren(bar);
  if (!own) panel.prepend(el);
  return { el, undo: () => (own ? own.replaceChildren() : el.remove()) };
}

/** Make everything beside `panel`, up to the body, inert (not `keep`, nor what is inert already). */
function inertBeside(panel: Element, keep: readonly (Element | null | undefined)[]): () => void {
  const made: Element[] = [];
  for (let el: Element = panel; el.parentElement && el !== document.body; el = el.parentElement) {
    for (const other of el.parentElement.children) {
      if (other === el || keep.includes(other) || other.hasAttribute('inert') || /^(SCRIPT|STYLE|LINK)$/.test(other.tagName)) continue;
      other.setAttribute('inert', '');
      made.push(other);
    }
  }
  return () => made.forEach((el) => el.removeAttribute('inert'));
}

const open: HTMLElement[] = [];
let steps: Steps | null = null;
interface Watcher {
  onclose: (() => void) | null;
  destroy(): void;
}
const watcherClass = (): (new () => Watcher) | undefined => (globalThis as { CloseWatcher?: new () => Watcher }).CloseWatcher;
const coarse = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Give an open panel a sheet's behaviour. Call `detach` when it closes, however it closes. */
export function attachSheet(panel: HTMLElement, options: SheetOptions): AttachedSheet {
  const { onClose, enabled = () => isBottomSheet(panel), backdrop = null, grabberLabel = 'Close', lock = true, escape = true, back = true, reducedMotion, tuning } = options;
  const modal = panel instanceof HTMLDialogElement && panel.open;
  const undo: (() => void)[] = [];
  const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opts?: AddEventListenerOptions): void => {
    target.addEventListener(type, fn as EventListener, opts);
    undo.push(() => target.removeEventListener(type, fn as EventListener, opts));
  };
  const top = (): boolean => open[open.length - 1] === panel;
  let attached = true;
  const close = (reason: CloseReason): void => {
    if (attached) onClose(reason);
  };

  open.push(panel);
  panel.setAttribute(SHEET_ATTR, '');
  const overscroll = panel.style.overscrollBehavior;
  panel.style.overscrollBehavior = 'contain';
  undo.push(() => {
    open.splice(open.lastIndexOf(panel), 1);
    panel.removeAttribute(SHEET_ATTR);
    panel.style.overscrollBehavior = overscroll;
  });

  const grabber = drawGrabber(panel, grabberLabel);
  undo.push(grabber.undo);
  let sheet = enabled();
  const measure = (): void => {
    sheet = enabled();
    grabber.el.style.display = sheet ? 'flex' : 'none';
  };
  measure();
  on(window, 'resize', measure);
  undo.push(attachSwipe(panel, { onClose: () => close('swipe'), enabled: () => sheet, grabber: grabber.el, ...(reducedMotion && { reducedMotion }), ...(tuning && { tuning }) }));
  if (grabber.el instanceof HTMLButtonElement) on(grabber.el, 'click', () => close('grabber'));

  if (lock) undo.push(lockPage(panel));
  if (options.inert ?? !modal) undo.push(inertBeside(panel, [backdrop]));
  undo.push(standOnKeyboard(panel, () => sheet));

  if (backdrop) on(backdrop, 'click', () => close('backdrop'));
  else if (panel instanceof HTMLDialogElement) {
    // The dialog's own backdrop: a press that begins and ends outside its box. (A drag that selects text and ends out there also clicks the dialog.)
    let began = true;
    on<PointerEvent>(panel, 'pointerdown', (e) => void (began = e.target === panel && outside(panel, e.clientX, e.clientY)));
    on<MouseEvent>(panel, 'click', (e) => {
      if (began && e.target === panel && outside(panel, e.clientX, e.clientY)) close('backdrop');
    });
  }

  // A modal dialog's own close request: Escape, and Back where the browser sends it one.
  if (panel instanceof HTMLDialogElement)
    on(panel, 'cancel', (e) => {
      if (e.target !== panel) return;
      e.preventDefault();
      close('escape');
    });
  if (escape && !modal)
    on<KeyboardEvent>(document, 'keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !top()) return;
      e.preventDefault();
      close('escape');
    });
  if (back) {
    const Watcher = watcherClass();
    if (Watcher && !modal) {
      const watcher = new Watcher();
      watcher.onclose = () => close('back');
      undo.push(() => {
        watcher.onclose = null;
        watcher.destroy();
      });
    } else if (!Watcher && coarse()) {
      steps ??= createSteps(window as unknown as Parameters<typeof createSteps>[0]);
      undo.push(steps.open(() => close('back')));
    }
  }

  return {
    grabber: grabber.el,
    detach() {
      if (!attached) return;
      attached = false;
      for (const f of undo.splice(0).reverse()) f();
    },
  };
}
