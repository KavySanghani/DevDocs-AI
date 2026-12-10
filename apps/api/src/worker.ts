import { configureWorkerLogging, event } from './config/telemetry.js';
import { validateEnv } from './config/env.js';
import { closePool } from '@devdocs/db';
import { closeIngestionQueue } from './services/queue/ingestionQueue.js';
import {
  closeRedisConnections,
  isRedisAvailable,
} from './services/queue/connection.js';
import {
  startIngestionWorker,
  closeIngestionWorker,
} from './services/queue/ingestionWorker.js';
import {
  recoverStuckQueuedJobs,
  startPeriodicRecovery,
  stopPeriodicRecovery,
} from './services/queue/recovery.js';

async function main() {
  const env = validateEnv();
  configureWorkerLogging(env.LOG_LEVEL);
  event('worker.start', { concurrency: env.WORKER_CONCURRENCY, maxAttempts: env.INGESTION_MAX_ATTEMPTS });
  const redisOk = await isRedisAvailable();
  event('worker.redis', { outcome: redisOk ? 'success' : 'failure' }, redisOk ? 'info' : 'warn');

  // 1. Startup Recovery: scan PostgreSQL for any stuck queued or stale processing work and re-enqueue it
  try {
    const recoveryResult = await recoverStuckQueuedJobs({
      olderThanSeconds: 10,
      staleProcessingSeconds: 30,
    });
    event('ingestion.recovery', { ...recoveryResult, outcome: 'success' });
  } catch {
    event('ingestion.recovery', { code: 'RECOVERY_FAILED', outcome: 'failure' }, 'warn');
  }

  // 2. Start BullMQ Worker
  startIngestionWorker({ concurrency: env.WORKER_CONCURRENCY });

  // 3. Start Recurring Recovery Scanner (default every 30 seconds)
  startPeriodicRecovery({
    intervalMs: 30000,
    olderThanSeconds: 30,
    staleProcessingSeconds: 60,
  });

  // 4. Handle Graceful Shutdown
  const shutdown = async (signal: string) => {
    event('worker.shutdown', { signal });
    try {
      await stopPeriodicRecovery();
      await closeIngestionWorker();
      await closeIngestionQueue();
      await closeRedisConnections();
      await closePool();
      process.exit(0);
    } catch (err) {
      event('worker.shutdown', { code: 'SHUTDOWN_FAILED' }, 'error');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch(() => {
  configureWorkerLogging('error');
  event('worker.start', { code: 'STARTUP_FAILED' }, 'error');
  process.exit(1);
});
