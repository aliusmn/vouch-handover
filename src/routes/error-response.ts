import { ModelFailedError, ModelTimeoutError, NoValidEntriesError } from '../services/errors.js';

// The message is shown to the caller.
export class InvalidRequestError extends Error {
  override name = 'InvalidRequestError';
}

export class RateLimitError extends Error {
  override name = 'RateLimitError';

  constructor(readonly retryAfterSeconds: number) {
    super('Too many requests.');
  }
}

interface ErrorDescription {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
}

export interface ErrorResponse {
  status: number;
  body: { error: { code: string; message: string; retryable: boolean; requestId: string } };
}

export const NOT_FOUND: ErrorDescription = {
  status: 404,
  code: 'not_found',
  message: 'This address does not exist.',
  retryable: false,
};

export function toErrorResponse(
  error: unknown,
  { requestId, maxRequestBytes }: { requestId: string; maxRequestBytes: number },
): ErrorResponse {
  return withRequestId(describeError(error, maxRequestBytes), requestId);
}

export function errorCodeOf(error: unknown): string {
  // The limit only appears in a message, not in the code.
  return describeError(error, 0).code;
}

export function withRequestId(
  { status, ...description }: ErrorDescription,
  requestId: string,
): ErrorResponse {
  return { status, body: { error: { ...description, requestId } } };
}

// Never uses the message of an unknown error, because it may hold a key or log text.
function describeError(error: unknown, maxRequestBytes: number): ErrorDescription {
  if (error instanceof InvalidRequestError) return invalidRequest(error.message);
  if (error instanceof RateLimitError) {
    const seconds = error.retryAfterSeconds;
    return {
      status: 429,
      code: 'rate_limited',
      message: `Too many requests. Please try again in ${String(seconds)} ${seconds === 1 ? 'second' : 'seconds'}.`,
      retryable: true,
    };
  }
  if (error instanceof ModelTimeoutError) {
    return {
      status: 504,
      code: 'model_timeout',
      message: 'The handover took too long to generate. Please try again.',
      retryable: true,
    };
  }
  if (error instanceof ModelFailedError) {
    return {
      status: 502,
      code: 'model_failed',
      message: 'The handover could not be generated. Please try again.',
      retryable: true,
    };
  }
  if (error instanceof NoValidEntriesError) {
    return {
      status: 502,
      code: 'no_valid_entries',
      message: 'No log entry could be processed reliably, so there is no handover. Please try again.',
      retryable: true,
    };
  }

  switch (statusCodeOf(error)) {
    case 400:
      return invalidRequest('The request body is not valid JSON.');
    case 413:
      return {
        status: 413,
        code: 'request_too_large',
        message: `The request is too large. The limit is ${String(maxRequestBytes / (1024 * 1024))} MB.`,
        retryable: false,
      };
    case 415:
      return {
        status: 415,
        code: 'unsupported_media_type',
        message: 'Send JSON, with the header Content-Type: application/json.',
        retryable: false,
      };
    default:
      return {
        status: 500,
        code: 'internal_error',
        message: 'Something went wrong on the server.',
        retryable: false,
      };
  }
}

function invalidRequest(message: string): ErrorDescription {
  return { status: 400, code: 'invalid_request', message, retryable: false };
}

// Fastify puts the status on the errors it raises while reading a request.
function statusCodeOf(error: unknown): number | null {
  const isFastifyError =
    error instanceof Error && 'code' in error && String(error.code).startsWith('FST_');
  return isFastifyError && 'statusCode' in error ? Number(error.statusCode) : null;
}

const STACK_LINES = 8;

// What is safe to log about an error. Our own messages are. The message of an unexpected error is
// not, because it may hold a key or log text, so only its type and place in the code are used.
export function describeForLog(error: unknown): Record<string, unknown> {
  if (error instanceof InvalidRequestError) return { reason: error.message };
  if (!(error instanceof Error) || errorCodeOf(error) !== 'internal_error') return {};
  const places = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  return {
    errorType: error.name,
    stack: places.slice(0, STACK_LINES).map((line) => line.trim()),
  };
}
