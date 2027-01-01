import { NextRequest } from 'next/server';
import { getState } from '@/lib/state';
import { getTankByToken, ok } from '@/lib/auth';
import { publicTank } from '@/lib/game-engine';

export async function GET(req: NextRequest) {
  const state = await getState();
  const myTank = getTankByToken(state, req);

  const publicTanks: Record<string, ReturnType<typeof publicTank>> = {};
  for (const [id, tank] of Object.entries(state.tanks)) {
    publicTanks[id] = publicTank(tank);
  }

  return ok({
    status: state.status,
    currentTurnId: state.currentTurnId,
    turnIndex: state.turnIndex,
    turnOrder: state.turnOrder,
    tanks: publicTanks,
    events: state.events.slice(0, 20),
    winner: state.winner,
    mode: state.mode ?? 'ffa',
    winnerTeam: state.winnerTeam ?? null,
    dicePool: state.dicePool ?? null,
    teamRosters: state.teamRosters ?? null,
    teamSizes: state.teamSizes ?? null,
    /** Expected full lineup for the current mode (used by the agent supervisor
     *  to keep running agent processes in sync with admin mode/size changes). */
    baseRoster: (state.baseRoster ?? []).map(({ id, name, team }) => ({ id, name, team })),
    baseMode: state.baseMode ?? state.mode ?? 'ffa',
    // Convenience: include the caller's own full info (minus token)
    you: myTank ? publicTank(myTank) : null,
  });
}
