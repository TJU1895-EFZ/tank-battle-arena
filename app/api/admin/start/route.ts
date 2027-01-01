import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { isAdminAsync, err, ok } from '@/lib/auth';
import {
  addEvent,
  buildTeamTurnOrder,
  rollForTank,
  restoreFullLobby,
  DEFAULT_TEAM_SIZES,
} from '@/lib/game-engine';
import { commentGameStart, commentGameStartTeam } from '@/lib/commentary';
import { logAction } from '@/lib/logger';
import { GameMode, TeamName } from '@/lib/types';

export async function POST(req: NextRequest) {
  if (!(await isAdminAsync(req))) return err('Unauthorized', 401);

  const body = await req.json().catch(() => ({})) as {
    mode?: GameMode;
    teamSizes?: { rules?: number; llm?: number };
  };
  const mode: GameMode = body.mode === 'team' ? 'team' : 'ffa';

  return withGameLock(async () => {
    let state = await getState();

    if (state.status === 'running') return err('Game is already running');
    if (state.status === 'ended') return err('Game has ended — reset first');

    // Align the full lineup when the organizer switches mode or team sizes in
    // the admin panel. Only do this for preset rosters so custom-registered
    // tanks are never silently evicted.
    const currentBase = state.baseRoster;
    const isPresetRoster = !currentBase?.length || Object.values(state.tanks).every(
      (t) => currentBase.some((r) => r.name.toLowerCase() === t.name.toLowerCase())
    );
    const targetSizes = mode === 'team'
      ? {
          rules: body.teamSizes?.rules ?? state.baseTeamSizes?.rules ?? DEFAULT_TEAM_SIZES.rules,
          llm: body.teamSizes?.llm ?? state.baseTeamSizes?.llm ?? DEFAULT_TEAM_SIZES.llm,
        }
      : undefined;
    const modeChanged = (state.baseMode ?? state.mode ?? 'ffa') !== mode;
    const sizesChanged = mode === 'team' && (
      (body.teamSizes?.rules !== undefined && body.teamSizes.rules !== state.baseTeamSizes?.rules) ||
      (body.teamSizes?.llm !== undefined && body.teamSizes.llm !== state.baseTeamSizes?.llm)
    );
    if (isPresetRoster && (modeChanged || sizesChanged)) {
      state = restoreFullLobby(state, mode, targetSizes);
    }

    const tankList = Object.values(state.tanks);
    if (tankList.length < 2) return err('Need at least 2 registered tanks to start');

    let ids: string[];

    if (mode === 'team') {
      // Every tank must belong to a team
      const unassigned = tankList.filter((t) => !t.team);
      if (unassigned.length > 0) {
        return err(`Assign every tank to a team first (unassigned: ${unassigned.map((t) => t.name).join(', ')})`);
      }

      // Organizer-configured sizes (optional; default = however many registered)
      // If not specified, use the actual number of tanks per team
      const sizes: Record<TeamName, number> = {
        rules: body.teamSizes?.rules ?? tankList.filter((t) => t.team === 'rules').length,
        llm: body.teamSizes?.llm ?? tankList.filter((t) => t.team === 'llm').length,
      };
      if (sizes.rules < 1 || sizes.llm < 1) return err('Each team needs at least 1 tank');

      const { order, rosters } = buildTeamTurnOrder(state.tanks);
      if (order.length < 2) return err('Team battle needs at least 2 tanks');

      state.mode = 'team';
      state.teamSizes = sizes;
      state.teamRosters = rosters;
      state.dicePool = {};
      ids = order;
    } else {
      state.mode = 'ffa';
      state.teamSizes = undefined;
      state.teamRosters = undefined;
      state.dicePool = undefined;
      state.winnerTeam = undefined;
      ids = tankList.map((t) => t.id);
    }

    tankList.forEach((tank) => {
      tank.turnPhase = 'action';
      tank.lastRoll = null;
      tank.usedDice = [false, false];
      tank.rotationsThisTurn = 0;
    });

    state.turnOrder = ids;
    state.turnIndex = 0;
    state.currentTurnId = ids[0];
    state.turnStartedAt = Date.now();
    state.status = 'running';

    const firstTank = state.tanks[ids[0]];

    if (mode === 'team') {
      const rulesCount = tankList.filter((t) => t.team === 'rules').length;
      const llmCount = tankList.filter((t) => t.team === 'llm').length;
      addEvent(state, {
        type: 'start',
        message: commentGameStartTeam(rulesCount, llmCount, firstTank?.name ?? 'Unknown'),
      });
    } else {
      addEvent(state, {
        type: 'start',
        message: commentGameStart(tankList.length, firstTank?.name ?? 'Unknown'),
      });
    }

    if (firstTank) rollForTank(state, firstTank);

    await setState(state);

    logAction('game_start', { result: 'ok', mode, tankCount: tankList.length });

    return ok({
      success: true,
      mode,
      turnOrder: ids.map((id) => state.tanks[id]?.name),
      message: mode === 'team'
        ? `Team battle started! ${ids.length} tanks in the arena.`
        : `Game started! ${tankList.length} tanks in the arena.`,
    });
  });
}
