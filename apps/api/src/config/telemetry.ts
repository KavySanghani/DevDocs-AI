import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import type { FastifyBaseLogger } from 'fastify';

export const operationContext = new AsyncLocalStorage<{ requestId?: string; jobId?: string; logger?: FastifyBaseLogger }>();
let workerLogger: FastifyBaseLogger | undefined;

export function configureWorkerLogging(level: string) {
  workerLogger = pino({ level });
}

type Metric = string | number | boolean | undefined;

export function event(operation: string, fields: Record<string, Metric>, level: 'info' | 'warn' | 'error' = 'info') {
  const context = operationContext.getStore();
  const logger = context?.logger ?? workerLogger;
  logger?.[level]({ operation, requestId: context?.requestId, jobId: context?.jobId, ...fields });
}

export function elapsed(start: number): number {
  return Math.round(performance.now() - start);
}

export function failureStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return undefined;
  const code = error.statusCode;
  return typeof code === 'number' && Number.isInteger(code) && code >= 400 && code < 600 ? code : undefined;
}

export function failureSummary(error: unknown): string {
  switch (failureStatus(error)) {
    case 429: return 'Rate limit exceeded. Retry after the provider recovers.';
    case 504: return 'Gateway Timeout. The upstream operation exceeded its time limit.';
    case 503: return 'Upstream service unavailable (503). Retry when the service is available.';
    case 400:
    case 422: return 'The source could not be processed. Check its format and content.';
    default: return 'Processing failed. Check the job stage and retry when the service is available.';
  }
}

/** Projects legacy persisted error strings onto public, constant descriptions. */
export function publicFailureSummary(value: string | null): string | null {
  if (!value) return null;
  if (/requires? OCR|no extractable text/i.test(value)) {
    return 'Scanned or image-only documents require OCR. Upload a searchable PDF or text instead.';
  }
  if (/rate limit/i.test(value)) return failureSummary({ statusCode: 429 });
  if (/timed out|timeout/i.test(value)) return failureSummary({ statusCode: 504 });
  if (/unavailable.*503|503.*unavailable/i.test(value)) return failureSummary({ statusCode: 503 });
  if (/invalid|malformed|format|extract/i.test(value)) return failureSummary({ statusCode: 422 });
  return failureSummary(undefined);
}
