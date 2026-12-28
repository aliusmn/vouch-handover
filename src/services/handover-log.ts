import type { HandoverRequest } from '../schemas/handover-request.js';
import type { GeneratedHandover, ModelCall } from './generate-handover.js';

export interface ModelInfo {
  provider: string;
  model: string;
  promptVersion: string;
}

interface HandoverAttempt {
  request: HandoverRequest;
  modelInfo: ModelInfo | undefined;
  modelCalls: ModelCall[];
  durationMs: number;
}

// Everything needed to explain a handover later. It holds IDs, codes and counts, and never a guest
// name, log text or model text.
export function describeSuccess(
  attempt: HandoverAttempt,
  { decisions, counts, failures, cacheHit }: GeneratedHandover,
): Record<string, unknown> {
  return { ...describeAttempt(attempt), cacheHit, counts, failures, items: decisions };
}

export function describeFailure(attempt: HandoverAttempt, code: string): Record<string, unknown> {
  return { ...describeAttempt(attempt), code };
}

function describeAttempt({ request, modelInfo, modelCalls, durationMs }: HandoverAttempt) {
  return {
    hotelId: request.hotel.id,
    morningDate: request.morningDate,
    ...modelInfo,
    durationMs,
    modelCalls,
  };
}
