import { elapsed, event, failureSummary, operationContext } from '../../config/telemetry.js';
import crypto from 'node:crypto';
import { Worker, type Job, UnrecoverableError } from 'bullmq';
import { query } from '@devdocs/db';
import { getRedisConnection } from './connection.js';
import { INGESTION_QUEUE_NAME, type IngestionJobData } from './ingestionQueue.js';
import {
  claimJobLease,
  renewJobLease,
  releaseJobFailure,
  getJobRecord,
  LeaseFencingError,
} from '../jobs/jobService.js';
import { ingestDocumentVersion } from '../ingestion/index.js';
import { IngestionError, type EmbeddingProvider } from '../ingestion/types.js';
import { getEnv } from '../../config/env.js';
import { processRepoImportJob, GitHubRateLimitError, type GitHubClient } from '../github/index.js';

let ingestionWorker: Worker<IngestionJobData> | null = null;

/**
 * Determines whether an error is transient (eligible for retry with backoff)
 * or permanent (immediate terminal failure without retrying).
 */
export function isTransientError(err: unknown): boolean {
  if (!err) return false;

  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code;
  const statusCode = (err as { statusCode?: number })?.statusCode;
  const isExplicitTransient = (err as { isTransient?: boolean })?.isTransient;

  if (isExplicitTransient === true) {
    return true;
  }

  // Rate limiting or 5xx server errors from providers
  if (statusCode === 429 || (statusCode && statusCode >= 500 && statusCode < 600)) {
    return true;
  }

  // Common network and connection errors
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN'
  ) {
    return true;
  }

  // String matching for provider timeouts / rate limits
  if (
    msg.toLowerCase().includes('rate limit') ||
    msg.toLowerCase().includes('timeout') ||
    msg.toLowerCase().includes('temporarily unavailable') ||
    msg.toLowerCase().includes('gateway')
  ) {
    return true;
  }

  // Permanent business, parsing, or validation errors
  return false;
}

/**
 * Calculates retry delay in milliseconds for rate-limited requests.
 * Uses GitHub reset epoch seconds when available, ensuring a bounded positive delay.
 */
export function calculateRateLimitDelay(
  resetEpochSeconds?: number | undefined,
  nowMs: number = Date.now(),
  minDelayMs: number = 1000,
  maxDelayMs: number = 3600000 // 1 hour cap
): number {
  if (typeof resetEpochSeconds !== 'number' || isNaN(resetEpochSeconds)) {
    return minDelayMs;
  }
  const resetMs = resetEpochSeconds * 1000;
  const diffMs = resetMs - nowMs;
  if (diffMs <= 0) {
    return minDelayMs;
  }
  return Math.min(Math.max(diffMs, minDelayMs), maxDelayMs);
}

/**
 * Custom backoff strategy for BullMQ Worker:
 * If error is a GitHubRateLimitError with a reset timestamp, returns delay until reset.
 * Otherwise, falls back to standard exponential backoff.
 */
export function rateLimitBackoffStrategy(
  attemptsMade: number,
  _type?: string,
  err?: Error
): number {
  const env = getEnv();
  const baseDelay = env.INGESTION_BACKOFF_MS ?? 1000;
  if (err instanceof GitHubRateLimitError && err.resetEpochSeconds) {
    return calculateRateLimitDelay(err.resetEpochSeconds, Date.now(), baseDelay);
  }
  return Math.round(Math.pow(2, Math.max(0, attemptsMade - 1)) * baseDelay);
}

export interface ProcessIngestionOptions {
  overrideProvider?: EmbeddingProvider | undefined;
  gitHubClient?: GitHubClient | undefined;
  workerId?: string | undefined;
  leaseDurationSeconds?: number | undefined;
  heartbeatIntervalMs?: number | undefined;
  skipHeartbeat?: boolean | undefined;
}

/**
 * Core processor for document ingestion jobs.
 * Used both by the BullMQ Worker and directly for outbox recovery / deterministic testing.
 * Enforces distributed lease ownership, periodic heartbeats, and fencing tokens to prevent split-brain overwrites.
 */
export async function processIngestionJobDirectly(
  data: IngestionJobData,
  optionsOrProvider?: EmbeddingProvider | ProcessIngestionOptions
): Promise<{ success: boolean; chunkCount: number; versionId: string }> {
  const options: ProcessIngestionOptions =
    optionsOrProvider && 'embedChunks' in optionsOrProvider
      ? { overrideProvider: optionsOrProvider as EmbeddingProvider }
      : ((optionsOrProvider as ProcessIngestionOptions) ?? {});

  const { jobId, documentId, versionId, organizationId } = data;
  const overrideProvider = options.overrideProvider;

  // 1. Load authoritative database state from PostgreSQL (never trust raw payload alone)
  const dbJob = await getJobRecord(jobId);
  if (!dbJob) {
    throw new UnrecoverableError(`Job ${jobId} does not exist in PostgreSQL jobs table.`);
  }

  if (dbJob.organization_id !== organizationId || dbJob.type !== data.type ||
      dbJob.payload.documentId !== documentId || dbJob.payload.versionId !== versionId) {
    throw new UnrecoverableError('Cross-tenant violation or queue payload does not match the durable job');
  }
  const config = dbJob.payload.config as IngestionJobData['config'];

  // Idempotency: if job is already marked 'ready' in PostgreSQL, skip duplicate processing
  if (dbJob.status === 'ready') {
    return {
      success: true,
      chunkCount: Number(dbJob.payload?.chunkCount ?? 0),
      versionId,
    };
  }

  // 2. Atomically claim or reclaim the lease with an incremented fencing token
  const workerId = options.workerId ?? `worker-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  const leaseSeconds = options.leaseDurationSeconds ?? 30;

  const claim = await claimJobLease({
    jobId,
    workerId,
    leaseDurationSeconds: leaseSeconds,
  });

  if (!claim.success) {
    if (claim.reason === 'already_ready') {
      return {
        success: true,
        chunkCount: Number(claim.job?.payload?.chunkCount ?? 0),
        versionId,
      };
    }
    throw new Error(`Cannot claim job ${jobId}: ${claim.reason}`);
  }

  const fencingToken = claim.fencingToken!;
  const currentAttempts = claim.job!.attempts;

  // 3. Start background lease heartbeat timer
  let isLeaseLost = false;
  let heartbeatTimer: NodeJS.Timeout | null = null;

  if (!options.skipHeartbeat) {
    const heartbeatMs = options.heartbeatIntervalMs ?? 5000;
    heartbeatTimer = setInterval(async () => {
      try {
        const renewed = await renewJobLease({
          jobId,
          workerId,
          fencingToken,
          leaseDurationSeconds: leaseSeconds,
        });
        if (!renewed) {
          isLeaseLost = true;
          if (heartbeatTimer) clearInterval(heartbeatTimer);
        }
      } catch {
        // Transient network issue connecting to database
      }
    }, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  let targetVerified = false;
  try {
    if (isLeaseLost) {
      throw new LeaseFencingError(`Worker lease was lost for job ${jobId}; aborting before chunk commit.`);
    }

    const target = await query(
      `SELECT 1 FROM documents d JOIN document_versions v ON v.document_id = d.id
       WHERE d.id = $1 AND d.organization_id = $2 AND v.id = $3`,
      [documentId, organizationId, versionId],
    );
    if (!target.rowCount) {
      throw new IngestionError('The durable job target is unavailable', 'validation', 400);
    }
    targetVerified = true;

    // 4. Run the ingestion pipeline (chunking + embeddings + vector storage)
    // SEC-10-02: Pass fencingContext ({ jobId, workerId, fencingToken }) so that chunk deletion,
    // chunk insertion, version status update ('ready'), job status update ('ready'), and monotonic
    // current_version_id activation are all executed in ONE single transaction under SELECT ... FOR UPDATE.
    let chunkCount = 0;
    if (data.type === 'repo_import') {
      const repoRes = await processRepoImportJob({ ...data, config }, {
        client: options.gitHubClient,
        overrideProvider,
        fencingContext: {
          jobId,
          workerId,
          fencingToken,
        },
      });
      chunkCount = repoRes.chunkCount;
    } else {
      const ingestRes = await ingestDocumentVersion({
        documentId,
        documentVersionId: versionId,
        organizationId,
        fencingContext: {
          jobId,
          workerId,
          fencingToken,
        },
        ...(config ? { config } : {}),
        ...(overrideProvider ? { provider: overrideProvider } : {}),
      });
      chunkCount = ingestRes.chunkCount;
    }

    return {
      success: true,
      chunkCount,
      versionId,
    };
  } catch (err) {
    if (err instanceof LeaseFencingError) {
      // SEC-10-01 / SEC-10-02:
      // The worker lost its lease or fencing ownership during persistence (or was superseded).
      // A stale worker that lost ownership MUST NOT touch jobs or document_versions.
      throw new UnrecoverableError(err.message);
    }

    const errorMsg = failureSummary(err);
    const failedStage = err instanceof IngestionError ? err.stage : data.type === 'repo_import' ? 'repository_import' : 'processing';
    event('ingestion.attempt', { outcome: 'failure', stage: failedStage, attempt: currentAttempts }, 'warn');
    const transient = isTransientError(err);

    if (transient && currentAttempts < claim.job!.max_attempts) {
      let retryDelayMs: number | undefined;
      if (err instanceof GitHubRateLimitError && err.resetEpochSeconds) {
        retryDelayMs = calculateRateLimitDelay(err.resetEpochSeconds);
      }
      // Mark as retrying with backoff details and release lease
      const rateLimitNote = retryDelayMs ? ` (retry in ${Math.round(retryDelayMs / 1000)}s)` : '';
      const released = await releaseJobFailure({
        jobId,
        workerId,
        fencingToken,
        newStatus: 'retrying',
        errorSummary: `[Attempt ${currentAttempts}/${claim.job!.max_attempts}] ${errorMsg}${rateLimitNote}`,
        stage: 'retry_backoff',
      });
      if (!released) {
        // Lost lease/fencing token before/during failure handling
        throw new UnrecoverableError(
          `Worker lost ownership or fencing token for job ${jobId} during retryable failure.`
        );
      }
      // Re-throw so BullMQ schedules exponential backoff retry
      if (err instanceof GitHubRateLimitError) throw new GitHubRateLimitError(errorMsg, err.resetEpochSeconds);
      throw new Error(errorMsg);
    } else {
      // Permanent error or attempts exhausted: record terminal failure in both jobs and document_versions
      // SEC-10-01: releaseJobFailure verifies workerId and fencingToken atomically,
      // and only updates document_versions if this worker STILL holds authoritative ownership
      // AND document_versions.status != 'ready'.
      const released = await releaseJobFailure({
        jobId,
        workerId,
        fencingToken,
        newStatus: 'failed',
        errorSummary: errorMsg,
        stage: 'failed',
        ...(targetVerified ? { documentVersionId: versionId } : {}),
      });

      if (!released) {
        // Worker was stale and lost ownership; do not touch anything else
        throw new UnrecoverableError(
          `Worker lost ownership or fencing token for job ${jobId}; suppressing failure update.`
        );
      }

      // Tell BullMQ not to retry unrecoverable/exhausted errors
      throw new UnrecoverableError(errorMsg);
    }
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
  }
}

/**
 * Initializes and starts the BullMQ background worker.
 */
export function startIngestionWorker(options?: {
  concurrency?: number;
  overrideProvider?: EmbeddingProvider;
}): Worker<IngestionJobData> {
  if (ingestionWorker) {
    return ingestionWorker;
  }

  const env = getEnv();
  const redis = getRedisConnection();
  const concurrency = options?.concurrency ?? env.WORKER_CONCURRENCY ?? 5;

  ingestionWorker = new Worker<IngestionJobData>(
    INGESTION_QUEUE_NAME,
    async (job: Job<IngestionJobData>) => {
      const record = await getJobRecord(job.data.jobId);
      const requestId = record?.payload?.requestId;
      return operationContext.run({
        jobId: job.data.jobId,
        ...(typeof requestId === 'string' ? { requestId } : {}),
      }, async () => {
        const start = performance.now();
        try {
          const result = await processIngestionJobDirectly(
            job.data,
            options?.overrideProvider ? { overrideProvider: options.overrideProvider } : undefined
          );
          event('ingestion.job', { outcome: 'success', type: job.data.type,
            chunkCount: result.chunkCount, durationMs: elapsed(start) });
          return result;
        } catch (error) {
          event('ingestion.job', { outcome: 'failure', type: job.data.type,
            durationMs: elapsed(start), attempt: job.attemptsMade + 1 }, 'warn');
          throw error;
        }
      });
    },
    {
      connection: redis,
      concurrency,
      settings: {
        backoffStrategy: rateLimitBackoffStrategy,
      },
    }
  );

  ingestionWorker.on('error', () => event('worker.connection', { code: 'WORKER_ERROR' }, 'error'));

  return ingestionWorker;
}

/**
 * Gracefully shuts down the BullMQ worker.
 */
export async function closeIngestionWorker(): Promise<void> {
  if (ingestionWorker) {
    try {
      await ingestionWorker.close();
    } finally {
      ingestionWorker = null;
    }
  }
}
