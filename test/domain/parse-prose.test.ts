import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseNightHeading, parseProse } from '../../src/domain/parse-prose.js';

const MORNING = '2026-03-12';

describe('parseNightHeading', () => {
  it.each([
    ['two dates: the last is the morning', '## Night of Tue 10 Mar → morning Wed 11 Mar', '2026-03-11'],
    ['one "night of" date: the next day', '## Night of 10 March 2026', '2026-03-11'],
    ['one "morning" date: that day', '## Shift ending on the morning of 11 March', '2026-03-11'],
    ['an ISO date', '## Night of 2026-03-10', '2026-03-11'],
    ['month before day', '## Night of March 10th, 2026', '2026-03-11'],
    ['a short range', '## Night of 10-11 March', '2026-03-11'],
    ['clock times beside the dates', '## Shift 10 Mar 23:00 to 11 Mar 07:00', '2026-03-11'],
    ['a clock time joined to a date by a dash', '## Shift 10 Mar 23:00 - 11 Mar 07:00', '2026-03-11'],
    ['only a date: the night starting then', '## 10 March 2026', '2026-03-11'],
    ['notes after the date', '# Night of 10 Mar (relief cover, system down)', '2026-03-11'],
    ['no markdown marker', 'Night of Tue 10 March', '2026-03-11'],
    ['a range written with "to"', '## Night 10th to 11th March', '2026-03-11'],
    ['a clock time before "to"', '## Shift 10 Mar 23:00 to 11 March 07:00', '2026-03-11'],
    ['"the 10th of March"', '## Night of the 10th of March', '2026-03-11'],
    ['bold text', '**Night of 10 March**', '2026-03-11'],
    ['text in underscores', '_Night of 10 March_', '2026-03-11'],
    ['am and pm times', '## 11pm 10 March - 7am 11 March', '2026-03-11'],
    ['no space after the marker', '##Night of 10 March', '2026-03-11'],
    ['a handover title with a date', '## Handover 10 March', '2026-03-11'],
  ])('reads %s', (_name, line, nightEnding) => {
    expect(parseNightHeading(line, MORNING)).toEqual({ nightEnding });
  });

  it.each([
    ['31 December to 1 January', '## Night of 31 Dec → 1 Jan', '2027-01-01', '2027-01-01'],
    ['one December date seen in January', '## Night of 30 Dec', '2027-01-02', '2026-12-31'],
    ['a January date seen in December', '## Night of 2 Jan', '2026-12-30', '2027-01-03'],
    ['a year given on one date only', '## Night of 10 Mar → 11 Mar 2024', MORNING, '2024-03-11'],
  ])('works out a missing year: %s', (_name, line, morningDate, nightEnding) => {
    expect(parseNightHeading(line, morningDate)).toEqual({ nightEnding });
  });

  it.each([
    ['no date', '## Night of the big storm'],
    ['an impossible date', '## Night of 31 February 2026'],
    ['two dates that are not one night', '## Night of 10 Mar → morning 14 Mar'],
    ['an ambiguous numeric date', '## Night of 03/04'],
    ['only a numeric date', '## 10/03'],
    ['a Chinese date', '## 3月10日 夜班'],
    ['only a weekday', '## Tuesday night'],
  ])('is a night with an unknown date when it has %s', (_name, line) => {
    expect(parseNightHeading(line, MORNING)).toEqual({ nightEnding: null });
  });

  it.each([
    ['ordinary text', 'Pretty quiet overall.'],
    ['a sentence that starts like a heading', 'Night of 10 March was quiet, nothing to report.'],
    ['a heading about something else', '## Maintenance'],
    ['a heading that mentions a date', '## Boiler service booked for 20 March'],
    ['a room number after a hash', '#5 has no hot water'],
    ['a heading with no words', '## !!'],
  ])('is not a night heading: %s', (_name, line) => {
    expect(parseNightHeading(line, MORNING)).toBeNull();
  });
});

describe('parseProse', () => {
  const parse = (...lines: string[]) => parseProse(lines.join('\n'), MORNING);
  const texts = (...lines: string[]) => parse(...lines).entries.map(({ text }) => text);

  describe('with the supplied night log', () => {
    const log = readFileSync('data/night-logs.md', 'utf8');
    const { entries, introduction } = parseProse(log, '2026-05-30');

    it('makes one entry per bullet and paragraph, in order', () => {
      expect(entries.map(({ text }) => text.slice(0, 12))).toEqual([
        'Hi all, cove',
        'Pretty quiet',
        'Few things t',
        'Room 112 air',
        'The leak in ',
        '312 那个 no-sh',
        'Someone call',
        '309 — the gu',
        'Did my round',
        '208 房的客人刚才下来',
        "That's it fr",
      ]);
    });

    it('dates every entry to the morning the night ended', () => {
      expect(new Set(entries.map(({ nightEnding }) => nightEnding))).toEqual(new Set(['2026-05-28']));
    });

    it('copies every entry exactly, including Chinese', () => {
      for (const { text } of entries) expect(log).toContain(text);
      expect(entries[9]?.text).toBe(
        '208 房的客人刚才下来说房间的保险箱打不开了，他的护照和一些现金锁在里面，明天一早要退房赶飞机。试过重设密码也不行，要尽快找维修或保险箱公司来开，不然他走不了。',
      );
    });

    it('returns the file introduction separately', () => {
      expect(introduction).toHaveLength(1);
      expect(introduction[0]).toMatch(/^Some nights the front-desk system is down/);
      expect(log).toContain(introduction[0]);
    });

    it('gives readable, unique IDs that stay the same', () => {
      const ids = entries.map(({ id }) => id);

      expect(ids[0]).toBe('prose_2026-05-28_1');
      expect(ids[10]).toBe('prose_2026-05-28_11');
      expect(parseProse(log, '2026-05-30').entries.map(({ id }) => id)).toEqual(ids);
    });
  });

  it('assigns entries to the right night when there are several', () => {
    const { entries } = parse(
      '## Night of 9 March',
      '- Lift stuck.',
      '',
      '## Night of 10 March',
      '- Lift fixed.',
    );

    expect(entries).toEqual([
      { id: 'prose_2026-03-10_1', text: 'Lift stuck.', nightEnding: '2026-03-10' },
      { id: 'prose_2026-03-11_1', text: 'Lift fixed.', nightEnding: '2026-03-11' },
    ]);
  });

  it('keeps IDs unique when the same night has two headings', () => {
    const { entries } = parse('## Night of 9 March', '- One.', '## Night of 9 March', '- Two.');

    expect(entries.map(({ id }) => id)).toEqual(['prose_2026-03-10_1', 'prose_2026-03-10_2']);
  });

  it('keeps wrapped lines and nested bullets in one entry', () => {
    expect(
      texts('## Night of 9 March', '- Room 12:', '  tap drips', '  - bucket placed', '- Room 14 fine.'),
    ).toEqual(['Room 12:\n  tap drips\n  - bucket placed', 'Room 14 fine.']);
  });

  it('splits bullets that follow a paragraph without a blank line', () => {
    expect(texts('## Night of 9 March', 'To pass on:', '* One.', '• Two.', '1. Three.')).toEqual([
      'To pass on:',
      'One.',
      'Two.',
      'Three.',
    ]);
  });

  it('does not mistake a room number for a list number', () => {
    expect(texts('## Night of 9 March', '312. No answer at the door.')).toEqual([
      '312. No answer at the door.',
    ]);
  });

  it('copies wrapped text exactly with Windows line endings', () => {
    const log = '## Night of 9 March\r\n\r\n- Room 12\r\n  tap drips\r\n\r\n- Done.\r\n';
    const { entries } = parseProse(log, MORNING);

    expect(entries.map(({ text }) => text)).toEqual(['Room 12\r\n  tap drips', 'Done.']);
    expect(entries[0]?.nightEnding).toBe('2026-03-10');
  });

  it('leaves HTML in the text unchanged', () => {
    expect(texts('## Night of 9 March', '- <img src=x onerror=alert(1)> & more')).toEqual([
      '<img src=x onerror=alert(1)> & more',
    ]);
  });

  it('understands a plain text heading without markdown', () => {
    expect(parse('Night of 9 March', '', 'Lift stuck.').entries).toEqual([
      { id: 'prose_2026-03-10_1', text: 'Lift stuck.', nightEnding: '2026-03-10' },
    ]);
  });

  describe('when the date is unknown', () => {
    it.each([
      ['there is no heading', ['Lift stuck.']],
      ['the heading has no readable date', ['## Night of the big storm', 'Lift stuck.']],
      ['the text comes before the first heading', ['Lift stuck.', '## Night of 9 March']],
    ])('keeps the entry undated because %s', (_name, lines) => {
      expect(parse(...lines).entries).toEqual([
        { id: 'prose_undated_1', text: 'Lift stuck.', nightEnding: null },
      ]);
    });
  });

  it('does not give the previous night\'s date to a night it cannot date', () => {
    expect(parse('## Night of 9 March', '- One.', '## 10/03', '- Two.').entries).toEqual([
      { id: 'prose_2026-03-10_1', text: 'One.', nightEnding: '2026-03-10' },
      { id: 'prose_undated_1', text: 'Two.', nightEnding: null },
    ]);
  });

  describe('never loses text silently', () => {
    it('keeps a heading that is not about a night as an entry of that night', () => {
      expect(parse('## Night of 9 March', '## URGENT: lift stuck').entries).toEqual([
        { id: 'prose_2026-03-10_1', text: 'URGENT: lift stuck', nightEnding: '2026-03-10' },
      ]);
    });

    it('keeps a block quote inside a night as an entry', () => {
      expect(texts('## Night of 9 March', '> Guest said: call me.')).toEqual([
        'Guest said: call me.',
      ]);
    });

    it('treats a block quote as an entry when the text has no night heading at all', () => {
      const { entries, introduction } = parse('> Lift stuck.');

      expect(entries.map(({ text }) => text)).toEqual(['Lift stuck.']);
      expect(introduction).toEqual([]);
    });
  });

  it('skips the file title and dividing lines', () => {
    expect(parse('# Night logs', '---', '## Night of 9 March', '***', '- One.')).toEqual({
      entries: [{ id: 'prose_2026-03-10_1', text: 'One.', nightEnding: '2026-03-10' }],
      introduction: [],
    });
  });

  it('ignores an empty heading and keeps the date of the night', () => {
    expect(parse('## Night of 9 March', '##', '- One.').entries).toEqual([
      { id: 'prose_2026-03-10_1', text: 'One.', nightEnding: '2026-03-10' },
    ]);
  });

  it.each(['', '  \n\t\n'])('returns nothing for empty text: %j', (text) => {
    expect(parseProse(text, MORNING)).toEqual({ entries: [], introduction: [] });
  });
});
