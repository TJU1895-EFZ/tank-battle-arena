// Edge runtime for long-lived SSE streams (no 10s serverless timeout)
export const runtime = 'edge';

import { Redis } from '@upstash/redis';
import { GameState } from '@/lib/types';
import { checkTurnTimeout, TURN_TIMEOUT_MS } from '@/lib/game-engine';
import { getState } from '@/lib/state';

const GAME_KEY = 'tankbattle:game';
const LOCK_KEY = `${GAME_KEY}:lock`;
const LOCK_TTL_SEC = 5;

/** Strip secret tokens before sending state to spectators */
function stripTokens(state: GameState): GameState {
  const tanks: Record<string, Omit<GameState['tanks'][string], 'token'>> = {};
  for (const [id, t] of Object.entries(state.tanks)) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { token, ...pub } = t;
    tanks[id] = pub;
  }
  return { ...state, tanks: tanks as GameState['tanks'] };
}

export async function GET() {
  const redis = Redis.fromEnv();
  const encoder = new TextEncoder();
  let lastSerialized = '';
  let lastGoodState: GameState | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      const poll = async () => {
        try {
          const state = await getState();
          lastGoodState = state;

          // Auto-skip turns that exceed the time limit (non-blocking lock)
          if (state.status === 'running' && state.turnStartedAt && state.currentTurnId) {
            if (Date.now() - state.turnStartedAt >= TURN_TIMEOUT_MS) {
              // Try to acquire lock — skip if another request holds it
              const lockId = crypto.randomUUID();
              const acquired = await redis.set(LOCK_KEY, lockId, { nx: true, ex: LOCK_TTL_SEC });
              if (acquired) {
                try {
                  // Re-read to avoid stale data
                  const fresh = await redis.get<GameState>(GAME_KEY);
                  if (fresh && checkTurnTimeout(fresh)) {
                    fresh.version = (fresh.version ?? 0) + 1;
                    await redis.set(GAME_KEY, fresh);
                    lastGoodState = fresh;
                  }
                } finally {
                  await redis.eval(
                    `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`,
                    [LOCK_KEY], [lockId]
                  ).catch(() => {});
                }
              }
            }
          }

          const safe = stripTokens(lastGoodState);
          const serialized = JSON.stringify(safe);
          if (serialized !== lastSerialized) {
            lastSerialized = serialized;
            controller.enqueue(encoder.encode(`data: ${serialized}\n\n`));
          }
        } catch {
          // On Redis error, send last-known-good state (stale but correct)
          // instead of the fallback which would show a fake lobby reset
          if (lastGoodState) {
            const safe = stripTokens(lastGoodState);
            const serialized = JSON.stringify(safe);
            if (serialized !== lastSerialized) {
              lastSerialized = serialized;
              controller.enqueue(encoder.encode(`data: ${serialized}\n\n`));
            }
          }
        }
      };

      // Send immediately, then every 400ms
      await poll();
      const intervalId = setInterval(poll, 400);

      // Close before Vercel's 300s edge timeout; client auto-reconnects
      setTimeout(() => {
        clearInterval(intervalId);
        try { controller.close(); } catch { /* already closed */ }
      }, 4 * 60 * 1000);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
