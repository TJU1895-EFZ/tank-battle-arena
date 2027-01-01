import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { getTankByToken, err, ok } from '@/lib/auth';
import { computeShot, findValidFiringDirections, addEvent, advanceTurn, reactivateTank, consumeDie, checkVictory } from '@/lib/game-engine';
import { commentFireHit, commentFireMiss, commentEliminated } from '@/lib/commentary';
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
      return err('You must roll before firing');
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
    const shot = computeShot(tank, diceValue, state.tanks);

    if (shot.path.length < diceValue) {
      const validDirs = findValidFiringDirections(tank, diceValue, state.tanks);
      const hint = validDirs.length > 0
        ? `Rotate first, then fire. Valid firing directions for die value ${diceValue}: ${validDirs.map(d => d.target ? `${d.direction} (HIT ${d.target})` : d.direction).join(', ')}`
        : `No direction can fire ${diceValue} cells without leaving the grid — use this die to move instead`;
      return Response.json({ error: `Shot would fly off the grid in direction ${tank.direction}.`, hint, validFiringDirections: validDirs }, { status: 400 });
    }

    consumeDie(state, tank, dieIndex);

    if (shot.hit && shot.hitTankId) {
      const victim = state.tanks[shot.hitTankId];
      if (victim) {
        victim.score -= 1;
        victim.hitsTaken = (victim.hitsTaken ?? 0) + 1;
      }
      addEvent(state, {
        type: 'fire_hit',
        tankId: tank.id,
        tankName: tank.name,
        message: commentFireHit(tank.name, victim?.name ?? shot.hitTankId, die, diceValue),
        shotData: shot,
      });
      if (victim && victim.score <= 0) {
        addEvent(state, {
          type: 'eliminated',
          tankId: victim.id,
          tankName: victim.name,
          message: commentEliminated(victim.name),
        });
        delete state.tanks[shot.hitTankId];
        state.turnOrder = state.turnOrder.filter((id) => id !== shot.hitTankId);
        checkVictory(state);
      }
    } else {
      addEvent(state, {
        type: 'fire_miss',
        tankId: tank.id,
        tankName: tank.name,
        message: commentFireMiss(tank.name, die, diceValue),
        shotData: shot,
      });
    }

    // Check if both dice are used (from team pool or tank's own dice)
    const finalUsedDice = teamPool ? teamPool.used : tank.usedDice;
    const bothUsed = finalUsedDice[0] && finalUsedDice[1];
    if (bothUsed && state.status === 'running') {
      advanceTurn(state);
    }
    await setState(state);

    logAction('fire', { tankId: tank.id, tankName: tank.name, diceValue, result: shot.hit ? 'hit' : 'miss' });

    return ok({
      hit: shot.hit,
      hitTankId: shot.hitTankId ?? null,
      path: shot.path,
      dieUsed: die,
      diceValue,
      bothDiceUsed: bothUsed,
      message: shot.hit
        ? `HIT with die ${die}! Target loses 1 point.`
        : bothUsed
          ? `Miss with die ${die}. Turn passes.`
          : `Miss with die ${die}. You still have die ${die === 1 ? 2 : 1} to use.`,
    });
  });
}
