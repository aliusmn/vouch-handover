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
