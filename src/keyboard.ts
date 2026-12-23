/**
 * With the on-screen keyboard up, a sheet at the bottom of the screen would lie under it: iOS leaves
 * `position: fixed` and `<dialog>` where they were and draws the keyboard over them. While it is up the
 * sheet stands on the keyboard and is never taller than what is left of the screen.
 */

/** Less than this is a browser bar coming and going, not a keyboard (CSS px). */
const KEYBOARD_MIN_PX = 100;

/** Keep `panel` above the keyboard. Returns the release. */
export function standOnKeyboard(panel: HTMLElement, enabled: () => boolean): () => void {
  const view = globalThis.visualViewport;
  if (!view) return () => undefined;
  const { marginBottom, maxHeight } = panel.style;
  let up = false;
  const put = (margin: string, height: string): void => {
    panel.style.marginBottom = margin;
    panel.style.maxHeight = height;
  };
  const fit = (): void => {
    const covered = document.documentElement.clientHeight - view.height - view.offsetTop;
    const now = enabled() && Math.abs(view.scale - 1) < 0.01 && covered >= KEYBOARD_MIN_PX;
    if (now) put(`${Math.round(covered)}px`, `${Math.round(view.height)}px`);
    else if (up) put(marginBottom, maxHeight);
    up = now;
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
  fit();
  return () => {
    view.removeEventListener('resize', fit);
    view.removeEventListener('scroll', fit);
    if (up) put(marginBottom, maxHeight);
  };
}
