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
  /** Check Escape. Default true; false for a panel whose Escape means something of its own. */
  escape?: boolean;
  /** The page behind takes no input while it is open. Default true; false for a panel the page is used beside. */
  inert?: boolean;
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
        const w = window as unknown as { __sheetTouch?: { on: Element; from: Point; at: Point; pans: boolean } };
        if (type === 'touchstart') w.__sheetTouch = { on: document.elementFromPoint(p!.x, p!.y) ?? document.body, from: p!, at: p!, pans: false };
        const t = w.__sheetTouch!;
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'touches', { value: p ? [{ clientX: p.x, clientY: p.y }] : [] });
        t.on.dispatchEvent(e);
        // What the browser would do with a move nobody refused. It too waits for the finger to have gone some way (10 px in iOS) before it pans.
        if (type === 'touchmove') {
          t.pans ||= !e.defaultPrevented && Math.hypot(p!.x - t.from.x, p!.y - t.from.y) >= 8;
          if (!e.defaultPrevented && t.pans) {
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
    const g = [...(el?.querySelectorAll('[data-sheet-grabber]') ?? [])].map((h) => h.getBoundingClientRect()).find((b) => b.height > 0);
    const shown = !!r && r.width > 0 && r.top < innerHeight - 1;
    return { open: shown, top: Math.round(r?.top ?? 0), height: Math.round(r?.height ?? 0), scrollY: Math.round(scrollY), grabber: g ? { x: g.x + g.width / 2, y: g.y + g.height / 2 } : null };
  }, sheet);

/** Every way in which a sheet does not do what a sheet does; empty when it does. */
export async function checkSheet(page: PageLike, { sheet, open, back = true, escape = true, inert = true, settleMs = 450 }: SheetCheck): Promise<string[]> {
  const faults: string[] = [];
  const see = (): Promise<Seen> => look(page, sheet);
  const settle = (): Promise<void> => page.waitForTimeout(settleMs);
  // A page with room to scroll both ways, so that one which moves is seen to.
  await page.evaluate(() => {
    document.body.style.minHeight = '300vh';
    window.scrollTo(0, 120);
  });
  /** How far a finger moves the page, with no sheet over it. */
  const scrolls = async (): Promise<number> => {
    const from = (await see()).scrollY;
    await swipe(page, { x: 195, y: 400 }, { x: 195, y: 250 });
    await settle();
    return (await see()).scrollY - from;
  };
  // Some pages are one screen and never scroll: theirs to say, not the sheet's.
  const scrolled = await scrolls();
  /** What a lock writes, for a page the finger cannot scroll where it is tried. */
  const held = (): Promise<string> => page.evaluate(() => [document.documentElement, document.body].map((e) => `${e.style.overflow}|${e.style.touchAction}`).join());
  const free = await held();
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
    // A long sheet scrolls, and takes the page nowhere at its end.
    const scroll = (): Promise<number> => page.evaluate((sel: string) => Math.max(0, ...[document.querySelector(sel)!, ...document.querySelectorAll(`${sel} *`)].map((el) => el.scrollTop)), sheet);
    const long = await page.evaluate((sel: string) => {
      const el = document.querySelector(sel)!;
      return el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY);
    }, sheet);
    const y = s.top + s.height * 0.8;
    await swipe(page, { x: x || 195, y }, { x: x || 195, y: y - Math.min(200, s.height * 0.6) });
    await settle();
    if (long && (await scroll()) === 0) faults.push('it is longer than it shows, and does not scroll');
    await still('a swipe up on it');
  }
  if (inert && (s = await reopen())) {
    const strays = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const stray = await page.evaluate((sel: string) => {
        const [on, el] = [document.activeElement, document.querySelector(sel)];
        return on && el && on !== document.body && on !== document.documentElement && !el.contains(on) ? on.outerHTML.slice(0, 80) : null;
      }, sheet);
      if (stray) strays.add(stray);
    }
    for (const stray of strays) faults.push(`the page behind takes the keyboard: ${stray}`);
  }
  if (escape && (s = await reopen())) {
    await page.keyboard.press('Escape');
    await closed('Escape');
  }
  if (back && (s = await reopen())) {
    const chromium = await page.evaluate(() => /Chrom(e|ium)\//.test(navigator.userAgent));
    if (chromium) {
      // Android's Back is a close request. A computer has no such key, but Escape sends the same request once no key handler hears it.
      await page.evaluate(() => window.addEventListener('keydown', (e) => e.stopImmediatePropagation(), { capture: true, once: true }));
      await page.keyboard.press('Escape');
      await closed('Back');
    } else {
      const href = await page.evaluate(() => location.href);
      try {
        await page.evaluate(() => history.back());
        await closed('Back');
        if ((await page.evaluate(() => location.href)) !== href) faults.push('Back left the page');
      } catch {
        // The document is gone, and the sheet with it: nothing more to try.
        return [...faults, 'Back left the page'];
      }
    }
  }
  // Closed, the page is the person's again.
  if (!(await see()).open) {
    if (scrolled > 0 && (await scrolls()) <= 0) faults.push('closed, it still holds the page: it does not scroll');
    else if ((await held()) !== free) faults.push('closed, it still holds the page: its overflow or touch-action is not what it was');
  }
  return faults;
}
