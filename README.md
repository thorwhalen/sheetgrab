# sheetgrab

A bottom sheet's behaviour for the element you already have. No framework, no dependencies, no stylesheet.

```js
import { attachSheet } from 'sheetgrab';

dialog.showModal();
const sheet = attachSheet(dialog, {
  onClose() {
    sheet.detach();
    dialog.close();
  },
});
```

The panel now does what a sheet looks like it does:

- **A swipe down closes it**: from the grabber, or from its content when that is scrolled to its top. It follows the finger, closes past a quarter of its height (at least 56 px, at most 120) or on a flick, and springs back otherwise. A long sheet still scrolls.
- **The page behind stays still** and takes no input, on iOS Safari too, and is where it was when the sheet closes. (`showModal()` alone does not do this: the page is inert, but it scrolls.)
- **The backdrop, Escape and Back close it.** Chromium on Android sends Back as a close request; elsewhere on a touch screen (Safari, Firefox) Back is one history entry that a router never notices.
- **It stands on the on-screen keyboard** while a field in it is focused.
- **Reduced motion** skips the slides.

`attachSheet` draws the grabber itself, so a grabber exists only where the swipe works. The look, the content and the focus stay yours.

## A panel that is not a `<dialog>`

Pass the element behind it. Everything beside the panel is made `inert` while it is open, and so is what the page draws beside it later, unless that floats over the page (`position: fixed` or `absolute`: a menu, a toast).

```js
attachSheet(panel, { backdrop: scrim, onClose });
```

A panel that turns into a side column or a centred box on a wide window stops being a sheet there: no grabber, no swipe. That is measured; `enabled: () => boolean` decides it yourself.

## Options

| Option | Default | |
|---|---|---|
| `onClose(reason)` | | `swipe`, `grabber`, `backdrop`, `escape` or `back`. Hide the panel and `detach()`; scroll the page after that, not before. After a `swipe` the sheet has already slid away: skip an exit animation of your own. |
| `enabled()` | reaches the bottom, nearly full width | whether the panel is a sheet now |
| `backdrop` | the dialog's own | the element drawn behind the panel |
| `grabberLabel` | `Close` | the grabber is a button with this name; `''` makes it a bare handle, for a sheet with its own close button |
| `lock`, `inert`, `escape`, `back` | `true` | switch a part off when the host already does it; `lock` may be a function, asked again when the window changes (`inert` is off for a modal dialog, which does) |
| `reducedMotion()`, `tuning` | the system's; `SWIPE_DEFAULTS` | |

Place the grabber yourself with an empty `<div data-sheet-grabber></div>` in the panel (in React, render it and call `attachSheet` from a ref). Style it with `--sheetgrab-color`, `--sheetgrab-opacity` and `--sheetgrab-height`. A control with a vertical drag of its own keeps it if it is a slider, has `touch-action: none`, or carries `data-own-drag`.

The parts are exported too: `attachSwipe` (the gesture alone) and `lockPage`.

On iOS before 26.2 nothing tells the package that `location.href = …` has begun, so an action that leaves the page that way should do it without closing the sheet first.

## Back in Safari and Firefox

There an open sheet holds one history entry, a step. A step is not a place, and nobody is left standing on one:

- **Back** closes the open sheet. With no sheet to close it goes on, over every step left behind, to where the page had come from.
- **Forward** onto a step left behind goes on to the page that was opened over it, or stays where it was when there is none. (Another document opened from a sheet takes a second press.)
- **The scroll** stays put when a sheet closes under a page that stays. On the way back from another page it is left to the browser, or to your router.

So an action in a sheet may close it and call `history.back()`, or push a page, in either order.

## Check your sheets

In a Playwright test with a touch screen (`hasTouch`, `isMobile`), try a sheet as a person does. It works on any sheet, not only one made with this package:

```js
import { checkSheet } from 'sheetgrab/testing';

expect(await checkSheet(page, { sheet: '.my-sheet', open: () => page.getByRole('button', { name: 'More' }).tap() })).toEqual([]);
// ["a swipe down from the grabber did not close it", "a drag on the backdrop: the page behind moved from 120 to 0"]
```

And fail a build on a grabber drawn by hand, where nothing says that a swipe works:

```sh
npx sheetgrab check src
```

Keep one with a comment on its line or the line above: `grabber-ok: <why>`. In a unit test, `drawnGrabbers(source)` from `sheetgrab/check` does the same on a string. It reads text, so it misses a bar whose classes are split over several strings, whose rule holds other rules, or that only its parent's stylesheet centres.

## Development

`npm test` runs the unit tests; `npm --prefix e2e install && npm run e2e` runs the browser ones (Chromium's own touch input, WebKit, Firefox) over the built package.

Contributions come in under the MIT licence, with a `Signed-off-by` line (the [Developer Certificate of Origin](https://developercertificate.org/)).

MIT.
