/**
 * Try a sheet the way a person does, in a browser test: `expect(await checkSheet(page, {...})).toEqual([])`.
 * It takes any Playwright `Page` (typed by the few methods used, so this package does not depend on
 * Playwright). In Chromium the finger is a real one (the browser's own touch input, scrolling included);
 * elsewhere it is made of touch events, and a move that would have scrolled the page is one nobody refused.
 *
 * The page needs a touch screen: `hasTouch: true, isMobile: true` and a phone's viewport.
 */
interface Point {
  x: number;
  y: number;
}
interface CDP {
  send(method: string, params: unknown): Promise<unknown>;
  detach(): Promise<void>;
}
export interface PageLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  evaluate(fn: any, arg?: any): Promise<any>;
  waitForTimeout(ms: number): Promise<void>;
  context(): unknown;
  keyboard: { press(key: string): Promise<void> };
  touchscreen: { tap(x: number, y: number): Promise<void> };
}

export interface SheetCheck {
  /** The panel's selector. */
  sheet: string;
  /** Open it as a person would. */
  open(): Promise<void>;
  /** Check Back. Default true. */
  back?: boolean;
  /** Milliseconds to let a slide or a close finish. */
  settleMs?: number;
}

/** Drag one finger. Resolves, with the finger still down, to what `during` read, then lifts it. */
export async function swipe<T = void>(page: PageLike, from: Point, to: Point, { steps = 10, stepMs = 16, during }: { steps?: number; stepMs?: number; during?: () => Promise<T> } = {}): Promise<T | undefined> {
  const at = (i: number): Point => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
  let cdp: CDP | null = null;
  try {
    cdp = await (page.context() as { newCDPSession(p: unknown): Promise<CDP> }).newCDPSession(page);
  } catch {
    // Not Chromium.
  }
  const send = async (type: 'touchstart' | 'touchmove' | 'touchend', p: Point | null): Promise<void> => {
    if (cdp) {
      const name = { touchstart: 'touchStart', touchmove: 'touchMove', touchend: 'touchEnd' }[type];
      await cdp.send('Input.dispatchTouchEvent', { type: name, touchPoints: p ? [p] : [] });
      return;
    }
    await page.evaluate(
      ({ type, p }: { type: string; p: Point | null }) => {
        const w = window as unknown as { __sheetTouch?: { on: Element; at: Point; free: boolean } };
        if (type === 'touchstart') w.__sheetTouch = { on: document.elementFromPoint(p!.x, p!.y) ?? document.body, at: p!, free: false };
        const t = w.__sheetTouch!;
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'touches', { value: p ? [{ clientX: p.x, clientY: p.y }] : [] });
        t.on.dispatchEvent(e);
        // What the browser would do with a move nobody refused.
        if (type === 'touchmove') {
          if (!e.defaultPrevented) {
            let el: Element | null = t.on;
            const dy = t.at.y - p!.y;
            for (; el && el !== document.documentElement; el = el.parentElement) {
              const room = dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
              if (room && /auto|scroll/.test(getComputedStyle(el).overflowY)) break;
            }
            (el && el !== document.documentElement ? el : document.scrollingElement!).scrollBy(0, dy);
          }
          t.at = p!;
        }
      },
      { type, p },
    );
  };
  await send('touchstart', from);
  for (let i = 1; i <= steps; i++) {
    await send('touchmove', at(i));
    await page.waitForTimeout(stepMs);
  }
  const read = await during?.();
  await send('touchend', null);
  await cdp?.detach();
  return read;
}

interface Seen {
  open: boolean;
  top: number;
  height: number;
  scrollY: number;
  grabber: Point | null;
}
/** What the page shows of a sheet. */
const look = (page: PageLike, sheet: string): Promise<Seen> =>
  page.evaluate((sel: string) => {
    const el = document.querySelector(sel);
    const r = el?.getBoundingClientRect();
    const g = el?.querySelector('[data-sheet-grabber]')?.getBoundingClientRect();
    const shown = !!r && r.width > 0 && r.top < innerHeight - 1;
    return { open: shown, top: Math.round(r?.top ?? 0), height: Math.round(r?.height ?? 0), scrollY: Math.round(scrollY), grabber: g && g.height > 0 ? { x: g.x + g.width / 2, y: g.y + g.height / 2 } : null };
  }, sheet);

/** Every way in which a sheet does not do what a sheet does; empty when it does. */
export async function checkSheet(page: PageLike, { sheet, open, back = true, settleMs = 450 }: SheetCheck): Promise<string[]> {
  const faults: string[] = [];
  const see = (): Promise<Seen> => look(page, sheet);
  const settle = (): Promise<void> => page.waitForTimeout(settleMs);
  // A page with room to scroll both ways, so that one which moves is seen to.
  await page.evaluate(() => {
    document.body.style.minHeight = '300vh';
    window.scrollTo(0, 120);
  });
  let base = 0;
  const reopen = async (): Promise<Seen | null> => {
    if (!(await see()).open) {
      base = (await see()).scrollY;
      await open();
      await settle();
    }
    const s = await see();
    if (!s.open) faults.push('it did not open');
    return s.open ? s : null;
  };
  const still = async (what: string): Promise<void> => {
    const { scrollY } = await see();
    if (Math.abs(scrollY - base) > 1) faults.push(`${what}: the page behind moved from ${base} to ${scrollY}`);
  };
  const closed = async (what: string): Promise<void> => {
    await settle();
    if ((await see()).open) faults.push(`${what} did not close it`);
    await still(what);
  };

  let s = await reopen();
  if (!s) return faults;
  const x = s.grabber?.x ?? 0;
  const grab = s.grabber ?? { x: 195, y: s.top + 12 };
  if (!s.grabber) faults.push('it has no grabber that works (attachSheet draws one)');

  // A short slow pull follows the finger, then springs back.
  const pulled = await swipe(page, grab, { x: grab.x, y: grab.y + 40 }, { stepMs: 40, during: see });
  if (pulled && pulled.top - s.top < 25) faults.push('it does not follow the finger');
  await settle();
  const after = await see();
  if (!after.open) faults.push('a short slow pull closed it');
  else if (Math.abs(after.top - s.top) > 2) faults.push('it did not spring back');
  await still('a short pull');

  const far = Math.min(260, s.height);
  if ((s = await reopen())) {
    await swipe(page, grab, { x: grab.x, y: grab.y + far });
    await closed('a swipe down from the grabber');
  }
  if ((s = await reopen())) {
    const y = s.top + s.height * 0.4;
    await swipe(page, { x: x || 195, y }, { x: x || 195, y: y + Math.min(far, 200) });
    await closed('a swipe down from its content');
  }
  if ((s = await reopen()) && s.top > 30) {
    await swipe(page, { x: 100, y: s.top / 4 }, { x: 100, y: s.top - 4 });
    await swipe(page, { x: 100, y: s.top - 8 }, { x: 100, y: s.top / 4 });
    await settle();
    await still('a drag on the backdrop');
    if ((await see()).open) await page.touchscreen.tap(100, s.top / 2);
    await closed('a tap on the backdrop');
  }
  if ((s = await reopen())) {
    await page.keyboard.press('Escape');
    await closed('Escape');
  }
  // Chromium sends Back to a sheet as a close request only on Android, so here it is tried where it is a history entry.
  const watches = await page.evaluate(() => 'CloseWatcher' in window);
  if (back && !watches && (s = await reopen())) {
    const href = await page.evaluate(() => location.href);
    await page.evaluate(() => history.back());
    await closed('Back');
    if ((await page.evaluate(() => location.href)) !== href) faults.push('Back left the page');
  }
  return faults;
}
