import { assembleHandover, type ItemDecision } from '../domain/assemble-handover.js';
import { applyCorrections, listCorrections } from '../domain/correct-extraction.js';
import { normalizeEntries, type LogEntry, type Timeline } from '../domain/normalize-entries.js';
import {
  validateExtraction,
  type EntryFailure,
  type ValidatedExtraction,
} from '../domain/validate-extraction.js';
import { parseExtraction, type Extraction } from '../schemas/extraction.js';
import type { HandoverRequest } from '../schemas/handover-request.js';
import type { HandoverResponse } from '../schemas/handover-response.js';
import { ModelFailedError, ModelTimeoutError, NoValidEntriesError } from './errors.js';
import type { ExtractionInput, ExtractionModel } from './extraction-model.js';
import type { HandoverCache } from './handover-cache.js';

const MAX_ATTEMPTS = 2;

export interface GenerateOptions {
  model: ExtractionModel;
  // For all model calls of one request together.
  timeoutMs: number;
  cache?: HandoverCache;
}

export interface GeneratedHandover {
  handover: HandoverResponse;
  decisions: ItemDecision[];
  counts: Timeline['counts'] & { failedValidation: number };
  failures: EntryFailure[];
  cacheHit: boolean;
}

// Asks the model and checks the shape of its answer. Throws when there is no usable answer.
type Ask = (input: Omit<ExtractionInput, 'signal'>) => Promise<Extraction>;

export async function generateHandover(
  request: HandoverRequest,
  { cache, ...options }: GenerateOptions,
): Promise<GeneratedHandover> {
  const generate = () => generateWithModel(request, options);
  return cache ? cache.getOrGenerate(request, generate) : generate();
}

async function generateWithModel(
  request: HandoverRequest,
  { model, timeoutMs }: Omit<GenerateOptions, 'cache'>,
): Promise<GeneratedHandover> {
  const timeline = normalizeEntries(request);
  const validated =
    timeline.entries.length === 0
      ? validateExtraction({ entries: [], links: [] }, [])
      : await withTimeLimit(model, timeoutMs, (ask) => extractFacts(timeline.entries, ask));

  return {
    ...assembleHandover({ request, timeline, validated }),
    counts: { ...timeline.counts, failedValidation: validated.failures.length },
    failures: validated.failures,
    cacheHit: false,
  };
}

async function extractFacts(entries: LogEntry[], ask: Ask): Promise<ValidatedExtraction> {
  const first = await askWithRetry(entries, ask);
  const validated = validateExtraction(first, entries);
  const corrections = listCorrections(validated);
  if (corrections.length === 0) return validated;

  let second: Extraction;
  try {
    second = await ask({ entries, corrections });
  } catch (error) {
    // The correction is optional: what the first answer proved is still good.
    return requireFacts(validated, error);
  }
  return requireFacts(validateExtraction(applyCorrections(first, second, validated), entries));
}

async function askWithRetry(entries: LogEntry[], ask: Ask): Promise<Extraction> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await ask({ entries, corrections: [] });
    } catch (error) {
      if (error instanceof ModelTimeoutError) throw error;
      lastError = error;
    }
  }
  throw new ModelFailedError('The model gave no usable answer.', { cause: lastError });
}

// A handover made only of unprocessed entries would look like a result, but it is a failure.
function requireFacts(validated: ValidatedExtraction, cause?: unknown): ValidatedExtraction {
  if (validated.reports.length === 0 && validated.failures.length > 0) {
    throw new NoValidEntriesError('No entry could be validated.', { cause });
  }
  return validated;
}

async function withTimeLimit<Result>(
  model: ExtractionModel,
  timeoutMs: number,
  run: (ask: Ask) => Promise<Result>,
): Promise<Result> {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => {
    controller.abort(new ModelTimeoutError('The model took too long.'));
  }, timeoutMs);

  const ask: Ask = async (input) => {
    const output = await stopWaitingOnAbort(model.extract({ ...input, signal }), signal);
    const parsed = parseExtraction(output);
    if (!parsed.ok) throw new Error(`The answer has the wrong shape: ${parsed.reason}`);
    return parsed.value;
  };

  try {
    return await run(ask);
  } finally {
    clearTimeout(timer);
  }
}

// A model that ignores the signal must not keep the caller waiting.
function stopWaitingOnAbort<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason as Error);
    };
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}
