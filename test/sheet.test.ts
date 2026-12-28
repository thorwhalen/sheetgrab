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

describe('a sheet inside another', () => {
  it('a swipe belongs to the sheet it lands on: the one around it neither moves nor closes, until that one is gone', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<section id="a"><h2>A</h2><div id="scrim"></div><section id="b"><h2>B</h2></section></section>';
    const [a, b] = ['a', 'b'].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement];
    const [closeA, closeB] = [vi.fn(), vi.fn()];
    const o = { enabled: () => true, reducedMotion: () => false };
    const outer = attachSheet(a, { ...o, onClose: closeA });
    const inner = attachSheet(b, { ...o, backdrop: document.getElementById('scrim'), onClose: closeB });
    /** Drag down on `on`; whether A followed. */
    const swipe = (on: Element): boolean => {
      const send = (type: string, y?: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'touches', { value: y === undefined ? [] : [{ clientX: 100, clientY: y }] });
        on.dispatchEvent(e);
      };
      send('touchstart', 100);
      send('touchmove', 200);
      send('touchmove', 300);
      const followed = a.style.transform !== '';
      send('touchend');
      vi.advanceTimersByTime(1_000);
      return followed;
    };
    const calls = () => [closeA.mock.calls.length, closeB.mock.calls.length];
    expect([swipe(b.querySelector('h2')!), calls()]).toEqual([false, [0, 1]]);
    expect([swipe(document.getElementById('scrim')!), calls()]).toEqual([false, [0, 1]]);
    inner.detach();
    expect([swipe(a.querySelector('h2')!), calls()]).toEqual([true, [1, 1]]);
    outer.detach();
    vi.useRealTimers();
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
