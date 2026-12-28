import { MARKDOWN_HEADING, parseNightHeading, type NightHeading } from './night-heading.js';

export { parseNightHeading };

export interface ProseEntry {
  id: string;
  text: string;
  nightEnding: string | null;
}

export interface ParsedProse {
  entries: ProseEntry[];
  introduction: string[];
}

type BlockKind = 'paragraph' | 'bullet' | 'quote' | 'heading' | 'divider';

interface Block {
  kind: BlockKind;
  start: number;
  end: number;
  indent: number;
  lineCount: number;
}

interface PlacedText {
  text: string;
  nightEnding: string | null;
  isIntroduction: boolean;
}

// An empty line, an empty heading, or a line such as ---.
const DIVIDER = /^\s*(?:#+\s*|([-*_=])\s*(?:\1\s*){2,})?$/;
// At most two digits, so "312. No answer" stays a sentence about room 312.
const BULLET = /^(\s*)(?:[-*•]|\d{1,2}[.)])\s+/;
const QUOTE = /^\s*>\s?/;
const FILE_TITLE = /^\s*#\s/;

export function parseProse(text: string, morningDate: string): ParsedProse {
  const placed: PlacedText[] = [];
  let night: NightHeading | null = null;

  for (const { kind, start, end, lineCount } of groupLines(text)) {
    const excerpt = text.slice(start, end).trim();
    const canBeHeading = kind === 'heading' || (kind === 'paragraph' && lineCount === 1);
    const heading = canBeHeading ? parseNightHeading(excerpt, morningDate) : null;
    const isFileTitle = kind === 'heading' && !night && FILE_TITLE.test(excerpt);

    if (heading) {
      night = heading;
    } else if (!isFileTitle) {
      placed.push({
        text: kind === 'heading' ? excerpt.replace(MARKDOWN_HEADING, '') : excerpt,
        nightEnding: night?.nightEnding ?? null,
        isIntroduction: kind === 'quote' && !night,
      });
    }
  }

  return numberEntries(placed, night !== null);
}

// Groups lines into paragraphs, bullets, quotes and headings. Empty lines and dividers separate them.
function groupLines(text: string): Block[] {
  const blocks: Block[] = [];
  for (const { content, start } of splitLines(text)) {
    const next = startBlock(content, start);
    const current = blocks.at(-1);
    if (current && continuesBlock(current, next)) {
      current.end = next.end;
      current.lineCount += 1;
    } else {
      blocks.push(next);
    }
  }
  return blocks.filter(({ kind }) => kind !== 'divider');
}

function splitLines(text: string): { content: string; start: number }[] {
  return [...text.matchAll(/([^\r\n]*)(?:\r\n|\n|\r|$)/g)].map((match) => ({
    content: match[1] ?? '',
    start: match.index,
  }));
}

function startBlock(content: string, start: number): Block {
  const block = (kind: BlockKind, markerLength = 0, indent = 0): Block => ({
    kind,
    start: start + markerLength,
    end: start + content.length,
    indent,
    lineCount: 1,
  });

  if (DIVIDER.test(content)) return block('divider');
  if (MARKDOWN_HEADING.test(content)) return block('heading');
  const bullet = BULLET.exec(content);
  if (bullet) return block('bullet', bullet[0].length, bullet[1]?.length);
  const quote = QUOTE.exec(content);
  if (quote) return block('quote', quote[0].length);
  return block('paragraph');
}

function continuesBlock(current: Block, next: Block): boolean {
  if (current.kind === 'divider' || current.kind === 'heading') return false;
  if (next.kind === 'paragraph') return true;
  if (next.kind === 'quote') return current.kind === 'quote';
  // A bullet indented deeper than the open one is a detail of it.
  return next.kind === 'bullet' && current.kind === 'bullet' && next.indent > current.indent;
}

function numberEntries(placed: PlacedText[], hasNightHeading: boolean): ParsedProse {
  const introduction: string[] = [];
  const entries: ProseEntry[] = [];
  const counts = new Map<string, number>();

  for (const { text, nightEnding, isIntroduction } of placed) {
    // Without any night heading there is no introduction, only entries we cannot date.
    if (isIntroduction && hasNightHeading) {
      introduction.push(text);
      continue;
    }
    const label = nightEnding ?? 'undated';
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    entries.push({ id: `prose_${label}_${String(count)}`, text, nightEnding });
  }
  return { entries, introduction };
}
