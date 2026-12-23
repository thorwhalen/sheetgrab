/** Back over a simulated history: what a browser does with entries, without one. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSteps, type Steps, type StepsWindow } from '../src/back.js';

interface Entry {
  state: unknown;
  href: string;
}
type PopListener = (e: { stopImmediatePropagation(): void }) => void;

/** A tab: its entries, its listeners, and a router that notes each address it is told of. */
class Tab {
  entries: Entry[] = [{ state: null, href: '/' }];
  at = 0;
  listeners: Record<string, PopListener[]> = {};
  routed: string[] = [];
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
    this.at += n;
    let stopped = false;
    for (const fn of this.listeners.popstate ?? []) if (!stopped) fn({ stopImmediatePropagation: () => (stopped = true) });
    if (!stopped) this.routed.push(this.win.location.href);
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
