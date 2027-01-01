import { NextRequest } from 'next/server';
import { getState } from '@/lib/state';
import { getTankByToken, err, ok } from '@/lib/auth';
import { computeValidActions } from '@/lib/game-engine';

export async function GET(req: NextRequest) {
  const state = await getState();
  if (state.status !== 'running') return err('Game is not running');
  const tank = getTankByToken(state, req);
  if (!tank) return err('Unauthorized - invalid player token', 401);
  if (state.currentTurnId !== tank.id) return err('Not your turn');
  if (!tank.lastRoll) return err('No dice available');

  return ok(computeValidActions(tank, state.tanks));
}
