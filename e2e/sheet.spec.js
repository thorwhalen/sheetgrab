import { test, expect } from '@playwright/test';
import { checkSheet, swipe } from '../dist/testing.js';

const URL = '/e2e/fixture.html';
const click = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
const box = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: r.height }; }, sel);
const isOpen = (page, id) => page.evaluate((i) => { const e = document.getElementById(i); return e instanceof HTMLDialogElement ? e.open : !e.hidden; }, id);

for (const id of ['menu', 'long', 'panel']) {
  test(`${id}: everything a sheet does`, async ({ page }) => {
    await page.goto(URL);
    expect(await checkSheet(page, { sheet: `#${id}`, open: () => click(page, `[data-open=${id}]`) })).toEqual([]);
  });
}

test('the check sees a sheet that only looks like one', async ({ page }) => {
  await page.goto(URL);
  const faults = await checkSheet(page, { sheet: '#menu', open: () => page.evaluate(() => document.getElementById('menu').open || document.getElementById('menu').showModal()) });
  expect(faults.join('\n')).toMatch(/no grabber/);
  expect(faults.join('\n')).toMatch(/the page behind moved/);
  expect(faults.join('\n')).toMatch(/swipe down from the grabber did not close it/);
});

test('a page that is one screen is not blamed for not scrolling', async ({ page }) => {
  await page.goto(URL);
  await page.addStyleTag({ content: 'html, body { overflow: hidden !important; }' });
  expect(await checkSheet(page, { sheet: '#menu', open: () => click(page, '[data-open=menu]') })).toEqual([]);
});

test('a long sheet scrolls; scrolled, a drag scrolls it back and only the grabber closes it', async ({ page }) => {
  await page.goto(URL);
  await page.evaluate(() => scrollTo(0, 300));
  await click(page, '[data-open=long]');
  const scrolled = () => page.evaluate(() => document.getElementById('long').scrollTop);
  await swipe(page, { x: 195, y: 500 }, { x: 195, y: 250 });
  await page.waitForTimeout(500);
  const down = await scrolled();
  expect(down).toBeGreaterThan(100);
  await swipe(page, { x: 195, y: 300 }, { x: 195, y: 360 }, { stepMs: 40 });
  await page.waitForTimeout(500);
  expect(await scrolled()).toBeLessThan(down);
  expect(await isOpen(page, 'long')).toBe(true);
  // Its end does not pull the page along.
  await page.evaluate(() => (document.getElementById('long').scrollTop = 1e6));
  await swipe(page, { x: 195, y: 500 }, { x: 195, y: 250 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => scrollY)).toBe(300);
  const { top } = await box(page, '#long');
  await swipe(page, { x: 195, y: top + 10 }, { x: 195, y: top + 300 });
  await page.waitForTimeout(400);
  expect(await isOpen(page, 'long')).toBe(false);
  expect(await page.evaluate(() => scrollY)).toBe(300);
});

test('a short sheet that grows can be scrolled', async ({ page }) => {
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  const panes = () => page.evaluate(() => getComputedStyle(document.getElementById('menu')).touchAction);
  expect(await panes()).toBe('pinch-zoom');
  await page.evaluate(() => { for (let i = 0; i < 30; i++) document.querySelector('#menu .rows').append(Object.assign(document.createElement('button'), { textContent: i })); });
  await expect.poll(panes).toBe('auto');
  await swipe(page, { x: 195, y: 500 }, { x: 195, y: 250 });
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.getElementById('menu').scrollTop)).toBeGreaterThan(100);
});

test('a slow drag back and a sideways drag close nothing; a tap on the grabber does', async ({ page }) => {
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  const { top } = await box(page, '#menu');
  await swipe(page, { x: 60, y: top + 120 }, { x: 300, y: top + 150 });
  await page.waitForTimeout(300);
  expect(await isOpen(page, 'menu')).toBe(true);
  await page.touchscreen.tap(195, top + 10);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.reasons)).toEqual(['grabber']);
});

test('the page is usable again: it scrolls, and nothing of the sheet is left on it', async ({ page }) => {
  await page.goto(URL);
  const before = await page.evaluate(() => document.documentElement.getAttribute('style') + document.body.getAttribute('style'));
  await click(page, '[data-open=panel]');
  expect(await page.evaluate(() => document.querySelector('main').inert && !document.getElementById('scrim').inert)).toBe(true);
  await page.touchscreen.tap(195, 40);
  await page.waitForTimeout(200);
  expect(await isOpen(page, 'panel')).toBe(false);
  expect(await page.evaluate(() => document.querySelectorAll('[inert], [data-sheet], [data-sheet-grabber]').length)).toBe(0);
  expect((await page.evaluate(() => (document.documentElement.getAttribute('style') || null) + (document.body.getAttribute('style') || null)))).toBe(before);
  await swipe(page, { x: 195, y: 500 }, { x: 195, y: 200 });
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(50);
});

test('a page wider than the phone does not shift when a sheet opens', async ({ page }) => {
  await page.goto(URL);
  await page.addStyleTag({ content: 'main { width: 430px; background: #eee; } header { text-align: right; }' });
  const at = () => page.evaluate(() => { const r = document.getElementById('link').getBoundingClientRect(); return [r.left, r.right]; });
  const before = await at();
  await click(page, '[data-open=menu]');
  expect(await at()).toEqual(before);
});

test('a panel that becomes a side column is no sheet: no grabber', async ({ page }) => {
  await page.goto(URL);
  await click(page, '[data-open=panel]');
  const shown = () => page.evaluate(() => getComputedStyle(document.querySelector('[data-sheet-grabber]')).display);
  expect(await shown()).toBe('flex');
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(shown).toBe('none');
});

test('a tap that wanders a pixel is still a tap', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'needs a real finger');
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  const { top } = await box(page, '#menu');
  await swipe(page, { x: 195, y: top + 10 }, { x: 196, y: top + 12 }, { steps: 2 });
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.reasons)).toEqual(['grabber']);
});

test('a dialog its page closes without a word leaves the page free', async ({ page }) => {
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  await page.evaluate(() => document.getElementById('menu').close());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => [document.querySelectorAll('[data-sheet], [data-sheet-grabber]').length, document.documentElement.style.overflow + document.body.style.overflow + document.documentElement.style.touchAction])).toEqual([0, '']);
});

test('a swipe on a sheet inside another closes only that one, then one on the outer closes it', { tag: '@firefox' }, async ({ page }) => {
  await page.goto(URL);
  await page.evaluate(async () => {
    const { attachSheet } = await import('/dist/index.js');
    const add = (parent, id, height) => {
      const el = Object.assign(document.createElement('div'), { id, className: 'panel', innerHTML: `<p id="${id}-text">${id}</p>` });
      el.style.height = height;
      parent.append(el);
      const sheet = attachSheet(el, { onClose() { sheet.detach(); el.hidden = true; } });
      return el;
    };
    add(add(document.body, 'outer', '500px'), 'inner', '350px');
  });
  const middle = async (id) => { const { top, bottom } = await box(page, id); return (top + bottom) / 2; };
  const y = await middle('#inner-text');
  const outerMoved = await swipe(page, { x: 195, y }, { x: 195, y: y + 200 }, { during: async () => (await page.evaluate(() => document.getElementById('outer').style.transform)) });
  await page.waitForTimeout(500);
  expect([outerMoved, await isOpen(page, 'inner'), await isOpen(page, 'outer')]).toEqual(['', false, true]);
  const y2 = await middle('#outer-text');
  await swipe(page, { x: 195, y: y2 }, { x: 195, y: y2 + 200 });
  await page.waitForTimeout(500);
  expect(await isOpen(page, 'outer')).toBe(false);
});

/** Press on the panel, by finger or by mouse on its grabber; a second sheet opens over it meanwhile; then go on down and let go. */
for (const [by, kind] of [['finger', 'div'], ['finger', 'dialog'], ['mouse', 'div'], ['mouse', 'dialog']]) {
  test(`a long press that opens a ${kind} over a sheet: the ${by} that goes on closes neither`, async ({ page, browserName }) => {
    test.skip(by === 'finger' && browserName !== 'chromium', 'needs a real finger');
    await page.goto(URL);
    await click(page, '[data-open=panel]');
    await page.evaluate(async (kind) => {
      const { attachSheet } = await import('/dist/index.js');
      const el = Object.assign(document.createElement(kind), { id: 'over', className: 'panel', innerHTML: 'over' });
      document.getElementById('panel').addEventListener('pointerdown', () => setTimeout(() => {
        document.body.append(el);
        el.showModal?.();
        attachSheet(el, { onClose: (reason) => window.reasons.push(`over: ${reason}`) });
      }, 50), { once: true });
    }, kind);
    const y = (await box(page, '#panel')).top + (by === 'finger' ? 60 : 12);
    const cdp = by === 'finger' && (await page.context().newCDPSession(page));
    const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: 195, y }] : [] });
    if (cdp) await touch('touchStart', y);
    else { await page.mouse.move(195, y); await page.mouse.down(); }
    await page.waitForTimeout(150);
    for (let i = 1; i <= 10; i++) {
      await (cdp ? touch('touchMove', y + 12 * i) : page.mouse.move(195, y + 12 * i));
      await page.waitForTimeout(16);
    }
    await (cdp ? touch('touchEnd') : page.mouse.up());
    await page.waitForTimeout(400);
    expect([await isOpen(page, 'panel'), await page.evaluate(() => window.reasons)]).toEqual([true, []]);
  });
}

test('a mouse that drags the grabber up and lets go elsewhere has not pressed it; a key on it then does', { tag: '@firefox' }, async ({ page }) => {
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  const { top } = await box(page, '#menu');
  await page.mouse.move(195, top + 12);
  await page.mouse.down();
  await page.mouse.move(195, top - 150, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect([await isOpen(page, 'menu'), await page.evaluate(() => window.reasons)]).toEqual([true, []]);
  await page.locator('#menu [data-sheet-grabber]').press('Enter');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.reasons)).toEqual(['grabber']);
});

test('a mouse let go over a message of the browser: the sheet does not follow it on, and Enter on the grabber closes', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the others tell the page: a press like any other');
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  const { top } = await box(page, '#menu');
  await page.evaluate(() => document.querySelector('#menu [data-sheet-grabber]').addEventListener('pointerdown', () => setTimeout(() => alert('wait'), 50), { once: true }));
  const message = page.waitForEvent('dialog');
  await page.mouse.move(195, top + 12);
  await page.mouse.down();
  const shown = await message;
  const up = page.mouse.up();
  await new Promise((r) => setTimeout(r, 100));
  await shown.accept();
  await up;
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(195, top + 12 + 10 * i);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(400);
  expect([(await box(page, '#menu')).top, await page.evaluate(() => window.reasons)]).toEqual([top, []]);
  await page.locator('#menu [data-sheet-grabber]').press('Enter');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.reasons)).toEqual(['grabber']);
});

test('a mouse that drags the grabber up and lets go with the other button held has not pressed it', { tag: '@firefox' }, async ({ page }) => {
  await page.goto(URL);
  await click(page, '[data-open=menu]');
  const { top } = await box(page, '#menu');
  await page.mouse.move(195, top + 12);
  await page.mouse.down();
  await page.mouse.move(195, top - 150, { steps: 5 });
  await page.mouse.down({ button: 'right' });
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(300);
  expect([await isOpen(page, 'menu'), await page.evaluate(() => window.reasons)]).toEqual([true, []]);
});

test('a steep drag on a slider whose thumbs take no pointer closes nothing; one beside it does', { tag: '@firefox' }, async ({ page }) => {
  await page.goto(URL);
  await page.evaluate(() => {
    const thumb = (left) => `<div role="slider" tabindex="0" style="position: absolute; left: ${left}; top: 10px; width: 24px; height: 24px; pointer-events: none; background: #fff"></div>`;
    document.querySelector('#menu .rows').insertAdjacentHTML('beforebegin', `<div id="area" style="position: relative; height: 44px; touch-action: pan-y"><div style="position: absolute; left: 0; right: 0; top: 20px; height: 4px; background: #888"></div>${thumb('20%')}${thumb('70%')}</div>`);
  });
  await click(page, '[data-open=menu]');
  const steep = async (sel) => {
    const { top, h } = await box(page, sel);
    await swipe(page, { x: 90, y: top + h / 2 }, { x: 160, y: top + h / 2 + 120 });
    await page.waitForTimeout(400);
    return isOpen(page, 'menu');
  };
  expect([await steep('#area'), await steep('#menu .rows button')]).toEqual([true, false]);
});

test('a line drawn on the page behind an open sheet cannot be reached with Tab; a menu drawn over it can', { tag: '@firefox' }, async ({ page, browserName }) => {
  await page.goto(URL);
  await click(page, '[data-open=panel]');
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<p>not saved <button id="again">try again</button></p>');
    document.body.insertAdjacentHTML('beforeend', '<div style="position: fixed; bottom: 0; z-index: 9"><button id="item">a menu item</button></div>');
  });
  await page.waitForTimeout(100);
  const reached = new Set();
  for (let i = 0; i < 16; i++) {
    // Safari's Tab passes buttons over.
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    reached.add(await page.evaluate(() => document.activeElement.id));
  }
  expect([reached.has('again'), reached.has('item')]).toEqual([false, true]);
});

/** What a page may draw beside an open sheet, and whether it is made inert. What floats never is, wherever it stands as it comes in. */
const [button, away] = ['<button>x</button>', 'position: absolute; width: 1px; height: 1px; overflow: hidden'];
const LATE = {
  'a line on the page': [`<p>${button}</p>`, true],
  'one off the screen': [`<p style="margin-top: 2000px">${button}</p>`, true],
  'a line in a wrapper without a box': [`<div style="display: contents"><p>${button}</p></div>`, true],
  'a menu': [`<div style="position: absolute; top: 20px; left: 20px; z-index: 9">${button}</div>`, false],
  'one in a wrapper of its own': [`<div><div style="position: fixed; top: 20px; left: 20px; z-index: 9">${button}</div></div>`, false],
  'one in a wrapper with room of its own': [`<div style="padding: 8px"><span>saved</span><div style="position: fixed; top: 20px; left: 20px; z-index: 9">${button}</div></div>`, false],
  'one raised over a line that holds it': [`<div style="position: relative; padding: 8px">saved<div style="position: absolute; bottom: 0; z-index: 9">${button}</div></div>`, false],
  'one that floats without a z-index': [`<div style="padding: 8px">saved<div style="position: absolute; top: 20px; left: 20px">${button}</div></div>`, false],
  'one that floats in a shadow root, on its way in': ['<x-toast><button>x</button></x-toast>', false],
  'one still to be placed': [`<div style="position: fixed; top: 20px; left: 20px; visibility: hidden">${button}</div>`, false],
  'one still to be raised over the backdrop': [`<div style="position: fixed; top: 20px; left: 20px">${button}</div>`, false],
  'one still clipped away': [`<div style="position: fixed; top: 20px; left: 20px; z-index: 9; clip-path: inset(0 0 100% 0)">${button}</div>`, false],
  'one on its way in': [`<div style="position: fixed; bottom: -90px; left: 20px; z-index: 9">${button}</div>`, false],
  'a bar that grows': [`<div style="position: fixed; bottom: 0; left: 0; width: 100%; height: 0; overflow: hidden; z-index: 9"><p>saved ${button}</p></div>`, false],
  'a toast after a heading for screen readers': [`<div><h2 style="${away}">News</h2><div style="position: fixed; bottom: 20px; z-index: 9">${button}</div></div>`, false],
  'a toast whose region lets the pointer through': [`<div style="position: sticky; bottom: 0; z-index: 9; pointer-events: none"><b style="pointer-events: auto">${button}</b></div>`, false],
  'a line raised over the page': [`<p style="position: relative; z-index: 99">${button}</p>`, false],
  'an empty place': ['<div></div>', false],
};
test('what is drawn beside an open sheet is inert when it lies on the page under it; what floats is not', { tag: '@firefox' }, async ({ page }) => {
  await page.goto(URL);
  const seen = await page.evaluate(async (late) => {
    const { attachSheet } = await import('/dist/index.js');
    customElements.define('x-toast', class extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: 'closed' }).innerHTML = '<div style="position: fixed; top: -90px; z-index: 9"><slot></slot></div>';
      }
    });
    const settled = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    const bare = document.body.appendChild(Object.assign(document.createElement('section'), { className: 'panel', textContent: 'bare' }));
    const [backdrop, frame] = [document.createElement('div'), document.createElement('div')];
    backdrop.style.cssText = 'position: fixed; inset: 0; z-index: 5';
    frame.style.cssText = 'position: fixed; inset: 0; z-index: 6; pointer-events: none';
    const seen = {};
    const look = async (name, to, el) => {
      to.append(el);
      await settled();
      return (seen[name] = el.inert);
    };
    const make = (html) => Object.assign(document.createElement('div'), { innerHTML: html }).firstElementChild;
    for (const [kind, options] of [['', { backdrop }], ['no backdrop: ', {}]]) {
      if (options.backdrop) document.body.append(backdrop);
      for (const [name, [html]] of Object.entries(late)) {
        const sheet = attachSheet(bare, { ...options, onClose() {} });
        const el = make(html);
        await look(kind + name, document.body, el);
        sheet.detach();
        if (el.inert) seen[kind + name] = 'still inert after';
        el.remove();
      }
      backdrop.remove();
    }
    // Styled by the page only after it is drawn.
    const sheet = attachSheet(bare, { onClose() {} });
    const menu = make('<div><button>x</button></div>');
    const styled = look('styled a moment later', document.body, menu);
    for (let i = 0; i < 5; i++) await null;
    menu.style.position = 'fixed';
    await styled;
    sheet.detach();
    // In a frame that floats, beside the panel.
    document.body.append(backdrop, frame);
    frame.append(bare);
    const framed = attachSheet(bare, { backdrop, onClose() {} });
    await look('a line in the frame of the sheet', frame, make('<p style="pointer-events: auto"><button>x</button></p>'));
    framed.detach();
    return seen;
  }, LATE);
  const rows = Object.entries(LATE).map(([name, [, inert]]) => [name, inert]);
  expect(seen).toEqual({ ...Object.fromEntries(rows), ...Object.fromEntries(rows.map(([name, inert]) => [`no backdrop: ${name}`, inert])), 'styled a moment later': false, 'a line in the frame of the sheet': false });
});

test.describe('Back, where the browser sends no close request', () => {
  test.skip(({ browserName }) => browserName === 'chromium', 'Chromium sends one (checkSheet tries it)');
  const visit = async (page) => {
    await page.goto(URL);
    await page.evaluate(() => history.pushState(null, '', '?view=list'));
  };
  const back = async (page) => {
    await page.evaluate(() => history.back());
    await page.waitForTimeout(200);
  };
  const search = (page) => page.evaluate(() => location.search);

  test('a fragment the sheet changed is no news to the page when it closes', async ({ page }) => {
    // Heard from before the package is there, as a page's own listener is.
    await page.addInitScript(() => { window.hashes = 0; addEventListener('hashchange', () => window.hashes++); });
    await visit(page);
    for (const close of [() => back(page), () => page.keyboard.press('Escape')]) {
      await click(page, '[data-open=menu]');
      await page.evaluate(() => history.replaceState(history.state, '', `#n${Math.random()}`));
      const href = await page.evaluate(() => location.href);
      await close();
      await page.waitForTimeout(500);
      expect([await isOpen(page, 'menu'), await page.evaluate(() => location.href), await page.evaluate(() => window.hashes)]).toEqual([false, href, 0]);
    }
  });

  test('closes the sheet and stays; the next one leaves; the router hears only the second', async ({ page }) => {
    await visit(page);
    await click(page, '[data-open=menu]');
    await back(page);
    expect(await isOpen(page, 'menu')).toBe(false);
    expect([await search(page), await page.evaluate(() => window.heard)]).toEqual(['?view=list', 0]);
    await back(page);
    expect([await search(page), await page.evaluate(() => window.heard)]).toEqual(['', 1]);
  });

  test('after a swipe closed it, Back leaves at once: no stale step', async ({ page }) => {
    await visit(page);
    await click(page, '[data-open=menu]');
    const { top } = await box(page, '#menu');
    await swipe(page, { x: 195, y: top + 10 }, { x: 195, y: top + 220 });
    await page.waitForTimeout(400);
    expect(await isOpen(page, 'menu')).toBe(false);
    await back(page);
    expect(await search(page)).toBe('');
  });

  test('an address replaced from the sheet stays', async ({ page }) => {
    await visit(page);
    await click(page, '[data-open=menu]');
    await click(page, '#swaps');
    await page.waitForTimeout(200);
    expect([await search(page), await page.evaluate(() => window.heard)]).toEqual(['?view=swapped', 0]);
    await back(page);
    expect(await search(page)).toBe('');
  });

  test('a place opened from the sheet stays; Back from it is one press, and the next leaves', async ({ page }) => {
    await visit(page);
    await click(page, '[data-open=menu]');
    await click(page, '#goes');
    await page.waitForTimeout(200);
    expect(await search(page)).toBe('?view=other');
    await back(page);
    expect([await search(page), await page.locator('#route').textContent()]).toEqual(['?view=list', '?view=list']);
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(300);
    expect([await search(page), await page.locator('#route').textContent()]).toEqual(['?view=other', '?view=other']);
    await back(page);
    await back(page);
    expect(await search(page)).toBe('');
  });

  /** Two sheets in a row, the second opened before the first one's step is taken off; then `act`, with the second's close. */
  const inARow = (page, act) => page.evaluate(async (act) => {
    const { attachSheet } = await import('/dist/index.js');
    const sheet = () => {
      const el = document.body.appendChild(document.createElement('dialog'));
      el.showModal();
      const { detach } = attachSheet(el, { onClose: () => close() });
      const close = () => { detach(); el.remove(); };
      return close;
    };
    sheet()();
    const close = sheet();
    await new Promise((r) => setTimeout(r, 200));
    if (act === 'back') { close(); history.back(); }
    else { history.pushState(null, '', '?view=other'); dispatchEvent(new PopStateEvent('popstate')); close(); }
    await new Promise((r) => setTimeout(r, 300));
  }, act);

  test('an action that closes the second of two sheets and goes back leaves the page', async ({ page }) => {
    await visit(page);
    await inARow(page, 'back');
    expect([await search(page), await page.locator('#route').textContent()]).toEqual(['', 'home']);
  });

  test('a place opened over two forgotten steps: Back is one press, Forward returns to it', async ({ page }) => {
    await visit(page);
    await inARow(page, 'push');
    for (let i = 0; i < 2; i++) {
      await back(page);
      expect([await search(page), await page.locator('#route').textContent()]).toEqual(['?view=list', '?view=list']);
      await page.evaluate(() => history.forward());
      await page.waitForTimeout(300);
      expect([await search(page), await page.locator('#route').textContent()]).toEqual(['?view=other', '?view=other']);
    }
  });

  test('a sheet opened while the step of the one before is being taken off: Back closes it, and none is left', async ({ page }) => {
    await visit(page);
    for (const ms of [18, 20, 21, 22, 24, 28]) {
      await page.evaluate(async (ms) => {
        const click = (sel) => document.querySelector(sel).click();
        click('[data-open=menu]');
        click('#menu [data-sheet-grabber]');
        const from = performance.now();
        while (performance.now() - from < ms) await new Promise((r) => setTimeout(r));
        click('[data-open=long]');
      }, ms);
      await page.waitForTimeout(500);
      await back(page);
      expect([await isOpen(page, 'long'), await search(page)]).toEqual([false, '?view=list']);
      await page.waitForTimeout(300);
    }
    await back(page);
    expect(await search(page)).toBe('');
  });

  test('an address changed on the page after coming back to it is kept, over Forward and Back', async ({ page }) => {
    await visit(page);
    await click(page, '[data-open=menu]');
    await click(page, '#goes');
    await page.waitForTimeout(200);
    await back(page);
    await page.evaluate(() => history.replaceState(history.state, '', '?view=list&q=2'));
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(300);
    await back(page);
    expect([await search(page), await page.locator('#route').textContent()]).toEqual(['?view=list&q=2', '?view=list&q=2']);
  });

  test('loaded again on either side of a step left behind, Forward and Back cross it', async ({ page }) => {
    await visit(page);
    await click(page, '[data-open=menu]');
    await click(page, '#goes');
    await page.waitForTimeout(200);
    await page.reload();
    await back(page);
    expect(await search(page)).toBe('?view=list');
    await page.reload();
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(300);
    expect(await search(page)).toBe('?view=other');
    await back(page);
    await back(page);
    expect(await search(page)).toBe('');
  });

  test('two copies of the package on the page: Back closes a sheet of either, unheard by the router', async ({ page }) => {
    await visit(page);
    const seen = await page.evaluate(async () => {
      const heard = [];
      addEventListener('popstate', () => heard.push(location.search));
      const seen = [];
      for (const copy of ['', '?copy']) {
        const { attachSheet } = await import(`/dist/sheet.js${copy}`);
        const el = document.body.appendChild(document.createElement('section'));
        const sheet = attachSheet(el, { onClose: (reason) => (seen.push(reason), sheet.detach()) });
        history.back();
        await new Promise((r) => setTimeout(r, 300));
      }
      return [seen, heard, location.search];
    });
    expect(seen).toEqual([['back', 'back'], [], '?view=list']);
  });

  for (const restores of ['browser', 'router']) {
    test(`Back to a list left from a sheet: it is scrolled where it was, by the ${restores}`, async ({ page }) => {
      await visit(page);
      await page.evaluate((restores) => {
        if (restores === 'router') {
          history.scrollRestoration = 'manual';
          addEventListener('popstate', () => requestAnimationFrame(() => scrollTo(0, 60)));
        }
        scrollTo(0, 60);
      }, restores);
      await click(page, '[data-open=menu]');
      await click(page, '#goes');
      await page.waitForTimeout(200);
      await page.evaluate(() => scrollTo(0, 700));
      await page.waitForTimeout(100);
      await back(page);
      expect([await search(page), await page.evaluate(() => scrollY)]).toEqual(['?view=list', 60]);
    });
  }
});
