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

  it('uses the place a host gives the grabber, and a bare handle when it has a close button of its own', () => {
    panel.innerHTML = `<div ${GRABBER_ATTR}></div><button>Close</button>`;
    const s = attach({ grabberLabel: '' });
    expect(s.grabber).toBe(panel.firstElementChild);
    expect(s.grabber.getAttribute('aria-hidden')).toBe('true');
    expect(panel.querySelectorAll(`[${GRABBER_ATTR}]`)).toHaveLength(1);
    s.detach();
    expect(panel.firstElementChild!.childElementCount).toBe(0);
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
