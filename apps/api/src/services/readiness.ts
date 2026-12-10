import { query } from '@devdocs/db';
import { isRedisAvailable } from './queue/connection.js';

export async function withinDeadline(probe: Promise<boolean>, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([probe.catch(() => false), new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export function createReadinessCheck(
  database = () => query('SELECT 1', [], 800).then(() => true),
  redis = () => isRedisAvailable(),
  timeoutMs = 1000,
) {
  // Reuse in-flight probes, including a database query whose HTTP deadline expired.
  const shared = (probe: () => Promise<boolean>) => {
    let active: Promise<boolean> | undefined;
    return () => active ??= Promise.resolve().then(probe).finally(() => { active = undefined; });
  };
  const databaseProbe = shared(database);
  const redisProbe = shared(redis);
  return async () => {
    const [db, queue] = await Promise.all([
      withinDeadline(databaseProbe(), timeoutMs),
      withinDeadline(redisProbe(), timeoutMs),
    ]);
    return { database: db, redis: queue };
  };
}
