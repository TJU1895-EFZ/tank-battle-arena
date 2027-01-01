import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { isAdminAsync, err, ok } from '@/lib/auth';
import { logAction } from '@/lib/logger';
import { TeamName } from '@/lib/types';

const TEAMS: TeamName[] = ['rules', 'llm'];

/**
 * Assign (or clear) a tank's team. Admin only, lobby only.
 * POST { tankId, team: 'rules' | 'llm' | null }
 */
export async function POST(req: NextRequest) {
  if (!(await isAdminAsync(req))) return err('Unauthorized', 401);

  const body = await req.json().catch(() => ({})) as {
    tankId?: string;
    team?: TeamName | null;
  };
  const tankId = body.tankId;
  if (!tankId) return err('Missing tankId');
  const team = body.team ?? null;
  if (team !== null && !TEAMS.includes(team)) {
    return err(`team must be one of: ${TEAMS.join(', ')} (or null to clear)`);
  }

  return withGameLock(async () => {
    const state = await getState();
    if (state.status !== 'lobby') return err('Can only assign teams in the lobby');

    const tank = state.tanks[tankId];
    if (!tank) return err('Tank not found');

    if (team === null) {
      delete tank.team;
    } else {
      tank.team = team;
    }

    const rosterEntry = state.registeredRoster?.find((r) => r.id === tankId);
    if (rosterEntry) {
      if (team === null) delete rosterEntry.team;
      else rosterEntry.team = team;
    }

    await setState(state);
    logAction('team_assign', { result: 'ok', tankId: tank.id, team: tank.team ?? null });

    return ok({
      success: true,
      tankId: tank.id,
      team: tank.team ?? null,
      message: tank.team
        ? `${tank.name} assigned to ${tank.team.toUpperCase()} team`
        : `${tank.name} unassigned`,
    });
  });
}