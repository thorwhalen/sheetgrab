// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachSheet, GRABBER_ATTR, SHEET_ATTR } from '../src/index.js';

describe('attachSheet', () => {
  let panel: HTMLElement;
  const onClose = vi.fn();
  beforeEach(() => {
    onClose.mockClear();
    document.body.innerHTML = '<main><button>behind</button></main><div id="scrim"></div><section id="p"><h2>Title</h2></section>';
    panel = document.getElementById('p')!;
  });
  afterEach(() => (document.body.innerHTML = ''));
  const attach = (o = {}) => attachSheet(panel, { onClose, enabled: () => true, backdrop: document.getElementById('scrim'), ...o });

  it('draws the grabber, holds the page and gives everything back', () => {
    const before = document.body.outerHTML;
    const s = attach();
    expect(panel.firstElementChild).toBe(s.grabber);
    expect(s.grabber.getAttribute('aria-label')).toBe('Close');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.querySelector('main')!.hasAttribute('inert')).toBe(true);
    expect(document.getElementById('scrim')!.hasAttribute('inert')).toBe(false);
    s.detach();
    s.detach();
    expect(panel.hasAttribute(SHEET_ATTR)).toBe(false);
    expect(document.body.outerHTML.replaceAll(' style=""', '')).toBe(before);
  });

  it('takes the panel\'s round corners at its edge, and none inside its padding: text scrolls under it', () => {
    const flush = attach();
    expect(flush.grabber.style.borderRadius).toBe('inherit');
    flush.detach();
    panel.style.padding = '0 16px';
    const padded = attach();
    expect(padded.grabber.style.borderRadius).toMatch(/^0(px)?$/);
    padded.detach();
  });

  it('holds the page or not as the window changes, when asked with a function', () => {
    let hold = false;
    const s = attach({ lock: () => hold });
    const held = () => document.body.style.overflow;
    const seen = [held()];
    for (hold of [true, false, true]) {
      window.dispatchEvent(new Event('resize'));
      seen.push(held());
    }
    s.detach();
    expect([...seen, held()]).toEqual(['', 'hidden', '', 'hidden', '']);
  });

  it('says why it closes, and nothing once detached', () => {
    const s = attach();
    s.grabber.click();
    document.getElementById('scrim')!.click();
    const press = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    press();
    expect(onClose.mock.calls.flat()).toEqual(['grabber', 'backdrop', 'escape']);
    s.detach();
    press();
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('with two open, Escape closes the top one and the page is let go with the last', () => {
    const under = vi.fn();
    const a = attachSheet(panel, { onClose: under, enabled: () => true, inert: false });
    const other = document.body.appendChild(document.createElement('section'));
    const b = attachSheet(other, { onClose, enabled: () => true, inert: false });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect([under.mock.calls.length, onClose.mock.calls.length]).toEqual([0, 1]);
    a.detach();
    expect(document.body.style.overflow).toBe('hidden');
    b.detach();
    expect(document.body.style.overflow).toBe('');
  });

  it('uses the place a host gives the grabber, with a real button in it, and leaves the place as it was', () => {
    panel.innerHTML = `<h2>Title</h2><div ${GRABBER_ATTR}></div>`;
    const before = panel.innerHTML;
    const s = attach();
    expect(s.grabber.parentElement).toBe(panel.lastElementChild);
    expect([s.grabber.tagName, s.grabber.getAttribute('aria-label')]).toEqual(['BUTTON', 'Close']);
    s.detach();
    expect(panel.innerHTML.replace(' style=""', '')).toBe(before);
    const bare = attach({ grabberLabel: '' });
    expect([bare.grabber.tagName, bare.grabber.getAttribute('aria-hidden')]).toEqual(['DIV', 'true']);
    bare.detach();
  });

  it('a backdrop that holds the panel stays live, and a press on the panel is not one on it', () => {
    document.body.innerHTML = '<main></main><div id="scrim"><i></i><section id="p"><h2>Title</h2></section></div>';
    panel = document.getElementById('p')!;
    const s = attach();
    expect([...document.querySelectorAll('[inert]')].map((e) => e.tagName)).toEqual(['MAIN']);
    panel.querySelector('h2')!.click();
    expect(onClose).not.toHaveBeenCalled();
    document.getElementById('scrim')!.click();
    expect(onClose).toHaveBeenCalledWith('backdrop');
    s.detach();
  });

  it('a backdrop inside a wrapper can be pressed', () => {
    document.body.innerHTML = '<main></main><div id="w"><p></p><div id="scrim"></div></div><section id="p"></section>';
    panel = document.getElementById('p')!;
    const s = attach();
    expect([...document.querySelectorAll('[inert]')].map((e) => e.tagName)).toEqual(['MAIN', 'P']);
    s.detach();
  });

  it('a second sheet beside the first is live, the first is not, and the page stays quiet until both close', () => {
    const other = document.body.appendChild(document.createElement('section'));
    const main = document.querySelector('main')!;
    const a = attach();
    expect(other.inert ?? other.hasAttribute('inert')).toBeTruthy();
    const b = attachSheet(other, { onClose, enabled: () => true });
    expect([main, panel, other].map((e) => e.hasAttribute('inert'))).toEqual([true, true, false]);
    a.detach();
    expect([main, other].map((e) => e.hasAttribute('inert'))).toEqual([true, false]);
    b.detach();
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });

  it('a panel that is not a sheet now shows no grabber', () => {
    let sheet = false;
    const s = attach({ enabled: () => sheet });
    expect(s.grabber.style.display).toBe('none');
    sheet = true;
    window.dispatchEvent(new Event('resize'));
    expect(s.grabber.style.display).toBe('flex');
    s.detach();
  });
});

describe('what is drawn beside an open sheet after it opened', () => {
  const tall = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  const add = (html: string, to: Element = document.body): Element => (to.insertAdjacentHTML('beforeend', html), to.lastElementChild!);
  /** Whether each is inert, once the page has settled. */
  const inert = async (...els: Element[]) => (await new Promise((r) => requestAnimationFrame(() => setTimeout(r))), els.map((el) => el.hasAttribute('inert')));
  let panel: HTMLElement;
  beforeEach(() => {
    tall.mockImplementation(function (this: HTMLElement) { return { height: this.textContent ? 20 : 0, width: 300 } as DOMRect; });
    document.body.innerHTML = '<div id="root"><main>page</main><section id="p">sheet</section></div><div id="toasts" style="position: fixed">undo</div>';
    panel = document.getElementById('p')!;
  });
  afterEach(() => {
    tall.mockReset();
    document.body.innerHTML = '';
  });

  it('is inert like the rest when it takes room in the page, wherever beside the sheet it comes, and free again after', async () => {
    const s = attachSheet(panel, { onClose: () => undefined, enabled: () => true });
    const late = [add('<p>not saved <button>again</button></p>'), add('<p>not saved</p>', document.getElementById('root')!)];
    expect(await inert(...late)).toEqual([true, true]);
    s.detach();
    expect(await inert(...late, add('<p>later</p>'))).toEqual([false, false, false]);
  });

  it('stays live when it floats over the page: a menu or a toast the sheet itself brought up, or the empty place one is drawn in', async () => {
    const s = attachSheet(panel, { onClose: () => undefined, enabled: () => true });
    const place = add('<div></div>');
    expect(await inert(add('<div style="position: fixed">menu</div>'), add('<div style="position: absolute">menu</div>'), place, add('<b>row</b>', panel))).toEqual([false, false, false, false]);
    s.detach();
  });

  it('leaves what the host made live again alone', async () => {
    const s = attachSheet(panel, { onClose: () => undefined, enabled: () => true });
    const toasts = document.getElementById('toasts')!;
    toasts.removeAttribute('inert');
    expect(await inert(add('<p>late</p>'), toasts)).toEqual([true, false]);
    // Also when the page only moves it, as a redraw does.
    const main = document.querySelector('main')!;
    main.removeAttribute('inert');
    document.body.append(main);
    expect(await inert(main)).toEqual([false]);
    s.detach();
  });

  it('stays live, a line too, when the sheet closes before it is looked at', async () => {
    const s = attachSheet(panel, { onClose: () => undefined, enabled: () => true });
    const line = add('<p>saved</p>');
    await null;
    s.detach();
    expect(await inert(line)).toEqual([false]);
  });

  it('a toast drawn over a second sheet stays live once that closes, at once or later, and when the first is attached again', async () => {
    document.body.insertAdjacentHTML('beforeend', '<section id="q">second</section>');
    const options = { onClose: () => undefined, enabled: () => true };
    let s = attachSheet(panel, options);
    const second = () => attachSheet(document.getElementById('q')!, options);
    let q = second();
    const late = [add('<div style="position: fixed">undo</div>'), add('<p>not saved</p>')];
    expect(await inert(...late)).toEqual([false, true]);
    q.detach();
    expect(await inert(...late)).toEqual([false, true]);
    q = second();
    late.push(add('<div style="position: fixed">undo</div>'), add('<p>not saved</p>'));
    q.detach();
    expect(await inert(...late)).toEqual([false, true, false, true]);
    late.push(add('<div style="position: fixed">undo</div>'));
    s.detach();
    s = attachSheet(panel, options);
    expect(await inert(...late)).toEqual([false, true, false, true, false]);
    // Drawn, and taken away again before it is looked at: looked at when it is back.
    const gone = add('<p>x</p>');
    await null;
    gone.remove();
    await inert();
    document.body.append(gone);
    expect(await inert(gone)).toEqual([true]);
    s.detach();
    expect(await inert(...late, gone)).toEqual([false, false, false, false, false, false]);
  });

  it('a toast that came over one sheet is live again once a second one has closed; a line under both never is', async () => {
    document.body.insertAdjacentHTML('beforeend', '<section id="q">second</section>');
    const options = { onClose: () => undefined, enabled: () => true };
    const s = attachSheet(panel, options);
    const late = [add('<div style="position: fixed">undo</div>'), add('<p>not saved</p>')];
    expect(await inert(...late)).toEqual([false, true]);
    const second = attachSheet(document.getElementById('q')!, options);
    expect(await inert(...late)).toEqual([true, true]);
    second.detach();
    expect(await inert(...late)).toEqual([false, true]);
    s.detach();
  });

  it('is left alone by a sheet that makes nothing inert', async () => {
    const s = attachSheet(panel, { onClose: () => undefined, enabled: () => true, inert: false });
    expect(await inert(add('<p>late</p>'))).toEqual([false]);
    s.detach();
  });
});

describe('a swipe with two sheets open', () => {
  const closed: string[] = [];
  const text = (id: string) => document.querySelector(`#${id} > h2`)!;
  const attach = (id: string, o = {}) => {
    const s = attachSheet(document.getElementById(id)!, { enabled: () => true, reducedMotion: () => false, onClose: () => (closed.push(id), s.detach()), ...o });
    return s;
  };
  const inside = () => (document.body.innerHTML = '<section id="a"><h2>A</h2><div id="scrim"></div><section id="b"><h2>B</h2></section></section>');
  const beside = () => (document.body.innerHTML = '<section id="a"><h2>A</h2></section><section id="b"><h2>B</h2></section>');
  const touch = (on: Element, type: string, y?: number) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'touches', { value: y === undefined ? [] : [{ clientX: 100, clientY: y }] });
    on.dispatchEvent(e);
  };
  /** Drag down from `on` and let go: which sheets moved, and which closed. */
  const swipe = (on: Element, { before = () => {} } = {}): { moved: string[]; closed: string[] } => {
    closed.length = 0;
    touch(on, 'touchstart', 100);
    before();
    touch(on, 'touchmove', 200);
    touch(on, 'touchmove', 300);
    const moved = [...document.querySelectorAll<HTMLElement>('section')].filter((el) => el.style.transform).map((el) => el.id);
    touch(on, 'touchend');
    vi.advanceTimersByTime(1_000);
    return { moved, closed: [...closed] };
  };
  const only = (id: string) => ({ moved: [id], closed: [id] });
  const none = { moved: [], closed: [] };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it.each([['a', 'b'], ['b', 'a']])('one inside the other: a swipe closes only the one it lands on, attached in the order %s, %s', (...order) => {
    inside();
    for (const id of order) attach(id);
    expect(swipe(text('b'))).toEqual(only('b'));
    expect(swipe(text('a'))).toEqual(only('a'));
  });

  it('the outer one attached last, the inner still open: each closes on its own swipe, by a grabber of its own', () => {
    inside();
    attach('b');
    const a = attach('a');
    expect(a.grabber.parentElement!.id).toBe('a');
    expect(swipe(text('a'))).toEqual(only('a'));
    attach('a');
    expect(swipe(text('b'))).toEqual(only('b'));
    expect(swipe(document.querySelector('#a > button')!)).toEqual(only('a'));
  });

  it("a drag on a live inner one's backdrop is not the outer one's; one backdrop around both keeps from neither", () => {
    inside();
    const a = attach('a', { inert: false });
    const b = attach('b', { inert: false, backdrop: document.getElementById('scrim') });
    expect(swipe(document.getElementById('scrim')!)).toEqual(none);
    b.detach();
    a.detach();
    document.body.innerHTML = '<div id="both"><section id="a"><h2>A</h2></section><section id="b"><h2>B</h2></section></div>';
    const backdrop = document.getElementById('both');
    attach('a', { inert: false, backdrop });
    attach('b', { inert: false, backdrop });
    expect([swipe(text('a')), swipe(text('b'))]).toEqual([only('a'), only('b')]);
  });

  it("a drag on the inner one's backdrop, or beside it, closes neither", () => {
    inside();
    const a = attach('a');
    const b = attach('b', { backdrop: document.getElementById('scrim') });
    expect(swipe(document.getElementById('scrim')!)).toEqual(none);
    // What is inert gives its touches to the panel it is in.
    expect(swipe(document.getElementById('a')!)).toEqual(none);
    b.detach();
    a.detach();
  });

  it.each([['inside', inside], ['beside', beside]])('both live, one %s the other: each keeps its own swipe', (_where, draw) => {
    draw();
    for (const [on, other] of [['a', 'b'], ['b', 'a']] as const) {
      const sheets = { a: attach('a', { inert: false }), b: attach('b', { inert: false }) };
      expect(swipe(text(on))).toEqual(only(on));
      sheets[other].detach();
    }
  });

  it.each([['inside', inside], ['beside', beside]])('a long press that opens a second one %s it: the finger that goes on moves neither', (_where, draw) => {
    draw();
    const a = attach('a');
    let b = a;
    expect(swipe(text('a'), { before: () => void (b = attach('b')) })).toEqual(none);
    b.detach();
    a.detach();
  });
});

describe('the page held still', () => {
  let panel: HTMLElement;
  let detach: () => void;
  beforeEach(() => {
    document.body.innerHTML = '<main></main><section id="p"><button>row</button><input><div id="x" style="overflow-x: auto"><b>wide</b></div></section>';
    panel = document.getElementById('p')!;
    const wide = document.getElementById('x')!;
    Object.defineProperties(wide, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
    // Not a sheet, so that only the lock answers.
    detach = attachSheet(panel, { onClose: () => undefined, enabled: () => false }).detach;
  });
  afterEach(() => detach());
  /** One finger through these points; whether each move was refused. */
  const finger = (on: Element, points: [number, number][], { down = true } = {}): boolean[] => {
    const send = (type: string, p?: [number, number]): boolean => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: p ? [{ clientX: p[0], clientY: p[1] }] : [] });
      on.dispatchEvent(e);
      return e.defaultPrevented;
    };
    if (down) send('touchstart', points[0]);
    const refused = points.slice(1).map((p) => send('touchmove', p));
    send('touchend');
    return refused;
  };
  const row = () => panel.querySelector('button')!;

  it("a tap's wander is never refused: in iOS Safari that would lose the tap", () => {
    expect(finger(row(), [[100, 100], [100, 101], [102, 103], [100, 105]])).toEqual([false, false, false, false].slice(1));
  });
  it('a drag nothing can take is refused once it has a direction', () => {
    expect(finger(row(), [[100, 100], [100, 102], [100, 110], [100, 160]])).toEqual([false, true, true]);
  });
  it('a sideways scroller scrolls, whatever its first pixel', () => {
    expect(finger(document.querySelector('b')!, [[100, 100], [100, 101], [90, 101], [40, 102]])).toEqual([false, false, false]);
  });
  it('the field being typed in keeps its caret and its selection', () => {
    const field = panel.querySelector('input')!;
    expect(finger(field, [[100, 100], [100, 140]])).toEqual([true]);
    field.focus();
    expect(finger(field, [[100, 100], [100, 140]])).toEqual([false]);
  });
  it('a finger already down when the sheet opened cannot scroll the page', () => {
    expect(finger(row(), [[0, 0], [100, 100], [100, 140]], { down: false })).toEqual([false, true]);
  });
});

describe('the on-screen keyboard', () => {
  it('lifts the sheet by what lies under it, keeps it a sheet meanwhile, and puts it back', () => {
    const view = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', view);
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 390, configurable: true });
    document.body.innerHTML = '<section></section>';
    const panel = document.querySelector('section')!;
    panel.getBoundingClientRect = () => ({ width: 390, height: 300, left: 0, right: 390, top: 0, bottom: 800 - (parseFloat(panel.style.marginBottom) || 0) }) as DOMRect;
    const s = attachSheet(panel, { onClose: () => undefined });
    const turn = (o: object) => {
      Object.assign(view, o);
      view.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));
    };
    turn({ height: 466 });
    expect([panel.style.marginBottom, panel.style.maxHeight, s.grabber.style.display]).toEqual(['334px', '466px', 'flex']);
    // iOS pans the page under the keyboard: less to lift, still a keyboard.
    turn({ offsetTop: 250 });
    expect([panel.style.marginBottom, s.grabber.style.display]).toEqual(['84px', 'flex']);
    turn({ height: 800, offsetTop: 0 });
    expect([panel.style.marginBottom, panel.style.maxHeight, s.grabber.style.display]).toEqual(['', '', 'flex']);
    s.detach();
    vi.unstubAllGlobals();
  });
});
