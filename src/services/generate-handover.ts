import { assembleHandover, type ItemDecision } from '../domain/assemble-handover.js';
import { applyCorrections, listCorrections, type Correction } from '../domain/correct-extraction.js';
import { normalizeEntries, type LogEntry, type Timeline } from '../domain/normalize-entries.js';
import {
  validateExtraction,
  type EntryFailure,
  type ValidatedExtraction,
} from '../domain/validate-extraction.js';
import { parseExtraction, type Extraction } from '../schemas/extraction.js';
import type { HandoverRequest } from '../schemas/handover-request.js';
import type { HandoverResponse } from '../schemas/handover-response.js';
import {
  ModelCallError,
  ModelFailedError,
  ModelTimeoutError,
  NoValidEntriesError,
} from './errors.js';
import type { ExtractionInput, ExtractionModel } from './extraction-model.js';
import type { HandoverCache } from './handover-cache.js';

type Purpose = 'first' | 'retry' | 'correction';

const ATTEMPTS: Purpose[] = ['first', 'retry'];

// One call to the model, described for the logs. Contains no log or model text.
export interface ModelCall {
  purpose: Purpose;
  result: 'ok' | 'failed' | 'wrong_shape' | 'timed_out';
  durationMs: number;
  detail?: string;
  corrections?: Pick<Correction, 'entryId' | 'reason'>[];
}

export interface GenerateOptions {
  model: ExtractionModel;
  // For all model calls of one request together.
  timeoutMs: number;
  cache?: HandoverCache;
  // Told about every model call, also when the handover fails in the end.
  onModelCall?: (call: ModelCall) => void;
}

export interface GeneratedHandover {
  handover: HandoverResponse;
  decisions: ItemDecision[];
  counts: Timeline['counts'] & { failedValidation: number };
  failures: EntryFailure[];
  cacheHit: boolean;
}

// Asks the model and checks the shape of its answer. Throws when there is no usable answer.
type Ask = (purpose: Purpose, input: Omit<ExtractionInput, 'signal'>) => Promise<Extraction>;

class WrongShapeError extends Error {}

export async function generateHandover(
  request: HandoverRequest,
  { cache, ...options }: GenerateOptions,
): Promise<GeneratedHandover> {
  const generate = () => generateWithModel(request, options);
  return cache ? cache.getOrGenerate(request, generate) : generate();
}

async function generateWithModel(
  request: HandoverRequest,
  options: Omit<GenerateOptions, 'cache'>,
): Promise<GeneratedHandover> {
  const timeline = normalizeEntries(request);
  const validated =
    timeline.entries.length === 0
      ? validateExtraction({ entries: [], links: [] }, [])
      : await withTimeLimit(options, (ask) => extractFacts(timeline.entries, ask));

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
    second = await ask('correction', { entries, corrections });
  } catch (error) {
    // The correction is optional: what the first answer proved is still good.
    return requireFacts(validated, error);
  }
  return requireFacts(validateExtraction(applyCorrections(first, second, validated), entries));
}

async function askWithRetry(entries: LogEntry[], ask: Ask): Promise<Extraction> {
  let lastError: unknown;
  for (const purpose of ATTEMPTS) {
    try {
      return await ask(purpose, { entries, corrections: [] });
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
  { model, timeoutMs, onModelCall }: Omit<GenerateOptions, 'cache'>,
  run: (ask: Ask) => Promise<Result>,
): Promise<Result> {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => {
    controller.abort(new ModelTimeoutError('The model took too long.'));
  }, timeoutMs);

  const ask: Ask = async (purpose, input) => {
    const started = Date.now();
    const report = (outcome: Pick<ModelCall, 'result' | 'detail'>) => {
      const corrections = input.corrections.map(({ entryId, reason }) => ({ entryId, reason }));
      onModelCall?.({
        purpose,
        ...outcome,
        durationMs: Date.now() - started,
        ...(corrections.length > 0 ? { corrections } : {}),
      });
    };
    try {
      const output = await stopWaitingOnAbort(model.extract({ ...input, signal }), signal);
      const parsed = parseExtraction(output);
      if (!parsed.ok) throw new WrongShapeError(parsed.reason);
      report({ result: 'ok' });
      return parsed.value;
    } catch (error) {
      report(describeCallError(error));
      throw error;
    }
  };

  try {
    return await run(ask);
  } finally {
    clearTimeout(timer);
  }
}

function describeCallError(error: unknown): Pick<ModelCall, 'result' | 'detail'> {
  if (error instanceof ModelTimeoutError) return { result: 'timed_out' };
  if (error instanceof WrongShapeError) return { result: 'wrong_shape', detail: error.message };
  // Only messages that are known to be safe are passed on.
  return error instanceof ModelCallError
    ? { result: 'failed', detail: error.message }
    : { result: 'failed' };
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
