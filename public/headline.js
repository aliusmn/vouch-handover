// A full stop after an initial or a title does not end a sentence.
const SENTENCE_END = /(?<!\b(?:\p{Lu}|Mr|Mrs|Ms|Dr|No))[.!?]["'”’)]*\s+(?=\S)|[。！？](?=\S)/u;

/** Splits off the first sentence, so it can stand out. Together the parts are the whole text. */
export function splitHeadline(text) {
  const end = SENTENCE_END.exec(text);
  if (end === null) return { headline: text, rest: '' };
  const position = end.index + end[0].length;
  return { headline: text.slice(0, position).trimEnd(), rest: text.slice(position) };
}
