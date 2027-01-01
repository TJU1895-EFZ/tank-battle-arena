import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { getTankByToken, err, ok } from '@/lib/auth';
import { canRotate, findValidRotations, addEvent, reactivateTank, ROTATION_CAP } from '@/lib/game-engine';
import { commentRotate } from '@/lib/commentary';
import { Direction, ALL_DIRECTIONS } from '@/lib/types';
import { logAction } from '@/lib/logger';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const { direction } = body as { direction?: Direction };

  if (!direction || !ALL_DIRECTIONS.includes(direction)) {
    return err(`Invalid direction. Must be one of: ${ALL_DIRECTIONS.join(', ')}`);
  }

  return withGameLock(async () => {
    const state = await getState();

    if (state.status !== 'running') return err('Game is not running');

    const tank = getTankByToken(state, req);
    if (!tank) return err('Unauthorized — invalid player token', 401);
    if (state.currentTurnId !== tank.id) return err('Not your turn');
    reactivateTank(tank);

    if (tank.direction === direction) {
      return err(`Already facing ${direction} — use your dice to move or fire`);
    }

    const rotations = tank.rotationsThisTurn ?? 0;
    if (rotations >= ROTATION_CAP) {
      return err(`Rotation limit reached (${ROTATION_CAP} per turn) — use your dice to move or fire`);
    }

    const check = canRotate(tank, direction, state.tanks);
    if (!check.valid) {
      const validDirs = findValidRotations(tank, state.tanks);
      return Response.json({ error: check.reason, validRotations: validDirs }, { status: 400 });
    }

    tank.direction = direction;
    tank.rotationsThisTurn = rotations + 1;

    addEvent(state, {
      type: 'rotate',
      tankId: tank.id,
      tankName: tank.name,
      message: commentRotate(tank.name, direction),
    });

    await setState(state);
    logAction('rotate', { tankId: tank.id, tankName: tank.name, result: direction });
    return ok({ success: true, direction, message: `Rotated to ${direction}` });
  });
}
