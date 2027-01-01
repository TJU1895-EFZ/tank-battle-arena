import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { err, ok } from '@/lib/auth';
import { spawnTank, addEvent, rememberTank } from '@/lib/game-engine';
import { commentRegister } from '@/lib/commentary';
import { randomUUID } from 'crypto';
import { logAction } from '@/lib/logger';
import { TeamName } from '@/lib/types';

const TEAMS: TeamName[] = ['rules', 'llm'];

// Strip control characters and HTML — allow alphanumeric, spaces, basic punctuation
function sanitizeName(raw: string): string {
  return raw
    .replace(/[<>&"'`\\/]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 20);
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const { name, team } = body as { name?: string; team?: TeamName };

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return err('name is required');
  }
  if (team !== undefined && !TEAMS.includes(team)) {
    return err('team must be "rules" or "llm"');
  }

  const trimmed = sanitizeName(name);
  if (trimmed.length === 0) return err('name contains only invalid characters');

  return withGameLock(async () => {
    const state = await getState();

    // Reconnect if tank with this name already exists, or revive an
    // eliminated tank that is still in the registered roster
    const rosterEntry = state.registeredRoster?.find(
      (r) => r.name.toLowerCase() === trimmed.toLowerCase()
    );
    const existing = rosterEntry
      ? state.tanks[rosterEntry.id]
      : Object.values(state.tanks).find(
          (t) => t.name.toLowerCase() === trimmed.toLowerCase()
        );
    if (existing) {
      logAction('reconnect', { tankId: existing.id, tankName: existing.name, result: 'ok' });
      return ok({
        id: existing.id,
        name: existing.name,
        team: existing.team ?? null,
        message: `Reconnected as ${existing.name}. Use header "x-player-token: ${existing.name}" to play.`,
        reconnected: true,
      });
    }

    if (state.status === 'running') {
      return err('Game is already running - registration is closed');
    }
    if (state.status === 'ended') {
      return err('Game has ended - reset first');
    }

    if (rosterEntry) {
      const revived = spawnTank(state, rosterEntry.id, rosterEntry.name, rosterEntry.token, rosterEntry.team);
      if (revived) {
        state.tanks[revived.id] = revived;
        addEvent(state, { type: 'register', tankId: revived.id, tankName: revived.name, message: commentRegister(revived.name) });
        await setState(state);
        return ok({
          id: revived.id,
          name: revived.name,
          team: revived.team ?? null,
          message: `${revived.name} rejoined the arena.`,
          reconnected: true,
        });
      }
    }

    const id = `tank_${randomUUID().slice(0, 8)}`;

    const tank = spawnTank(state, id, trimmed, trimmed, team);
    if (!tank) return err('Grid is full - cannot place new tank');
    state.tanks[id] = tank;
    rememberTank(state, tank);

    addEvent(state, {
      type: 'register',
      tankId: id,
      tankName: trimmed,
      message: commentRegister(trimmed),
    });

    await setState(state);

    logAction('register', { tankId: id, tankName: trimmed, result: 'ok' });

    return ok({
      id,
      name: trimmed,
      team: tank.team ?? null,
      message: `${trimmed} registered. Use header "x-player-token: ${trimmed}" to play.`,
    });
  });
}
