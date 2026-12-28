// No handover could be generated. Each kind gets its own answer to the caller.
export class ModelFailedError extends Error {
  override name = 'ModelFailedError';
}

export class ModelTimeoutError extends Error {
  override name = 'ModelTimeoutError';
}

export class NoValidEntriesError extends Error {
  override name = 'NoValidEntriesError';
}

// One call to a provider failed. The message is written by our own adapter and is safe to log.
// Any other error may repeat a key or log text.
export class ModelCallError extends Error {
  override name = 'ModelCallError';
}
