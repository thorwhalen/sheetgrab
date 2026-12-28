/** Back over a simulated history: what a browser does with entries, without one. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSteps, type Steps, type StepsWindow } from '../src/back.js';

interface Entry {
  state: unknown;
  href: string;
}
type PopListener = (e: { stopImmediatePropagation(): void; oldURL?: string; newURL?: string }) => void;

/** A tab: its entries, its listeners, and a router that notes each address it is told of. */
class Tab {
  entries: Entry[] = [{ state: null, href: '/' }];
  at = 0;
  listeners: Record<string, PopListener[]> = {};
  routed: string[] = [];
  /** The fragment changes the page heard of. */
  hashes: string[] = [];
  win: StepsWindow;
  constructor() {
    const tab = this;
    this.win = {
      location: { get href() { return tab.entries[tab.at]!.href; } },
      history: {
        get state() { return tab.entries[tab.at]!.state; },
        pushState(state, _t, url) {
          const e = { state: structuredClone(state), href: String(url ?? tab.entries[tab.at]!.href) };
          tab.entries.splice(++tab.at, Infinity, e);
        },
        replaceState(state, _t, url) {
          tab.entries[tab.at] = { state: structuredClone(state), href: String(url ?? tab.entries[tab.at]!.href) };
        },
        go: (n) => void setTimeout(() => tab.move(n)),
      },
      addEventListener: (type, fn) => void (tab.listeners[type] ??= []).push(fn),
      scrollX: 0, scrollY: 0, scrollTo({ top }) { tab.win.scrollY = top; },
    };
  }
  move(n: number): void {
    if (!this.entries[this.at + n]) return;
    const oldURL = this.entries[this.at]!.href;
    this.at += n;
    const newURL = this.entries[this.at]!.href;
    let stopped = false;
    for (const fn of this.listeners.popstate ?? []) if (!stopped) fn({ stopImmediatePropagation: () => (stopped = true) });
    if (!stopped) this.routed.push(this.win.location.href);
    if (oldURL.split('#')[0] !== newURL.split('#')[0] || oldURL === newURL) return;
    stopped = false;
    for (const fn of this.listeners.hashchange ?? []) if (!stopped) fn({ stopImmediatePropagation: () => (stopped = true), oldURL, newURL });
    if (!stopped) this.hashes.push(newURL);
  }
  /** Go somewhere, as a page does. */
  visit(url: string): void {
    this.win.history.pushState({}, '', url);
  }
  /** A press of Back (-1) or Forward (1), and everything that follows from it. */
  press(n: number): string {
    this.move(n);
    vi.advanceTimersByTime(1_000);
    return this.win.location.href;
  }
}

describe('Back', () => {
  let tab: Tab;
  let steps: Steps;
  const close = vi.fn();
  const openAndClose = () => {
    steps.open(close)();
    vi.advanceTimersByTime(1_000);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    close.mockClear();
    tab = new Tab();
    tab.visit('/list');
    steps = createSteps(tab.win);
  });

  it('closes the sheet and stays, unheard by the router; the next one leaves', () => {
    steps.open(close);
    expect([tab.press(-1), close.mock.calls.length, tab.routed]).toEqual(['/list', 1, []]);
    expect([tab.press(-1), tab.routed]).toEqual(['/', ['/']]);
  });

  it('two sheets close one at a time', () => {
    const under = vi.fn();
    steps.open(under);
    steps.open(close);
    tab.press(-1);
    expect([under.mock.calls.length, close.mock.calls.length]).toEqual([0, 1]);
    tab.press(-1);
    expect([under.mock.calls.length, tab.win.location.href]).toEqual([1, '/list']);
  });

  it('a sheet closed any other way leaves no step: Back leaves at once, Forward shows nothing twice', () => {
    openAndClose();
    expect([tab.at, tab.press(1), tab.at]).toEqual([1, '/list', 1]);
    expect(tab.press(-1)).toBe('/');
  });

  it('Forward onto a forgotten step does not bring its old address back', () => {
    const release = steps.open(close);
    tab.win.history.replaceState(tab.win.history.state, '', '/list#two');
    release();
    vi.advanceTimersByTime(1_000);
    tab.win.history.replaceState(tab.win.history.state, '', '/list#three');
    expect([tab.press(1), tab.at]).toEqual(['/list#three', 1]);
    // The next sheet's changes are carried down as ever.
    const again = steps.open(close);
    tab.win.history.replaceState(tab.win.history.state, '', '/list#four');
    again();
    vi.advanceTimersByTime(1_000);
    expect([tab.win.location.href, tab.at]).toEqual(['/list#four', 1]);
  });

  it('one sheet that opens another in the same moment', () => {
    const release = steps.open(vi.fn());
    release();
    steps.open(close);
    vi.advanceTimersByTime(1_000);
    expect([tab.press(-1), close.mock.calls.length]).toEqual(['/list', 1]);
    expect(tab.press(-1)).toBe('/');
  });

  it('keeps an address the page replaced while the sheet was open', () => {
    steps.open(close);
    tab.win.history.replaceState(tab.win.history.state, '', '/list?q=1');
    expect([tab.press(-1), tab.press(-1)]).toEqual(['/list?q=1', '/']);
  });

  it('a fragment the sheet changed is no fragment change once it closes, by Back or otherwise; a real one still is', () => {
    const release = steps.open(close);
    tab.win.history.replaceState(tab.win.history.state, '', '/list#game=2');
    release();
    vi.advanceTimersByTime(1_000);
    expect([tab.win.location.href, tab.routed, tab.hashes]).toEqual(['/list#game=2', [], []]);
    steps.open(close);
    tab.win.history.replaceState(tab.win.history.state, '', '/list#game=3');
    expect([tab.press(-1), tab.hashes]).toEqual(['/list#game=3', []]);
    tab.visit('/list#game=4');
    expect([tab.press(-1), tab.hashes]).toEqual(['/list#game=3', ['/list#game=3']]);
  });

  it('a place opened from the sheet: Back from it is one press, Forward returns to it, also when it had a sheet of its own', () => {
    const release = steps.open(close);
    tab.visit('/other');
    release();
    vi.advanceTimersByTime(1_000);
    openAndClose();
    expect(tab.press(-1)).toBe('/list');
    expect(tab.at).toBe(1);
    expect(tab.press(1)).toBe('/other');
    expect([tab.press(-1), tab.press(-1)]).toEqual(['/list', '/']);
    // What the page shows is what the router was last told.
    expect(tab.routed).toEqual(['/list', '/other', '/list', '/']);
  });

  it('a place opened over a sheet that stays: the router is told of both ways, then Back closes the sheet', () => {
    steps.open(close);
    tab.visit('/other');
    expect([tab.press(-1), tab.routed, close.mock.calls.length]).toEqual(['/list', ['/list'], 0]);
    expect([tab.press(-1), close.mock.calls.length]).toEqual(['/list', 1]);
  });

  it('loaded again with a sheet open, the first Back leaves', () => {
    steps.open(close);
    tab.listeners = {};
    steps = createSteps(tab.win);
    vi.advanceTimersByTime(1_000);
    expect([tab.at, tab.press(-1)]).toEqual([1, '/']);
  });

  it('does not call back a page on its way to another document', () => {
    const release = steps.open(close);
    release();
    for (const fn of tab.listeners.beforeunload!) fn({ stopImmediatePropagation: () => undefined });
    vi.advanceTimersByTime(1_000);
    expect(tab.at).toBe(2);
  });

  it('a step back with nowhere to go swallows no later press', () => {
    tab = new Tab();
    steps = createSteps(tab.win);
    openAndClose();
    tab.visit('/next');
    expect([tab.press(-1), tab.routed]).toEqual(['/', ['/']]);
  });

  it('a press still owed is told to the router', () => {
    steps.open(close)();
    for (const fn of tab.listeners.beforeunload!) fn({ stopImmediatePropagation: () => undefined });
    vi.advanceTimersByTime(1_000);
    expect([tab.press(-1), tab.routed]).toEqual(['/', ['/']]);
  });

  it('a download begun from the sheet leaves a dead step: the next sheet still closes at the first Back', () => {
    steps.open(vi.fn())();
    for (const fn of tab.listeners.beforeunload!) fn({ stopImmediatePropagation: () => undefined });
    vi.advanceTimersByTime(1_000);
    steps.open(close);
    expect([tab.press(-1), close.mock.calls.length]).toEqual(['/list', 1]);
    expect(tab.press(-1)).toBe('/');
  });

  it("a page's own writes cannot unmake a step, nor make one", () => {
    steps.open(close);
    tab.win.history.replaceState(null, '', '/list?q=2');
    expect([tab.press(-1), close.mock.calls.length]).toEqual(['/list?q=2', 1]);
    const release = steps.open(close);
    tab.win.history.pushState(tab.win.history.state, '', '/copy');
    release();
    vi.advanceTimersByTime(1_000);
    expect(tab.win.location.href).toBe('/copy');
    expect([tab.press(-1), tab.press(-1)]).toEqual(['/list?q=2', '/']);
  });

  it('a step back that the browser takes long over is still ours', () => {
    const go = tab.win.history.go;
    steps.open(close)();
    tab.win.history.go = (n) => void setTimeout(() => go(n), 600);
    vi.advanceTimersByTime(2_000);
    expect([tab.at, tab.win.location.href, tab.routed]).toEqual([1, '/list', []]);
  });

  it('leaves the page scrolled where the action that closed the sheet put it', () => {
    const release = steps.open(close);
    release();
    tab.win.scrollY = 900;
    vi.advanceTimersByTime(LEAVE);
    tab.win.scrollY = 0; // the browser restores the entry's own
    vi.advanceTimersByTime(1);
    expect(tab.win.scrollY).toBe(900);
  });
  const LEAVE = 20;
});

describe('dead steps, crossed the way a person was going', () => {
  let tab: Tab;
  let steps: Steps;
  const close = vi.fn();
  const settle = () => void vi.advanceTimersByTime(1_000);
  /** Two sheets in a row, the second over the first one's step. Returns the second's release. */
  const inARow = () => {
    steps.open(vi.fn())();
    return steps.open(close);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    close.mockClear();
    tab = new Tab();
    tab.visit('/before');
    tab.visit('/list');
    steps = createSteps(tab.win);
  });

  it.each([['at once', 0], ['when each step back takes longer than the flush waits', 30]])('Back pressed by the action that closes the second of two sheets leaves, %s', (_when, ms) => {
    tab.win.history.go = (n) => void setTimeout(() => tab.move(n), ms);
    const release = inARow();
    settle();
    release();
    tab.win.history.go(-1);
    settle();
    expect([tab.win.location.href, tab.at, tab.routed, close.mock.calls.length]).toEqual(['/before', 1, ['/before'], 0]);
  });

  it('and over a sheet still open, it closes that one', () => {
    const under = vi.fn();
    steps.open(under);
    const release = steps.open(close);
    release();
    tab.win.history.go(-1);
    settle();
    expect([tab.win.location.href, tab.at, under.mock.calls.length, close.mock.calls.length]).toEqual(['/list', 2, 1, 0]);
  });

  it('and with nowhere to go back to, it ends on the page and not on a step', () => {
    tab = new Tab();
    steps = createSteps(tab.win);
    inARow()();
    tab.win.history.go(-1);
    settle();
    expect([tab.at, tab.routed]).toEqual([0, []]);
  });

  it('a place pushed over two dead steps: Back is one press, Forward returns to it, as often as asked', () => {
    const release = inARow();
    tab.visit('/other');
    release();
    settle();
    for (let i = 0; i < 2; i++) expect([tab.press(-1), tab.at, tab.press(1)]).toEqual(['/list', 2, '/other']);
    expect(tab.routed).toEqual(['/list', '/other', '/list', '/other']);
  });

  it('a place opened over a sheet that stayed: Forward returns to it once Back has closed the sheet', () => {
    steps.open(close);
    tab.visit('/other');
    expect([tab.press(-1), close.mock.calls.length]).toEqual(['/list', 0]);
    expect([tab.press(-1), close.mock.calls.length, tab.at]).toEqual(['/list', 1, 2]);
    expect([tab.press(1), tab.routed]).toEqual(['/other', ['/list', '/other']]);
  });

  it('Forward to the place also after the page was loaded again on the way', () => {
    const release = inARow();
    tab.visit('/other');
    release();
    settle();
    tab.press(-1);
    tab.listeners = {};
    steps = createSteps(tab.win);
    expect(tab.press(1)).toBe('/other');
  });

  it('a new sheet takes the place that lay over the old steps away: Forward then stays', () => {
    const release = inARow();
    tab.visit('/other');
    release();
    settle();
    tab.press(-1);
    steps.open(close)();
    settle();
    expect([tab.at, tab.press(1), tab.at]).toEqual([2, '/list', 2]);
  });

  it('leaves the scroll to the browser and the router on the way back from a place; keeps it under a sheet just closed', () => {
    const scrollTo = vi.spyOn(tab.win, 'scrollTo');
    const release = steps.open(close);
    tab.visit('/other');
    release();
    tab.win.scrollY = 700;
    settle();
    // As browsers do: the scroll is put back after the event.
    const move = tab.move.bind(tab);
    tab.move = (n) => (move(n), void (tab.win.scrollY = tab.win.location.href === '/list' ? 60 : 700));
    expect([tab.press(-1), tab.win.scrollY, scrollTo.mock.calls]).toEqual(['/list', 60, []]);
    tab.win.scrollY = 900;
    steps.open(close)();
    settle();
    expect(scrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ top: 700 }));
  });

  describe('when a push drops a step back that is on its way, as in Firefox', () => {
    beforeEach(() => {
      tab = new Tab();
      tab.visit('/before');
      tab.visit('/list');
      let pending: ReturnType<typeof setTimeout>;
      const { pushState } = tab.win.history;
      tab.win.history.go = (n) => void (pending = setTimeout(() => tab.move(n), 10));
      tab.win.history.pushState = (...entry) => (clearTimeout(pending), pushState(...entry));
      steps = createSteps(tab.win);
    });

    it.each([['later', 1_000], ['at once', 0]])('a second sheet closed %s leaves no step, nor does the next', (_when, ms) => {
      steps.open(vi.fn())();
      vi.advanceTimersByTime(25);
      const release = steps.open(close);
      vi.advanceTimersByTime(ms);
      release();
      settle();
      expect([tab.at, tab.win.location.href]).toEqual([2, '/list']);
      steps.open(close)();
      settle();
      expect([tab.at, tab.press(-1), tab.routed]).toEqual([2, '/before', ['/before']]);
    });

    it('Back closes a sheet on a page pushed as the step back was asked for', () => {
      steps.open(vi.fn())();
      vi.advanceTimersByTime(20);
      tab.visit('/other');
      steps.open(close);
      vi.advanceTimersByTime(150);
      expect([tab.press(-1), close.mock.calls.length, tab.at]).toEqual(['/other', 1, 4]);
    });

    it('Back closes the second sheet', () => {
      steps.open(vi.fn())();
      vi.advanceTimersByTime(25);
      steps.open(close);
      settle();
      expect([tab.press(-1), close.mock.calls.length, tab.at]).toEqual(['/list', 1, 2]);
    });

    it('Forward right after it was dropped goes on to the page over the steps', () => {
      inARow();
      tab.visit('/other');
      settle();
      // The step back that Back starts here is dropped, and the page left on the step.
      const { go } = tab.win.history;
      tab.win.history.go = () => {};
      tab.press(-1);
      tab.win.history.go = go;
      expect(tab.press(1)).toBe('/other');
    });

    it('the page stays scrolled where the second sheet closed', () => {
      steps.open(vi.fn())();
      vi.advanceTimersByTime(25);
      const release = steps.open(close);
      tab.win.scrollY = 70;
      release();
      const { move } = tab;
      tab.move = (n) => {
        tab.win.scrollY = 0;
        move.call(tab, n);
      };
      settle();
      expect([tab.at, tab.win.scrollY]).toEqual([2, 70]);
    });
  });

  it('a sheet opened while a step back is on its way under its own step keeps one: Back closes it', () => {
    // Where it goes is settled as it is asked for.
    tab.win.history.go = (n) => {
      const to = tab.at + n;
      setTimeout(() => tab.move(to - tab.at), 10);
    };
    steps.open(vi.fn())();
    vi.advanceTimersByTime(25);
    steps.open(close);
    tab.win.scrollY = 40;
    settle();
    expect([close.mock.calls.length, tab.win.scrollY]).toEqual([0, 40]);
    expect([tab.press(-1), close.mock.calls.length, tab.at]).toEqual(['/list', 1, 2]);
    expect(tab.press(-1)).toBe('/before');
  });

  it('the scroll stays when a press of Back is taken for a step back that then has nowhere to go', () => {
    tab = new Tab();
    tab.win.history.go = (n) => void setTimeout(() => tab.move(n), 30);
    steps = createSteps(tab.win);
    const release = inARow();
    tab.win.scrollY = 900;
    release();
    vi.advanceTimersByTime(25);
    const { move } = tab;
    // The browser scrolls before it tells of the new entry.
    tab.move = (n) => {
      if (tab.entries[tab.at + n]) tab.win.scrollY = 300;
      move.call(tab, n);
    };
    tab.move(-1);
    settle();
    expect([tab.at, tab.win.scrollY]).toEqual([0, 900]);
  });

  it.each([1, 2, 3])('an address replaced since on the page below stays, over Forward and Back: steps left behind: %i', (n) => {
    for (let i = 1; i < n; i++) steps.open(vi.fn())();
    const release = steps.open(close);
    tab.visit('/other');
    release();
    settle();
    tab.press(-1);
    tab.win.history.replaceState(tab.win.history.state, '', '/list?q=2');
    expect([tab.press(1), tab.press(-1)]).toEqual(['/other', '/list?q=2']);
    expect(tab.routed).toEqual(['/list', '/other', '/list?q=2']);
  });

  it('two quick presses of Forward onto steps with nothing over them stay on the page', () => {
    inARow()();
    settle();
    tab.win.history.go(1);
    tab.win.history.go(1);
    settle();
    expect([tab.at, tab.win.location.href, tab.routed]).toEqual([2, '/list', []]);
  });

  it('a sheet opened and closed while an owed Back finds nowhere to go leaves no step', () => {
    tab = new Tab();
    steps = createSteps(tab.win);
    inARow()();
    tab.win.history.go(-1);
    vi.advanceTimersByTime(30);
    steps.open(close)();
    settle();
    expect(tab.at).toBe(0);
  });
});
