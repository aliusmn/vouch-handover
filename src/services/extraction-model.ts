import type { Correction } from '../domain/correct-extraction.js';
import type { LogEntry } from '../domain/normalize-entries.js';

export interface ExtractionInput {
  // Everything up to the cutoff, in timeline order.
  entries: LogEntry[];
  // Empty on a first attempt. Otherwise only these entries should be answered; the others are
  // there so the model can link to them.
  corrections: Correction[];
  signal: AbortSignal;
}

export interface ExtractionModel {
  // Returns the parsed JSON as it came from the model. The service checks it.
  extract(input: ExtractionInput): Promise<unknown>;
}
