import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { isAdminAsync, err, ok } from '@/lib/auth';
import { addEvent, advanceTurn } from '@/lib/game-engine';
import { logAction } from '@/lib/logger';

export async function POST(req: NextRequest) {
  if (!(await isAdminAsync(req))) return err('Unauthorized', 401);

  const body = await req.json().catch(() => ({}));
  const tankId = (body as { tankId?: string }).tankId;
  if (!tankId) return err('Must specify {"tankId": "..."}');

  return withGameLock(async () => {
    const state = await getState();
    const tank = state.tanks[tankId];
    if (!tank) return err('Tank not found', 404);

    const tankName = tank.name;

    addEvent(state, {
      type: 'kicked',
      tankId,
      tankName,
      message: `${tankName} was kicked from the arena`,
    });

    // If it's this tank's turn, advance before removing
    const wasCurrentTurn = state.currentTurnId === tankId;

    delete state.tanks[tankId];
    state.turnOrder = state.turnOrder.filter((id) => id !== tankId);
    state.registeredRoster = state.registeredRoster?.filter((r) => r.id !== tankId);

    if (state.status === 'running') {
      if (state.turnOrder.length < 2) {
        state.status = 'ended';
        const last = Object.values(state.tanks)[0];
        state.winner = last?.name ?? 'No winner';
        addEvent(state, { type: 'end', message: `${state.winner} wins — last tank standing` });
      } else if (wasCurrentTurn) {
        // Adjust turnIndex since we removed an entry before/at current position
        if (state.turnIndex >= state.turnOrder.length) {
          state.turnIndex = 0;
        }
        state.currentTurnId = state.turnOrder[state.turnIndex];
        // Give the next tank a fresh turn
        advanceTurn(state);
      }
    }

    await setState(state);
    logAction('kick', { tankId, tankName, result: 'ok' });

    return ok({ success: true, message: `${tankName} kicked from the arena` });
  });
}
