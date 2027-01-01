import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { getTankByToken, err, ok } from '@/lib/auth';
import { canMove, findValidMoveDirections, computeMovePath, addEvent, advanceTurn, reactivateTank, consumeDie } from '@/lib/game-engine';
import { commentMove } from '@/lib/commentary';
import { logAction } from '@/lib/logger';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const die = (body as { die?: number }).die;
  if (die !== 1 && die !== 2) {
    return err('Must specify {"die": 1} or {"die": 2} to choose which die to use');
  }
  const dieIndex = (die - 1) as 0 | 1;

  return withGameLock(async () => {
    const state = await getState();

    if (state.status !== 'running') return err('Game is not running');

    const tank = getTankByToken(state, req);
    if (!tank) return err('Unauthorized - invalid player token', 401);
    if (state.currentTurnId !== tank.id) return err('Not your turn');
    reactivateTank(tank);
    if (tank.turnPhase !== 'action') {
      return err('You must roll before moving');
    }

    // In team mode, use the team's shared dice pool
    const teamPool = tank.team ? state.dicePool?.[tank.team] : undefined;
    const dice = teamPool ? teamPool.roll : tank.lastRoll;
    const usedDice = teamPool ? teamPool.used : tank.usedDice;

    if (!dice) return err('No dice roll found - roll first');
    if (usedDice[dieIndex]) {
      return err(`Die ${die} has already been used this turn`);
    }

    const diceValue = dice[dieIndex];
    const check = canMove(tank, diceValue, state.tanks);

    if (!check.valid) {
      const validDirs = findValidMoveDirections(tank, diceValue, state.tanks);
      const hint = validDirs.length > 0
        ? ` Valid directions for die value ${diceValue}: ${validDirs.join(', ')}`
        : ` No direction has ${diceValue} cells of open space — use this die to fire instead`;
      return err(`Move blocked: ${check.reason}.${hint}`);
    }

    consumeDie(state, tank, dieIndex);

    const prevX = tank.x;
    const prevY = tank.y;

    const moveAnim = computeMovePath(tank, diceValue);

    tank.x = check.newX!;
    tank.y = check.newY!;

    addEvent(state, {
      type: 'move',
      tankId: tank.id,
      tankName: tank.name,
      message: commentMove(tank.name, die, diceValue, { x: prevX, y: prevY }, { x: tank.x, y: tank.y }),
      moveData: moveAnim,
    });

    // Check if both dice are used (from team pool or tank's own dice)
    const finalUsedDice = teamPool ? teamPool.used : tank.usedDice;
    const bothUsed = finalUsedDice[0] && finalUsedDice[1];
    if (bothUsed) {
      advanceTurn(state);
    }
    await setState(state);

    logAction('move', { tankId: tank.id, tankName: tank.name, diceValue, result: 'ok' });

    return ok({
      success: true,
      from: { x: prevX, y: prevY },
      to: { x: tank.x, y: tank.y },
      dieUsed: die,
      diceValue,
      bothDiceUsed: bothUsed,
      message: `Moved to (${tank.x}, ${tank.y}) using die ${die}`,
    });
  });
}
