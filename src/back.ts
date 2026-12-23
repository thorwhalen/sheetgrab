/**
 * Back closes the open sheet, in a browser that does not say so itself.
 *
 * Android's Back reaches a `<dialog>` or a `CloseWatcher` as a close request, in Chromium. Safari's Back
 * and its swipe from the edge do not, though it has `CloseWatcher` (it means Escape there), nor does
 * Firefox's. So there an open sheet holds one history entry (a step) and Back pops it. A step is not a
 * place: it shows what the entry under it (its base) shows. So nothing else on the page may notice it:
 *
 * - a `popstate` that only crosses a step is heard here first and goes no further, so a router never
 *   re-renders for it; nor does the `hashchange` that follows when the sheet had changed the fragment;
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

/** A `popstate`, or a `hashchange` with its two addresses. */
interface StepEvent {
  stopImmediatePropagation(): void;
  oldURL?: string;
  newURL?: string;
}

/** The slice of the window the steps use (a test passes its own). */
export interface StepsWindow {
  location: { href: string };
  history: { state: unknown; pushState(state: unknown, unused: string, url?: string | URL | null): void; replaceState(state: unknown, unused: string, url?: string | URL | null): void; go(n: number): void };
  addEventListener(type: string, fn: (e: StepEvent) => void, options?: { capture: true }): void;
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
/** A `go` that may have nowhere to go says nothing: after this long its `popstate` is not coming. */
const POP_MS = 400;

const MARKERS = [STEP_KEY, BASE_KEY, UNDER_KEY];
const read = (state: unknown, key: string): unknown => (typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[key] : undefined);
const depthOf = (state: unknown): number => Number(read(state, STEP_KEY) ?? 0);
const baseOf = (state: unknown): unknown => read(state, BASE_KEY);
const newId = (): string => Math.random().toString(36).slice(2);
/** A state the page writes, with the markers of the entry it writes to and no others. */
const marked = (state: unknown, on: unknown): unknown => {
  if (state !== null && state !== undefined && typeof state !== 'object') return state;
  const kept = MARKERS.filter((k) => read(on, k) !== undefined).map((k) => [k, read(on, k)]);
  if (kept.length === 0 && !MARKERS.some((k) => read(state, k) !== undefined)) return state;
  return { ...Object.fromEntries(Object.entries(state ?? {}).filter(([k]) => !MARKERS.includes(k))), ...Object.fromEntries(kept) };
};

export function createSteps(win: StepsWindow): Steps {
  const stack: { close: () => void; base: unknown; depth: number }[] = [];
  const { history, location } = win;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  let flushing = false;
  /** `popstate`s our own `go` will cause, and where the page was scrolled when it was called. */
  let ownPops = 0;
  /** The last of them only turns Forward back from a dead step: what that step remembers is old. */
  let turnedBack = false;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  let scrolled = { x: 0, y: 0 };
  /** The page is on its way to another document. */
  let leaving = false;
  /** The entry the page is on, so a `popstate` knows the one it left. */
  let here: { state: unknown; href: string } = { state: null, href: '' };
  const look = (): void => void (here = { state: history.state, href: location.href });
  look();

  /** How deep the open sheets go on the entry `state` is of: a step deeper than that is dead. */
  const live = (state: unknown): number => Math.max(0, ...stack.filter((s) => s.base === baseOf(state)).map((s) => s.depth));
  /** `sure`: there is an entry there (a step has its base under it). */
  const go = (n: number, sure = true): void => {
    ownPops += 1;
    scrolled = { x: win.scrollX, y: win.scrollY };
    clearTimeout(giveUp);
    if (!sure) giveUp = setTimeout(() => (ownPops = 0), POP_MS);
    history.go(n);
  };
  /** Off the dead steps, if the page is still on one: gone somewhere over it, or leaving, a step back would undo that. */
  const flush = (): void => {
    flushing = false;
    const dead = depthOf(history.state) - live(history.state);
    if (dead > 0 && !leaving) go(-dead);
  };
  /** The browser puts the page back where it was scrolled when the sheet opened: not where the sheet's action may have moved it. */
  const keepScroll = ({ x, y }: { x: number; y: number }): void => {
    const put = (): void => {
      if (win.scrollX !== x || win.scrollY !== y) win.scrollTo({ left: x, top: y, behavior: 'instant' });
    };
    put();
    globalThis.requestAnimationFrame?.(put);
  };

  /** The addresses on the two sides of the last step crossed: a `hashchange` between them is the step's. */
  let crossed: { from: string; to: string } | null = null;
  const onHash = (e: StepEvent): void => {
    if (crossed && e.oldURL === crossed.from && e.newURL === crossed.to) e.stopImmediatePropagation();
    crossed = null;
  };

  const onPop = (e: StepEvent): void => {
    const left = here;
    look();
    crossed = null;
    const own = ownPops > 0;
    if (own) ownPops -= 1;
    const [from, to] = [depthOf(left.state), depthOf(here.state)];
    if (baseOf(here.state) !== undefined && baseOf(here.state) === baseOf(left.state)) {
      // Only a step was crossed: the page shows what it showed.
      e.stopImmediatePropagation();
      crossed = { from: left.href, to: here.href };
      const old = own && turnedBack;
      turnedBack = false;
      if (from > to && left.href !== here.href && !old) {
        replace(here.state, '', left.href);
        look();
      }
      if (own) keepScroll(scrolled);
      const dead = to - live(here.state);
      if (to < from && !own) {
        const closing = stack.filter((s) => s.base === baseOf(here.state) && s.depth > to);
        // Back. With no sheet to close, the press is still owed.
        if (closing.length === 0) return dead > 0 ? go(-dead) : go(-1, false);
        for (const s of closing) stack.splice(stack.indexOf(s), 1);
        for (const s of closing.reverse()) s.close();
      } else if (dead > 0) {
        // Forward onto a dead step: on to the place over it, or back if there is none.
        const on = !own && Boolean(read(here.state, UNDER_KEY));
        turnedBack = !own && !on;
        go(on ? 1 : -dead);
      }
      return;
    }
    if (to === 0) {
      // A place opened over the sheets (a link followed): they close on it, and their steps stay behind.
      for (const s of stack.splice(0).reverse()) s.close();
    } else if (live(here.state) < to) {
      // Back from a place onto a dead step: the page has drawn it (it hears this event); on to the base it doubles.
      replace({ ...(here.state as object), [UNDER_KEY]: true }, '');
      look();
      go(live(here.state) - to);
    }
  };

  win.addEventListener('popstate', onPop, { capture: true });
  win.addEventListener('hashchange', onHash, { capture: true });
  // The page's own writes: read as they are made (by the next `popstate` it is another entry's), and a step stays a step, a new place a place.
  history.pushState = (state, unused, url) => {
    push(marked(state, null), unused, url);
    look();
  };
  history.replaceState = (state, unused, url) => {
    replace(marked(state, history.state), unused, url);
    look();
  };
  const leave = (): void => {
    leaving = true;
    setTimeout(() => (leaving = false), POP_MS);
  };
  win.addEventListener('beforeunload', leave);
  win.addEventListener('pageshow', () => (leaving = false));
  // Safari fires no `beforeunload` on iOS; its Navigation API says it.
  (win as { navigation?: { addEventListener(type: 'navigate', fn: (e: { destination?: { sameDocument?: boolean } }) => void): void } }).navigation?.addEventListener('navigate', (e) => {
    if (e.destination?.sameDocument === false) leave();
  });
  // The page was loaded on a step (a reload with a sheet open): no sheet is open now.
  flush();

  return {
    open(close) {
      if (baseOf(history.state) === undefined) replace({ ...(history.state as object | null), [BASE_KEY]: newId() }, '');
      const state = history.state as object;
      const step = { close, base: baseOf(state), depth: depthOf(state) + 1 };
      stack.push(step);
      push({ ...state, [STEP_KEY]: step.depth, [UNDER_KEY]: undefined }, '');
      look();
      return () => {
        const i = stack.indexOf(step);
        if (i < 0) return;
        stack.splice(i, 1);
        if (!flushing) setTimeout(flush, LEAVE_MS);
        flushing = true;
      };
    },
  };
}
