/**
 * With the on-screen keyboard up, a sheet at the bottom of the screen would lie under it: iOS leaves
 * `position: fixed` and `<dialog>` where they were and draws the keyboard over them. While it is up the
 * sheet stands on the keyboard and is never taller than what is left of the screen.
 */

/** Less than this is a browser bar coming and going, not a keyboard (CSS px). */
const KEYBOARD_MIN_PX = 100;

export interface Keyboard {
  /** Whether the sheet stands on a keyboard now, so its box is not where its host put it. */
  up(): boolean;
  release(): void;
}

/** Keep `panel` above the keyboard. `down` is called when the keyboard has gone. */
export function standOnKeyboard(panel: HTMLElement, enabled: () => boolean, down: () => void = () => undefined): Keyboard {
  const view = globalThis.visualViewport;
  if (!view) return { up: () => false, release: () => undefined };
  const { marginBottom, maxHeight } = panel.style;
  /** The host's own margin and the one it has now, in px, while the keyboard is up. */
  let up: { base: number; margin: number } | null = null;
  const putBack = (): void => {
    up = null;
    panel.style.marginBottom = marginBottom;
    panel.style.maxHeight = maxHeight;
  };
  const fit = (): void => {
    // The keyboard is told by the height it takes, whatever of the page iOS has panned to; how far the sheet is lifted, by the sheet's own edge.
    const shown = enabled() && Math.abs(view.scale - 1) < 0.01 && document.documentElement.clientHeight - view.height >= KEYBOARD_MIN_PX;
    if (!shown) {
      if (!up) return;
      putBack();
      return down();
    }
    // A finger has the sheet: its edge is not where it rests.
    if (panel.style.transform.startsWith('translateY')) return;
    const base = up?.base ?? (parseFloat(getComputedStyle(panel).marginBottom) || 0);
    const rests = panel.getBoundingClientRect().bottom + (up ? up.margin - base : 0);
    up = { base, margin: base + Math.max(0, Math.round(rests - view.offsetTop - view.height)) };
    panel.style.marginBottom = `${up.margin}px`;
    panel.style.maxHeight = `${Math.round(view.height)}px`;
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
  fit();
  return {
    up: () => up !== null,
    release() {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
      if (up) putBack();
    },
  };
}
