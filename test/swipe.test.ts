// @vitest-environment jsdom
/** The gesture on a scripted finger; a real one is in `e2e/`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachSwipe, swipeCloses } from '../src/index.js';

describe('whether a drag closes', () => {
  it.each([
    ['far, however slow', { dy: 130, speed: 0, height: 800 }, true],
    ['a quarter of a short sheet', { dy: 60, speed: 0, height: 200 }, true],
    ['a short slow pull on a low sheet', { dy: 40, speed: 0.1, height: 149 }, false],
    ['a longer one on it', { dy: 60, speed: 0.1, height: 149 }, true],
    ['a flick on it', { dy: 40, speed: 0.8, height: 149 }, true],
    ['a flick', { dy: 40, speed: 0.8, height: 800 }, true],
    ['a short slow pull', { dy: 40, speed: 0.1, height: 800 }, false],
    ['a twitch, however fast', { dy: 10, speed: 3, height: 800 }, false],
  ])('%s', (_what, drag, closes) => {
    expect(swipeCloses(drag)).toBe(closes);
  });
});

describe('the gesture on a sheet', () => {
  let sheet: HTMLElement;
  let list: HTMLElement;
  let row: HTMLElement;
  let enabled: boolean;
  let detach: () => void;
  const onClose = vi.fn();
  let t = 0;

  const touch = (type: string, at: { x: number; y: number } | null, on: Element, { fingers = 1, cancelable = true } = {}) => {
    const e = new Event(type, { bubbles: true, cancelable });
    const points = at ? Array.from({ length: fingers }, () => ({ clientX: at.x, clientY: at.y })) : [];
    Object.defineProperty(e, 'touches', { value: points });
    Object.defineProperty(e, 'timeStamp', { value: t });
    on.dispatchEvent(e);
    return e;
  };
  /** Drag from (100, 100) by (dx, dy) in ten moves over `ms`; returns the first move. */
  const drag = (on: Element, { dx = 0, dy = 0, ms = 1_000, ...opts }: { dx?: number; dy?: number; ms?: number; fingers?: number; cancelable?: boolean }) => {
    touch('touchstart', { x: 100, y: 100 }, on, opts);
    let first: Event | null = null;
    for (let i = 1; i <= 10; i++) {
      t += ms / 10;
      const e = touch('touchmove', { x: 100 + (dx * i) / 10, y: 100 + (dy * i) / 10 }, on, opts);
      first ??= e;
    }
    return first!;
  };
  const lift = (on: Element) => {
    touch('touchend', null, on);
    vi.advanceTimersByTime(500);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    onClose.mockClear();
    enabled = true;
    document.body.innerHTML = '<div id="s"><h2>Settings</h2><div id="l"><button>row</button></div><input type="range"></div>';
    sheet = document.getElementById('s')!;
    list = document.getElementById('l')!;
    row = list.querySelector('button')!;
    Object.defineProperty(sheet, 'offsetHeight', { value: 800 });
    detach = attachSwipe(sheet, { onClose, enabled: () => enabled, reducedMotion: () => false });
  });
  afterEach(() => {
    detach();
    vi.useRealTimers();
  });

  it('keeps the finger when a redraw takes what it is on out of the sheet', () => {
    const under = sheet.querySelector('h2')!;
    drag(under, { dy: 80 });
    under.remove();
    expect(touch('touchmove', { x: 100, y: 300 }, under).defaultPrevented).toBe(true);
    expect(sheet.style.transform).toBe('translateY(200px)');
    lift(under);
    expect(onClose).toHaveBeenCalledOnce();
    // Let go of: a later touch on it is nothing to the sheet.
    touch('touchmove', { x: 100, y: 300 }, under);
    expect(sheet.style.transform).toBe('');
  });

  it('follows the finger, then slides away and closes once', () => {
    const first = drag(sheet.querySelector('h2')!, { dy: 200 });
    expect(first.defaultPrevented).toBe(true); // the browser neither scrolls nor clicks
    expect(sheet.style.transform).toBe('translateY(200px)');
    expect(onClose).not.toHaveBeenCalled();
    lift(sheet);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes from a row of a list at its top; over a scrolled list the browser scrolls', () => {
    drag(row, { dy: 200 });
    lift(row);
    expect(onClose).toHaveBeenCalledOnce();
    onClose.mockClear();
    list.scrollTop = 50;
    expect(drag(row, { dy: 200 }).defaultPrevented).toBe(false);
    lift(row);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a short pull springs back; a flick closes; a drag that comes to rest is no flick', () => {
    drag(sheet, { dy: 40 });
    lift(sheet);
    expect(sheet.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    drag(sheet, { dy: 60, ms: 60 });
    t += 400;
    lift(sheet);
    expect(onClose).not.toHaveBeenCalled();
    drag(sheet, { dy: 60, ms: 60 });
    lift(sheet);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ['sideways', { dx: 200, dy: 40 }],
    ['upwards', { dy: -200 }],
    ['two fingers', { dy: 200, fingers: 2 }],
    ['a scroll the browser already owns', { dy: 200, cancelable: false }],
  ])('%s is not a swipe', (_what, how) => {
    drag(sheet, how);
    lift(sheet);
    expect(sheet.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a slider keeps its own drag; a side panel (not a sheet) never closes this way', () => {
    drag(sheet.querySelector('input')!, { dy: 200 });
    lift(sheet);
    enabled = false;
    drag(sheet, { dy: 200 });
    lift(sheet);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a control that turns the browser's gestures off keeps its drag (a map being panned)", () => {
    const real = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => (el === row ? ({ touchAction: 'none' } as CSSStyleDeclaration) : real(el)));
    expect(drag(row, { dy: 200 }).defaultPrevented).toBe(false);
    lift(row);
    expect(onClose).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("a tap's jitter stays a tap: nothing is refused, nothing moves", () => {
    touch('touchstart', { x: 100, y: 100 }, row);
    expect(touch('touchmove', { x: 101, y: 104 }, row).defaultPrevented).toBe(false);
    expect(sheet.style.transform).toBe('');
    lift(row);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a touch the system takes away springs back', () => {
    drag(sheet, { dy: 300 });
    touch('touchcancel', null, sheet);
    expect(sheet.style.transform).toBe('');
    lift(sheet);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closed another way while it slides, it is left where the host drew it', () => {
    drag(sheet, { dy: 200 });
    touch('touchend', null, sheet);
    vi.advanceTimersByTime(50);
    detach();
    expect([sheet.style.transform, sheet.style.transition]).toEqual(['', '']);
    vi.advanceTimersByTime(500);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the host's own transform and transition: added to while dragged, back after", () => {
    sheet.style.transform = 'translateX(-50px)';
    sheet.style.transition = 'opacity 1s';
    drag(sheet, { dy: 40 });
    expect(sheet.style.transform).toBe('translateY(40px) translateX(-50px)');
    lift(sheet);
    expect([sheet.style.transform, sheet.style.transition]).toEqual(['translateX(-50px)', 'opacity 1s']);
  });

  it('a slider whose thumbs take no pointer keeps a drag on its track; what is beside it still swipes', () => {
    list.innerHTML = '<div id="area"><i id="track"></i><b role="slider" style="pointer-events: none"></b></div><p>text</p>';
    for (const on of ['#area', '#track']) {
      drag(list.querySelector(on)!, { dx: 70, dy: 120 });
      lift(sheet);
    }
    expect(onClose).not.toHaveBeenCalled();
    drag(list.querySelector('p')!, { dx: 70, dy: 120 });
    lift(sheet);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ['a disabled slider', '<p>text</p><b role="slider" aria-disabled="true" style="pointer-events: none"></b>', 40],
    ['a read-only one', '<p>text</p><b role="slider" aria-readonly="true" style="pointer-events: none"></b>', 40],
    ['one whose thumb takes the finger itself', '<p>text</p><b role="slider"></b>', 40],
    ['one among much else', '<p>text</p><b role="slider" style="pointer-events: none"></b>', 300],
  ])('%s does not keep the drag of what is beside it', (_what, html, height) => {
    list.innerHTML = html;
    list.getBoundingClientRect = () => new DOMRect(0, 0, 350, height);
    drag(list.querySelector('p')!, { dy: 200 });
    lift(sheet);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('nor does one drawn straight in the sheet', () => {
    sheet.insertAdjacentHTML('beforeend', '<b role="slider" style="pointer-events: none"></b>');
    drag(sheet.querySelector('h2')!, { dy: 200 });
    lift(sheet);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('a mouse on the grabber', () => {
  let grabber: HTMLElement;
  let detach: () => void;
  const [onClose, onClick] = [vi.fn(), vi.fn()];
  const send = (type: string, x: number, y: number, button = type === 'pointermove' ? -1 : 0, buttons = type === 'pointerup' ? 0 : 1) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button, buttons });
    Object.defineProperty(e, 'pointerType', { value: 'mouse' });
    grabber.dispatchEvent(e);
  };
  /** Press at (100, 100), go through the points, let go: the click a browser sends to what holds the pointer comes at once. */
  const press = (...points: [number, number][]) => {
    onClick.mockClear();
    send('pointerdown', 100, 100);
    for (const [x, y] of points) send('pointermove', x, y);
    const [x, y] = points[points.length - 1] ?? [100, 100];
    send('pointerup', x, y);
    grabber.click();
    return onClick.mock.calls.length;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    onClose.mockClear();
    document.body.innerHTML = '<div id="s"><button>grab</button></div>';
    grabber = document.querySelector('button')!;
    const sheet = document.getElementById('s')!;
    Object.defineProperty(sheet, 'offsetHeight', { value: 800 });
    detach = attachSwipe(sheet, { onClose, grabber, reducedMotion: () => false });
    grabber.addEventListener('click', onClick);
  });
  afterEach(() => {
    detach();
    vi.useRealTimers();
  });

  it.each([
    ['up', [[100, 80], [100, -50]]],
    ['sideways', [[120, 100], [250, 100]]],
    ['up and back again', [[100, 60], [100, 100]]],
    ['down a little', [[100, 120]]],
  ] as [string, [number, number][]][])('a drag %s is no press of it', (_how, points) => {
    expect(press(...points)).toBe(0);
    vi.advanceTimersByTime(500);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a press that wanders is one; so is a key on it after a drag that no click followed', () => {
    expect(press([102, 103])).toBe(1);
    send('pointerdown', 100, 100);
    send('pointermove', 100, 50);
    send('pointerup', 100, 50);
    vi.advanceTimersByTime(500);
    onClick.mockClear();
    grabber.click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('a drag that is taken away moves nothing more, and a key on the grabber after it is a press', () => {
    send('pointerdown', 100, 100);
    send('pointermove', 100, 140);
    send('pointercancel', 100, 50);
    send('pointermove', 100, 400);
    vi.advanceTimersByTime(500);
    expect([onClose.mock.calls.length, document.getElementById('s')!.style.transform]).toEqual([0, '']);
    onClick.mockClear();
    grabber.click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('a second drag right after one, and a pointer that only passes over after a press', () => {
    send('pointerdown', 100, 100);
    send('pointerup', 100, 100);
    send('pointerdown', 100, 100);
    send('pointermove', 100, 50);
    vi.advanceTimersByTime(10);
    send('pointerup', 100, 50);
    onClick.mockClear();
    grabber.click();
    expect(onClick).not.toHaveBeenCalled();
    expect(press()).toBe(1);
    send('pointermove', 100, 50);
    grabber.click();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('a drag let go where the page does not hear of it is over: the sheet springs back, and a key on the grabber is a press', () => {
    send('pointerdown', 100, 100);
    send('pointermove', 100, 140);
    send('pointermove', 100, 200, -1, 0);
    vi.advanceTimersByTime(150);
    send('pointermove', 100, 400, -1, 0);
    vi.advanceTimersByTime(500);
    expect([onClose.mock.calls.length, document.getElementById('s')!.style.transform]).toEqual([0, '']);
    onClick.mockClear();
    grabber.click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('a drag whose last moves come without the button, as in Safari, ends as it was meant', () => {
    const drag = (by: number) => {
      onClick.mockClear();
      send('pointerdown', 100, 100);
      send('pointermove', 100, 100 + by / 2);
      send('pointermove', 100, 100 + by, -1, 0);
      send('pointerup', 100, 100 + by);
      grabber.click();
      vi.advanceTimersByTime(500);
      return [onClick.mock.calls.length, onClose.mock.calls.length];
    };
    expect([drag(-150), drag(200)]).toEqual([[0, 0], [0, 1]]);
  });

  it('a move without the button in the midst of a drag does not end it', () => {
    send('pointerdown', 100, 100);
    send('pointermove', 100, 140, -1, 0);
    vi.advanceTimersByTime(50);
    send('pointermove', 100, 150);
    vi.advanceTimersByTime(150);
    expect(document.getElementById('s')!.style.transform).toBe('translateY(50px)');
  });

  it('a drag up that ends with another button held is no press', () => {
    send('pointerdown', 100, 100);
    send('pointermove', 100, 0);
    send('pointermove', 100, 0, 2, 3);
    send('pointermove', 100, 0, 0, 2);
    onClick.mockClear();
    grabber.click();
    vi.advanceTimersByTime(500);
    expect([onClick.mock.calls.length, onClose.mock.calls.length]).toEqual([0, 0]);
  });

  it('a drag down that ends with another button held closes', () => {
    send('pointerdown', 100, 100);
    send('pointermove', 100, 300);
    send('pointermove', 100, 300, 2, 3);
    send('pointermove', 100, 300, 0, 2);
    vi.advanceTimersByTime(500);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('the other button drags nothing', () => {
    send('pointerdown', 100, 100, 2, 2);
    send('pointermove', 100, 400, -1, 2);
    expect(document.getElementById('s')!.style.transform).toBe('');
  });
});
