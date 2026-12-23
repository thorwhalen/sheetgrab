import { describe, expect, it } from 'vitest';
import { drawnGrabbers } from '../src/check.js';

const lines = (s: string): number[] => drawnGrabbers(s).map((g) => g.line);

describe('grabbers drawn by hand', () => {
  it.each([
    ['a pseudo-element', `.sheet::before { content: ''; display: block; width: 36px; height: 4px; border-radius: 2px; margin: 0 auto 4px; }`],
    ['centred by its position', `.x i { position: absolute; left: 50%; width: 3rem; height: .3rem; border-radius: 9px }`],
    ['named, in a flex column', `.sheet-handle { width: 40px; height: 5px; border-radius: 3px; }`],
    ['utility classes', `<div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />`],
    ['utility classes with sizes in brackets', `const c = 'mx-auto h-[5px] w-[36px] rounded-full';`],
  ])('%s', (_what, source) => expect(lines(source)).toEqual([1]));

  it.each([
    ['a progress bar', `.bar { width: 100%; height: 4px; border-radius: 2px; margin: 0 auto; }`],
    ['a dot', `.dot { width: 8px; height: 8px; border-radius: 50%; margin: 0 auto; }`],
    ['a rule that is not centred or named', `.tick { width: 30px; height: 4px; border-radius: 2px; }`],
    ['a wide centred line of utility classes', `"mx-auto h-1 w-full rounded-full"`],
    ['one that is kept, with its reason', `/* grabber-ok: a picture of a phone */\n.pill { width: 36px; height: 4px; border-radius: 2px; }`],
  ])('not %s', (_what, source) => expect(lines(source)).toEqual([]));

  it('says the line, inside a media query too', () => {
    expect(lines(`a { color: red }\n@media (max-width: 9px) {\n  /* it goes back there */\n  .s::before { width: 36px; height: 4px; border-radius: 2px; margin: 0 auto; }\n}`)).toEqual([4]);
  });
});
