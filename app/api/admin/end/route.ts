import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { isAdminAsync, err, ok } from '@/lib/auth';
import { addEvent } from '@/lib/game-engine';
import { commentGameEnd } from '@/lib/commentary';
import { logAction } from '@/lib/logger';

export async function POST(req: NextRequest) {
  if (!(await isAdminAsync(req))) return err('Unauthorized', 401);

  return withGameLock(async () => {
    const state = await getState();
    if (state.status === 'ended') return err('Game has already ended');

    state.status = 'ended';
    state.currentTurnId = null;

    // Tiebreaker: highest score → fewest hits taken → alphabetical name
    const sorted = Object.values(state.tanks).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if ((a.hitsTaken ?? 0) !== (b.hitsTaken ?? 0)) return (a.hitsTaken ?? 0) - (b.hitsTaken ?? 0);
      return a.name.localeCompare(b.name);
    });
    const winner = sorted[0];
    state.winner = winner?.name ?? 'No winner';

    addEvent(state, {
      type: 'end',
      message: commentGameEnd(state.winner, winner?.score ?? 0),
    });

    await setState(state);

    logAction('game_end', { result: 'ok', winner: state.winner });

    return ok({
      winner: state.winner,
      scores: sorted.map((t) => ({ name: t.name, score: t.score, color: t.color })),
    });
  });
}
