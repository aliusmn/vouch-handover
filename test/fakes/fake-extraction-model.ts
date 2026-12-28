import type { ExtractionInput, ExtractionModel } from '../../src/services/extraction-model.js';

type Answer = (input: ExtractionInput) => unknown;

// Gives the prepared answers in order, and remembers what it was asked.
export class FakeExtractionModel implements ExtractionModel {
  readonly calls: ExtractionInput[] = [];
  readonly #answers: Answer[];

  constructor(...answers: Answer[]) {
    this.#answers = answers;
  }

  async extract(input: ExtractionInput): Promise<unknown> {
    const answer = this.#answers[this.calls.length];
    this.calls.push(input);
    if (!answer) throw new Error('The fake model was called more often than expected');
    return Promise.resolve(answer(input));
  }
}

export const fails = (): never => {
  throw new Error('Provider unavailable');
};
export const neverAnswers = (): Promise<never> => new Promise(() => undefined);
