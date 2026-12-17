import Redis from 'ioredis';
import { Pool } from 'pg';
import { config } from './config';

function createRedisClient(name: string): Redis {
  const client = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(times * 250, 3000);
    },
  });

  client.on('error', (err) => {
    console.error(`[redis:${name}] error:`, err.message);
  });

  return client;
}

// Separate connections so blocking XREADGROUP loops never stall API or ingest commands.
export const redisIngest = createRedisClient('ingest');
export const redisHot = createRedisClient('hot-worker');
export const redisCold = createRedisClient('cold-worker');
export const redisState = createRedisClient('state');

export const pgPool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
});

pgPool.on('error', (err) => {
  console.error('[timescaledb] pool error:', err.message);
});

export async function ensureConsumerGroup(
  redis: Redis,
  streamKey: string,
  groupName: string,
): Promise<void> {
  try {
    await redis.xgroup('CREATE', streamKey, groupName, '$', 'MKSTREAM');
    console.log(`[stream] created consumer group ${groupName} on ${streamKey}`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes('BUSYGROUP')) {
      throw err;
    }
  }
}
