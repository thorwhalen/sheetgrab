/**
 * Back closes the open sheet, in a browser that does not say so itself.
 *
 * Android's Back reaches a `<dialog>` or a `CloseWatcher` as a close request, in Chromium. Safari's Back
 * and its swipe from the edge do not, though it has `CloseWatcher` (it means Escape there), nor does
 * Firefox's. So there an open sheet holds one history entry (a step) and Back pops it. A step is not a
 * place: it shows what the entry under it (its base) shows. So nothing else on the page may notice it:
 *
 * - a `popstate` that only crosses a step is heard here first and goes no further, so a router never
 *   re-renders for it;
 * - an address the page replaced while the sheet was open is carried down to the base;
 * - a step whose sheet is gone (a place was opened over it, the page was loaded again) is dead: whoever
 *   lands on it is taken on, so no press of Back or Forward does nothing.
 *
 * (Chromium calls a window's own listeners in the order they were added, capture or not, so there a
 * router made earlier would hear a step: none is made there.)
 */

/** The markers. A step carries its depth and, like the entry it was pushed over, the base's id; a dead step with places over it, `sheetgrabUnder`. */
export const STEP_KEY = 'sheetgrabStep';
export const BASE_KEY = 'sheetgrabBase';
const UNDER_KEY = 'sheetgrabUnder';

/** The slice of the window the steps use (a test passes its own). */
export interface StepsWindow {
  location: { href: string };
  history: { state: unknown; pushState(state: unknown, unused: string, url?: string | URL | null): void; replaceState(state: unknown, unused: string, url?: string | URL | null): void; go(n: number): void };
  addEventListener(type: string, fn: (e: { stopImmediatePropagation(): void }) => void, options?: { capture: true }): void;
  scrollX: number;
  scrollY: number;
  scrollTo(options: { left: number; top: number; behavior: 'instant' }): void;
}

export interface Steps {
  /** A sheet opened: `close` runs when Back pops its step. Returns the release, for a sheet closed any other way. */
  open(close: () => void): () => void;
}

/** Long enough for a navigation the sheet's own action began to show itself; too short to press Back in. */
const LEAVE_MS = 20;
/** A `go` with nowhere to go says nothing: after this long its `popstate` is not coming. */
const POP_MS = 400;

const read = (state: unknown, key: string): unknown => (typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[key] : undefined);
const depth = (state: unknown): number => Number(read(state, STEP_KEY) ?? 0);
const newId = (): string => Math.random().toString(36).slice(2);

export function createSteps(win: StepsWindow): Steps {
  const stack: { close: () => void }[] = [];
  const { history, location } = win;
  /** Steps let go by our own closes, waiting for one `go` (several closes in one tick go back once). */
  let pending = 0;
  /** `popstate`s our own `go` will cause, and where the page was scrolled when it was called. */
  let ownPops = 0;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  let scrolled = { x: 0, y: 0 };
  /** The page is on its way to another document. */
  let leaving = false;
  /** The entry the page is on, so a `popstate` knows the one it left. */
  let here: { state: unknown; href: string };
  const look = (): void => void (here = { state: history.state, href: location.href });
  look();

  const go = (n: number): void => {
    ownPops += 1;
    scrolled = { x: win.scrollX, y: win.scrollY };
    clearTimeout(giveUp);
    giveUp = setTimeout(() => (ownPops = 0), POP_MS);
    history.go(n);
  };
  const flush = (): void => {
    const n = pending;
    pending = 0;
    // The page went somewhere over the step, or is leaving: a step back would undo that.
    if (n > 0 && !leaving && depth(history.state) > 0) go(-n);
  };
  /** The browser puts the page back where it was scrolled when the sheet opened: not where the sheet's action may have moved it. */
  const keepScroll = ({ x, y }: { x: number; y: number }): void => {
    const put = (): void => {
      if (win.scrollX !== x || win.scrollY !== y) win.scrollTo({ left: x, top: y, behavior: 'instant' });
    };
    put();
    globalThis.requestAnimationFrame?.(put);
  };

  const onPop = (e: { stopImmediatePropagation(): void }): void => {
    const left = here;
    look();
    const own = ownPops > 0;
    if (own) ownPops -= 1;
    const base = read(here.state, BASE_KEY);
    const crossed = base !== undefined && base === read(left.state, BASE_KEY);
    const [from, to] = [depth(left.state), depth(here.state)];
    if (own || crossed) {
      e.stopImmediatePropagation();
      if (crossed && from > to && left.href !== here.href) history.replaceState(here.state, '', left.href);
      if (own) {
        keepScroll(scrolled);
        if (to > stack.length) go(-1);
        return;
      }
      if (to < from) {
        // Back. With no sheet to close, the press is still owed.
        if (stack.length === 0) return go(-1);
        while (stack.length > to) stack.pop()!.close();
        return;
      }
      // Forward onto a dead step: on to the place over it, or back if there is none.
      if (to > stack.length) go(read(here.state, UNDER_KEY) ? 1 : -1);
      return;
    }
    if (to === 0) {
      // A place opened over the sheets (a link followed): they close on it, and their steps stay behind.
      for (const s of stack.splice(0).reverse()) s.close();
    } else if (stack.length === 0) {
      // Back from a place onto a dead step: the page has drawn it (it hears this event); on to the base it doubles.
      history.replaceState({ ...(here.state as object), [UNDER_KEY]: true }, '');
      go(-1);
    }
  };

  win.addEventListener('popstate', onPop, { capture: true });
  // What the page writes into the entry it is on, read as it is written: by the next `popstate` it is another entry's.
  for (const name of ['pushState', 'replaceState'] as const) {
    const write = history[name].bind(history);
    history[name] = (...args) => {
      write(...args);
      look();
    };
  }
  win.addEventListener('beforeunload', () => {
    leaving = true;
    setTimeout(() => (leaving = false), POP_MS);
  });
  win.addEventListener('pageshow', () => (leaving = false));
  // Safari fires no `beforeunload` on iOS; its Navigation API says it.
  (win as { navigation?: { addEventListener(type: 'navigate', fn: (e: { destination?: { sameDocument?: boolean } }) => void): void } }).navigation?.addEventListener('navigate', (e) => {
    if (e.destination?.sameDocument !== false) return;
    leaving = true;
    setTimeout(() => (leaving = false), POP_MS);
  });
  // The page was loaded on a step (a reload with a sheet open): no sheet is open now.
  if (depth(here!.state) > 0) go(-depth(here!.state));

  return {
    open(close) {
      const step = { close };
      stack.push(step);
      if (read(history.state, BASE_KEY) === undefined) history.replaceState({ ...(history.state as object | null), [BASE_KEY]: newId() }, '');
      history.pushState({ ...(history.state as object), [STEP_KEY]: depth(history.state) + 1, [UNDER_KEY]: undefined }, '');
      return () => {
        const i = stack.indexOf(step);
        if (i < 0) return;
        if (pending === 0) setTimeout(flush, LEAVE_MS);
        pending += stack.length - i;
        stack.splice(i);
      };
    },
  };
}
