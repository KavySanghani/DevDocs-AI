import { Redis, type RedisOptions } from 'ioredis';
import { event } from '../../config/telemetry.js';
import { getEnv } from '../../config/env.js';

let sharedRedisClient: Redis | null = null;
let isShuttingDown = false;

/**
 * Creates or retrieves a shared ioredis connection configured for BullMQ.
 * BullMQ requires `maxRetriesPerRequest: null` and `enableReadyCheck: false`.
 */
export function getRedisConnection(overrideOptions?: Partial<RedisOptions>): Redis {
  if (sharedRedisClient && !isShuttingDown) {
    return sharedRedisClient;
  }

  const env = getEnv();
  const redisUrl = env.REDIS_URL || 'redis://127.0.0.1:6379';

  const defaultOptions: RedisOptions = {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy(times) {
      if (isShuttingDown) return null;
      // Exponential backoff capped at 2 seconds
      return Math.min(times * 100, 2000);
    },
    ...overrideOptions,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sharedRedisClient = new Redis(redisUrl, defaultOptions as any);

  // Prevent uncaught errors from crashing the process when Redis is disconnected
  sharedRedisClient.on('error', () => {
    if (!isShuttingDown) event('redis.connection', { code: 'CONNECTION_FAILURE' }, 'warn');
  });

  return sharedRedisClient;
}

/**
 * Checks if Redis is currently reachable with a fast PING timeout.
 */
export async function isRedisAvailable(client?: Redis, timeoutMs = 800): Promise<boolean> {
  const options = {
    lazyConnect: true, connectTimeout: timeoutMs, commandTimeout: timeoutMs,
    retryStrategy: () => null, enableOfflineQueue: true,
  };
  const probe = client ? client.duplicate(options) : new Redis(getEnv().REDIS_URL, options);
  probe.on('error', () => {});
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      probe.ping().then((result) => result === 'PONG', () => false),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
    probe.disconnect();
  }
}

/**
 * Gracefully disconnects all Redis connections on application shutdown.
 */
export async function closeRedisConnections(): Promise<void> {
  isShuttingDown = true;
  if (sharedRedisClient) {
    try {
      if (sharedRedisClient.status !== 'end') {
        await sharedRedisClient.quit();
      }
    } catch {
      sharedRedisClient.disconnect();
    } finally {
      sharedRedisClient = null;
      isShuttingDown = false;
    }
  }
}
