import { event } from '../../config/telemetry.js';
import { Queue, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';
import { withinDeadline } from '../readiness.js';
import { getEnv } from '../../config/env.js';

export interface IngestionJobData {
  jobId: string;
  organizationId: string;
  documentId: string;
  versionId: string;
  type: 'document_ingestion' | 'document_reindex' | 'repo_import';
  config?: {
    maxChunkSizeChars?: number | undefined;
    chunkOverlapChars?: number | undefined;
    minChunkSizeChars?: number | undefined;
  } | undefined;
}

export const INGESTION_QUEUE_NAME = 'document-ingestion';

let producer: Redis | undefined;
let connecting: Promise<boolean> | undefined;
let ingestionQueue: Queue<IngestionJobData> | null = null;

/**
 * Initializes or retrieves the singleton BullMQ Queue instance.
 */
function getIngestionQueue(redis: Redis): Queue<IngestionJobData> {
  if (ingestionQueue) {
    return ingestionQueue;
  }

  const env = getEnv();

  const defaultJobOptions: JobsOptions = {
    attempts: env.INGESTION_MAX_ATTEMPTS ?? 3,
    backoff: {
      type: 'rateLimitOrExponential',
      delay: env.INGESTION_BACKOFF_MS ?? 1000,
    },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  };

  ingestionQueue = new Queue<IngestionJobData>(INGESTION_QUEUE_NAME, {
    connection: redis,
    defaultJobOptions,
  });

  ingestionQueue.on('error', () => event('ingestion.enqueue', { code: 'QUEUE_CONNECTION_ERROR' }, 'warn'));
  return ingestionQueue;
}

/**
 * Enqueues an ingestion job with a deterministic job ID.
 * Returns true if enqueued to Redis, false if Redis was unavailable (left in DB outbox).
 */
export async function enqueueIngestionJob(data: IngestionJobData, options?: { recover: boolean }): Promise<boolean> {
  try {
    if (!producer) {
      producer = new Redis(getEnv().REDIS_URL, {
        lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1,
        connectTimeout: 1000, commandTimeout: 1500,
        retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
      });
      producer.on('error', () => {});
    }
    if (producer.status === 'wait') {
      connecting ??= withinDeadline(producer.connect().then(() => true), 1200)
        .finally(() => { connecting = undefined; });
    }
    if (connecting) await connecting;
    if (producer.status !== 'ready') throw new Error('Queue producer unavailable');
    const queue = getIngestionQueue(producer);
    if (options?.recover) {
      const delivery = await queue.getJob(data.jobId);
      if (delivery && await delivery.isFailed()) {
        // BullMQ can exhaust deliveries before PostgreSQL grants a processing attempt.
        await delivery.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true });
        return true;
      }
    }
    // Use the durable PostgreSQL jobId as the BullMQ jobId to enforce deterministic queue de-duplication
    await queue.add('ingest', data, {
      jobId: data.jobId,
    });
    return true;
  } catch {
    // If Redis is unreachable, the job is already safely committed to PostgreSQL.
    // The outbox scanner will recover and re-enqueue it once Redis is available.
    event('ingestion.enqueue', { jobId: data.jobId, code: 'QUEUE_UNAVAILABLE' }, 'warn');
    return false;
  }
}

/**
 * Closes the BullMQ queue cleanly on application shutdown.
 */
export async function closeIngestionQueue(): Promise<void> {
  try {
    await ingestionQueue?.close();
  } finally {
    ingestionQueue = null;
    producer?.disconnect();
    producer = undefined;
    connecting = undefined;
  }
}
