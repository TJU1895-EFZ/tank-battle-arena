import { getRedis, GAME_KEY } from './redis';
import { GameState } from './types';
import { createFullLobbyState, restoreFullLobby } from './game-engine';

export async function getState(): Promise<GameState> {
  const redis = getRedis();
  const state = await redis.get<GameState>(GAME_KEY);

  // First open (or expired Redis): start with the full default lineup so the
  // arena is never empty when someone opens the page.
  if (!state) {
    const fresh = createFullLobbyState();
    await redis.set(GAME_KEY, fresh).catch(() => {});
    return fresh;
  }

  // An idle empty lobby (e.g. leftover from an older clearTanks call) should
  // also come back fully populated as soon as the arena is opened.
  if (state.status === 'lobby' && Object.keys(state.tanks).length === 0 && state.baseRoster?.length) {
    const restored = restoreFullLobby(state);
    await redis.set(GAME_KEY, restored).catch(() => {});
    return restored;
  }

  return state;
}

export async function setState(state: GameState): Promise<void> {
  state.version = (state.version ?? 0) + 1;
  await getRedis().set(GAME_KEY, state);
}

// ─── Distributed lock ────────────────────────────────────────────────────────
// Prevents race conditions when two requests mutate game state concurrently.
// The callback does its own getState/setState — the lock just serializes access.

const LOCK_KEY = `${GAME_KEY}:lock`;
const MAX_RETRIES = 8;
const LOCK_TTL_SEC = 5;

export async function withGameLock<T>(fn: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  const lockId = crypto.randomUUID();

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const acquired = await redis.set(LOCK_KEY, lockId, { nx: true, ex: LOCK_TTL_SEC });
    if (!acquired) {
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 50));
      continue;
    }

    try {
      return await fn();
    } finally {
      await redis.eval(
        `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`,
        [LOCK_KEY],
        [lockId]
      ).catch(() => {});
    }
  }

  return Response.json(
    { error: 'Server busy — please retry' },
    { status: 503 }
  ) as T;
}

/**
 * Try to acquire the lock once (non-blocking).
 * Used by SSE timeout check — skip if another request holds the lock.
 */
export async function tryGameLock<T>(fn: () => Promise<T>): Promise<T | null> {
  const redis = getRedis();
  const lockId = crypto.randomUUID();
  const acquired = await redis.set(LOCK_KEY, lockId, { nx: true, ex: LOCK_TTL_SEC });
  if (!acquired) return null;

  try {
    return await fn();
  } finally {
    await redis.eval(
      `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`,
      [LOCK_KEY],
      [lockId]
    ).catch(() => {});
  }
}
