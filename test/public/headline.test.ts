import { describe, expect, it } from 'vitest';

const { splitHeadline } = (await import(
  new URL('../../public/headline.js', import.meta.url).href
)) as { splitHeadline: (text: string) => { headline: string; rest: string } };

describe('splitHeadline', () => {
  it.each([
    ['two sentences', 'The tap in room 7 drips. The plumber was called.', 'The tap in room 7 drips.', 'The plumber was called.'],
    ['one sentence', 'The tap in room 7 drips.', 'The tap in room 7 drips.', ''],
    ['an initial', "The name 'J. Example' did not match. Entry was allowed.", "The name 'J. Example' did not match.", 'Entry was allowed.'],
    ['a title', 'The system shows Mr. Example as in-house. He may have left.', 'The system shows Mr. Example as in-house.', 'He may have left.'],
    ['an amount', 'A deposit of 100.50 is missing. Ask for it.', 'A deposit of 100.50 is missing.', 'Ask for it.'],
    ['Chinese', '保险箱打不开了。客人要退房。', '保险箱打不开了。', '客人要退房。'],
  ])('handles %s', (_name, text, headline, rest) => {
    expect(splitHeadline(text)).toEqual({ headline, rest });
  });

  it.each(['A. B. C.', 'No end', '', '  spaces.  Two of them. ', 'Log entry from 30 May: "Leaves soon. Pay."'])(
    'never loses or changes text: %j',
    (text) => {
      const { headline, rest } = splitHeadline(text);

      expect(`${headline}${rest}`.replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    },
  );
});
