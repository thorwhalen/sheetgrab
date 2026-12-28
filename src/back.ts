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
 * - an address the page replaced on one side of a step is carried to the other when the step is crossed;
 * - a step whose sheet is gone (a place was opened over it, the page was loaded again) is dead: whoever
 *   lands on it is taken on the way they were going, over every dead step there is: Back to the base, and
 *   past it when the page already showed that; Forward to the place over the steps, or back when there is
 *   none. So no press of Back or Forward does nothing;
 * - the scroll is the page's own. It is kept only when a step is taken off under a page that stays; on
 *   the way back from a place it belongs to the browser, or to the router that restores it.
 *
 * (Chromium calls a window's own listeners in the order they were added, capture or not, so there a
 * router made earlier would hear a step: none is made there.)
 */

/** The markers. A step carries its depth and, like the entry it was pushed over, the base's id; the entries a person comes back to from a place opened over steps, the depth of that place. */
export const STEP_KEY = 'sheetgrabStep';
export const BASE_KEY = 'sheetgrabBase';
const PLACE_KEY = 'sheetgrabPlace';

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

const MARKERS = [STEP_KEY, BASE_KEY, PLACE_KEY];
const read = (state: unknown, key: string): unknown => (typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[key] : undefined);
const depthOf = (state: unknown): number => Number(read(state, STEP_KEY) ?? 0);
const baseOf = (state: unknown): unknown => read(state, BASE_KEY);
/** How deep the place over the steps lies, or 0. */
const placeOf = (state: unknown): number => Number(read(state, PLACE_KEY) ?? 0);
const newId = (): string => Math.random().toString(36).slice(2);
/** A state the page writes, with the markers of the entry it writes to and no others. */
const marked = (state: unknown, on: unknown): unknown => {
  if (state !== null && state !== undefined && typeof state !== 'object') return state;
  const kept = MARKERS.filter((k) => read(on, k) !== undefined).map((k) => [k, read(on, k)]);
  if (kept.length === 0 && !MARKERS.some((k) => read(state, k) !== undefined)) return state;
  return { ...Object.fromEntries(Object.entries(state ?? {}).filter(([k]) => !MARKERS.includes(k))), ...Object.fromEntries(kept) };
};

interface Scroll {
  x: number;
  y: number;
}
/** A `go` of our own, until the `popstate` it causes. */
interface Going {
  /** The depth it lands on; none when it leaves the base and its steps. */
  to?: number;
  /** The entry its steps stand on. */
  base?: unknown;
  /** Where the page is to stay scrolled. */
  scroll?: Scroll;
  /** A press of Back is still owed once the base is reached. */
  owed?: boolean;
  /** Its `popstate` is long due: Firefox drops a `go` when a place or a step is pushed meanwhile. */
  late?: boolean;
}

export function createSteps(win: StepsWindow): Steps {
  const stack: { close: () => void; base: unknown; depth: number }[] = [];
  const { history, location } = win;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  let flushing = false;
  /** A flush found one of ours on its way, and left the rest to it. */
  let held = false;
  let going: Going | null = null;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  /** The page is on its way to another document. */
  let leaving = false;
  /** The entry the page is on, so a `popstate` knows the one it left. */
  let here: { state: unknown; href: string } = { state: null, href: '' };
  const look = (): void => void (here = { state: history.state, href: location.href });
  look();

  /** How deep the open sheets go on the entry `state` is of: a step deeper than that is dead. */
  const live = (state: unknown): number => Math.max(0, ...stack.filter((s) => s.base === baseOf(state)).map((s) => s.depth));
  const go = (n: number, how: Going = {}): void => {
    going = how;
    clearTimeout(giveUp);
    giveUp = setTimeout(() => {
      // Out of the steps there may have been no entry. Within them there is one: a browser may still be slow.
      if (how.to === undefined) going = null;
      else how.late = true;
      if (held) flush(scrolled());
    }, POP_MS);
    history.go(n);
  };
  /** Off the dead steps over depth `to`. */
  const stepOff = (to: number, how: Going = {}): void => go(to - depthOf(history.state), { ...how, to, base: baseOf(history.state) });
  const scrolled = (): Scroll => ({ x: win.scrollX, y: win.scrollY });
  /** Off the dead steps, if the page is still on one: gone somewhere over it, or leaving, a step back would undo that. */
  const flush = (scroll?: Scroll): void => {
    flushing = false;
    held = false;
    if (depthOf(history.state) <= live(history.state) || leaving) return;
    // One already on its way ends in `onPop`, which sees what is left.
    if (going && !going.late) held = true;
    else stepOff(live(history.state), { scroll });
  };
  /** Once what closed the sheet has done all it does. */
  const settle = (): void => {
    if (!flushing) setTimeout(() => flush(scrolled()), LEAVE_MS);
    flushing = true;
  };
  /** The browser puts the page back where it was scrolled when the sheet opened: not where the sheet's action may have moved it. */
  const keepScroll = ({ x, y }: Scroll): void => {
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

  /** Note on the entry the page is on how deep the place over the steps lies, for the Forward that starts or lands here. */
  const notePlace = (depth: number): void => {
    if (depth === 0 || placeOf(here.state) === depth) return;
    replace({ ...(here.state as object), [PLACE_KEY]: depth }, '');
    look();
  };

  const onPop = (e: StepEvent): void => {
    const left = here;
    clearTimeout(giveUp);
    look();
    crossed = null;
    const [from, to] = [depthOf(left.state), depthOf(here.state)];
    /** The sheets this closes, if a person did it. */
    const closing = stack.filter((s) => s.base === baseOf(here.state) && s.depth > to);
    // Ours only goes down to where it was sent. One that leaves the steps, or went further, has a person's press in it, and counts as that; so does what lands elsewhere once ours is late.
    const own = going?.to !== undefined && going.base === baseOf(here.state) && to >= going.to && !(going.late && to !== going.to) ? going : null;
    going = null;
    if (baseOf(here.state) !== undefined && baseOf(here.state) === baseOf(left.state)) {
      // Only a step was crossed: the page shows what it showed.
      e.stopImmediatePropagation();
      crossed = { from: left.href, to: here.href };
      const changed = left.href !== here.href;
      if (changed) {
        replace(here.state, '', left.href);
        look();
      }
      if (from > to) notePlace(placeOf(left.state));
      if (own && to > own.to!) {
        // A press came first (or the page's own `history.back()`). Ours is still to come, and takes what is left as well as that press.
        going = own;
        if (own.scroll) keepScroll(own.scroll);
        giveUp = setTimeout(() => {
          going = null;
          flush(scrolled());
        }, POP_MS);
        return;
      }
      if (own && closing.length > 0) {
        // A sheet opened while ours was on its way, and ours went under its step all the same: back up onto it.
        const top = Math.max(...closing.map((s) => s.depth));
        return go(top - to, { to: top, base: own.base, scroll: scrolled() });
      }
      if (own?.scroll) keepScroll(own.scroll);
      const down = live(here.state);
      if (own?.owed) go(-1);
      else if (to < from && !own) {
        // Back. With no sheet to close, the press is still owed: from the base, which is surely there.
        if (closing.length === 0) return to > down ? stepOff(down, { owed: true }) : go(-1);
        for (const s of closing) stack.splice(stack.indexOf(s), 1);
        for (const s of closing.reverse()) s.close();
        settle();
      } else if (to > down) {
        // Forward onto a dead step: on to the place over it, or back if there is none.
        const place = own ? 0 : placeOf(here.state) || placeOf(left.state);
        // One step at a time while the address has to be carried: a step passed over would keep its old one.
        if (place > to) {
          notePlace(place);
          go(changed ? 1 : place - to);
        } else stepOff(down, { scroll: scrolled() });
      }
      return;
    }
    if (to === 0) {
      // A place opened over the sheets (a link followed): they close on it, and their steps stay behind.
      for (const s of stack.splice(0).reverse()) s.close();
    } else {
      // Back from a place onto a step. A dead one the page has drawn (it hears this event): on to the base it doubles.
      notePlace(to + 1);
      if (live(here.state) < to) stepOff(live(here.state));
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
  // The page was loaded on a step (a reload with a sheet open): no sheet is open now, and the browser has the scroll still to restore.
  flush();

  return {
    open(close) {
      // What lay over this entry is gone with the step pushed now.
      if (baseOf(history.state) === undefined || placeOf(history.state) > 0) replace({ ...(history.state as object | null), [BASE_KEY]: baseOf(history.state) ?? newId(), [PLACE_KEY]: undefined }, '');
      const state = history.state as object;
      const step = { close, base: baseOf(state), depth: depthOf(state) + 1 };
      stack.push(step);
      push({ ...state, [STEP_KEY]: step.depth }, '');
      look();
      return () => {
        const i = stack.indexOf(step);
        if (i < 0) return;
        stack.splice(i, 1);
        settle();
      };
    },
  };
}
