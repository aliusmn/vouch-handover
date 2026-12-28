import { createHash } from 'node:crypto';
import type { HandoverRequest } from '../schemas/handover-request.js';
import type { GeneratedHandover } from './generate-handover.js';

export interface HandoverCacheOptions {
  maxResults: number;
  // Everything besides the request that can change the result: provider, model and prompt version.
  modelIdentity: string;
}

// Keeps finished handovers in memory. A result is stored as a promise, so identical requests that
// arrive while the first is still running share its work.
export class HandoverCache {
  readonly #options: HandoverCacheOptions;
  // A Map remembers the order of insertion. The first entry was not used for the longest time.
  readonly #results = new Map<string, Promise<GeneratedHandover>>();

  constructor(options: HandoverCacheOptions) {
    this.#options = options;
  }

  async getOrGenerate(
    request: HandoverRequest,
    generate: () => Promise<GeneratedHandover>,
  ): Promise<GeneratedHandover> {
    const key = this.keyFor(request);
    const known = this.#results.get(key);
    if (known) {
      this.#store(key, known);
      return { ...(await known), cacheHit: true };
    }

    const pending = generate();
    this.#store(key, pending);
    try {
      const result = await pending;
      if (needsReview(result)) this.#remove(key, pending);
      return result;
    } catch (error) {
      this.#remove(key, pending);
      throw error;
    }
  }

  // Covers the whole request, so two hotels can never share a result.
  keyFor(request: HandoverRequest): string {
    return createHash('sha256')
      .update(JSON.stringify([this.#options.modelIdentity, request]))
      .digest('hex');
  }

  #store(key: string, result: Promise<GeneratedHandover>): void {
    this.#results.delete(key);
    this.#results.set(key, result);
    const [leastRecentlyUsed] = this.#results.keys();
    if (this.#results.size > this.#options.maxResults && leastRecentlyUsed !== undefined) {
      this.#results.delete(leastRecentlyUsed);
    }
  }

  // Another request may have stored a newer result under the same key.
  #remove(key: string, result: Promise<GeneratedHandover>): void {
    if (this.#results.get(key) === result) this.#results.delete(key);
  }
}

function needsReview({ handover }: GeneratedHandover): boolean {
  return handover.items.some(({ flags }) => flags.some(({ code }) => code === 'needs_review'));
}
