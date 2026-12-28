import type { LogEntry } from './normalize-entries.js';

const NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const FULL_HOUR = /(\d):00\b/g;
const WORD = /(?<![\p{L}\p{N}])\p{Script=Latin}+(?:['’-]\p{Script=Latin}+)*/gu;
// Runs of letters in any other script, such as Chinese.
const OTHER_SCRIPT = /(?:(?!\p{Script=Latin})[\p{L}\p{M}])+/gu;
// These go stale: "tomorrow" is wrong when the item is shown again on a later morning.
const RELATIVE_DAY =
  /\b(?:today|tonight|tomorrow|yesterday|(?:this|last|next)\s+(?:morning|afternoon|evening|night|week|month))\b/gi;

const SENTENCE_START = /(?:^|[.!?:]["'”’)\]]*\s+)["'“‘([]*$/;
const ABBREVIATION = /\b(?:Mr|Mrs|Ms|Dr|\p{Lu})\.\s+$/u;
// Often written with a capital, and never a name. The number after "Room" is still checked.
const ORDINARY_WORDS = new Set(['i', 'ok', 'room', 'rooms', 'guest', 'guests']);

// Lists the numbers, names and relative days in a draft that its entry does not support.
// It cannot tell whether a supported detail is used with the right meaning.
export function findUnsupportedDetails(
  writtenDraft: string,
  entry: LogEntry,
  knownGuests: string[],
): string[] {
  const draft = toPlainCharacters(writtenDraft);
  const source = toPlainCharacters([entry.text, entry.room, entry.guest].join('\n'));
  return [
    ...new Set([
      ...findUnsupportedNumbers(draft, source),
      ...findUnsupportedNames(draft, source, knownGuests),
      ...(draft.match(OTHER_SCRIPT) ?? []).filter((text) => !source.includes(text)),
      ...(draft.match(RELATIVE_DAY) ?? []),
    ]),
  ];
}

// Turns variants such as full-width digits into the ordinary characters.
function toPlainCharacters(text: string): string {
  return text.normalize('NFKC');
}

function findUnsupportedNumbers(draft: string, source: string): string[] {
  // "204,207" may be two rooms or one amount, so a source number counts whole and in parts.
  const known = new Set(
    (source.match(NUMBER) ?? []).flatMap((number) => [
      toNumber(number),
      ...number.split(/[,.]/).map(Number),
    ]),
  );
  const isKnown = (number: string) =>
    known.has(toNumber(number)) || number.split(',').every((part) => known.has(Number(part)));

  return (draft.replace(FULL_HOUR, '$1').match(NUMBER) ?? []).filter((number) => !isKnown(number));
}

function toNumber(written: string): number {
  return Number(written.replaceAll(',', ''));
}

function findUnsupportedNames(draft: string, source: string, knownGuests: string[]): string[] {
  const known = wordsOf(source);
  const guestWords = wordsOf(knownGuests.join('\n'));

  return [...draft.matchAll(WORD)]
    .filter(({ 0: written, index }) => {
      const word = normalizeWord(written);
      const isCapitalised = /^\p{Lu}/u.test(written);
      if (!isCapitalised || known.has(word) || ORDINARY_WORDS.has(word)) return false;
      // Any word may start a sentence with a capital, so there only guest names are suspicious.
      return !startsSentence(draft.slice(0, index)) || guestWords.has(word);
    })
    .map(([written]) => written);
}

function startsSentence(textBefore: string): boolean {
  return SENTENCE_START.test(textBefore) && !ABBREVIATION.test(textBefore);
}

function wordsOf(text: string): Set<string> {
  const words = text.match(WORD) ?? [];
  return new Set(words.flatMap((word) => [word, ...word.split('-')]).map(normalizeWord));
}

// Makes "Kumar's" match "Kumar", and "Wi-Fi" match "wifi".
function normalizeWord(word: string): string {
  return word.replace(/['’]s$/i, '').replace(/['’-]/g, '').toLowerCase();
}
