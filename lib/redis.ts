import { Redis } from '@upstash/redis';

// Validate required env vars at module load — fail fast, not on first request
if (!process.env.UPSTASH_REDIS_REST_URL) {
  throw new Error('Missing UPSTASH_REDIS_REST_URL environment variable');
}
if (!process.env.UPSTASH_REDIS_REST_TOKEN) {
  throw new Error('Missing UPSTASH_REDIS_REST_TOKEN environment variable');
}

let _redis: Redis | null = null;

export function getRedis(): Redis {
  if (!_redis) {
    _redis = Redis.fromEnv();
  }
  return _redis;
}

export const GAME_KEY = 'tankbattle:game';
