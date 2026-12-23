/**
 * Back closes the open sheet, in a browser that does not say so itself.
 *
 * Android's Back reaches a `<dialog>` or a `CloseWatcher` as a close request. Safari has neither, so on
 * a touch screen there an open sheet holds one history entry (a step) and Back pops it. A step is not a
 * place: it shows what the entry under it shows. So nothing else on the page may notice it:
 *
 * - a `popstate` that only crosses a step is heard here first and goes no further, so a router never
 *   re-renders for it;
 * - an address the page replaced while the sheet was open is carried down to the entry under it;
 * - a place the page pushed over an open step is left alone; when the person comes back over the
 *   forgotten step, it is skipped.
 *
 * (Chromium calls a window's own listeners in the order they were added, capture or not, so there a
 * router made earlier would hear a step; it has had `CloseWatcher` since version 120, so none is made.)
 */

/** The marker on an entry this module pushed, and on the entry it was pushed over. */
export const STEP_KEY = 'sheetgrabStep';
export const BASE_KEY = 'sheetgrabBase';

/** The slice of the window the steps use (a test passes its own). */
export interface StepsWindow {
  location: { href: string };
  history: { state: unknown; pushState(state: unknown, unused: string): void; replaceState(state: unknown, unused: string, url?: string): void; go(n: number): void };
  addEventListener(type: 'popstate', fn: (e: { stopImmediatePropagation(): void }) => void, options: { capture: true }): void;
}

export interface Steps {
  /** A sheet opened: `close` runs when Back pops its step. Returns the release, for a sheet closed any other way. */
  open(close: () => void): () => void;
}

const has = (state: unknown, key: string): boolean => typeof state === 'object' && state !== null && key in state;
const isStep = (state: unknown): boolean => has(state, STEP_KEY);
const ours = (state: unknown): boolean => isStep(state) || has(state, BASE_KEY);

export function createSteps(win: StepsWindow): Steps {
  const stack: { close: () => void }[] = [];
  const { history, location } = win;
  let listening = false;
  /** Entries let go by our own closes, waiting for one `go` (several closes in one tick go back once). */
  let pending = 0;
  /** `popstate`s our own `go` will cause. */
  let ownPops = 0;
  /** The entry the page is on, so a `popstate` knows the one it left. */
  let here: { state: unknown; href: string } = { state: null, href: '' };
  const look = (): void => void (here = { state: history.state, href: location.href });

  const flush = (): void => {
    const n = pending;
    pending = 0;
    if (n === 0) return;
    look();
    // The page went somewhere over the step: it is not ours to undo.
    if (!isStep(here.state)) return;
    ownPops += 1;
    history.go(-n);
  };
  const onPop = (e: { stopImmediatePropagation(): void }): void => {
    const left = here;
    look();
    const own = ownPops > 0;
    if (own) ownPops -= 1;
    const crossed = isStep(left.state) && ours(here.state);
    if (crossed || own) {
      e.stopImmediatePropagation();
      if (left.href !== here.href && isStep(left.state)) {
        history.replaceState(here.state, '', left.href);
        look();
      }
      if (!own) stack.pop()?.close();
      return;
    }
    if (stack.length > 0 && !isStep(here.state)) {
      // A place opened over the sheets (a link followed): they close on it, and their steps stay behind.
      for (const s of stack.splice(0).reverse()) s.close();
      return;
    }
    // Back from a place onto a forgotten step: the page has drawn it (it heard this event); skip to the entry it doubles.
    if (stack.length === 0 && isStep(here.state) && !ours(left.state)) {
      ownPops += 1;
      history.go(-1);
    }
  };

  return {
    open(close) {
      if (!listening) {
        listening = true;
        win.addEventListener('popstate', onPop, { capture: true });
      }
      const step = { close };
      stack.push(step);
      const state = history.state as object | null;
      if (!ours(state)) history.replaceState({ ...state, [BASE_KEY]: true }, '');
      history.pushState({ ...(history.state as object), [STEP_KEY]: stack.length }, '');
      look();
      // What the page writes into the entry meanwhile (an address, a state) is read when the entry is left.
      const release = (): void => {
        const i = stack.indexOf(step);
        if (i < 0) return;
        pending += stack.length - i;
        stack.splice(i);
        queueMicrotask(flush);
      };
      return release;
    },
  };
}
