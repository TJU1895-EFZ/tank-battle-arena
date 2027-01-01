import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { isAdminAsync, err, ok } from '@/lib/auth';
import { restoreFullLobby } from '@/lib/game-engine';
import { logAction } from '@/lib/logger';
import { GameMode } from '@/lib/types';

export async function POST(req: NextRequest) {
  if (!(await isAdminAsync(req))) return err('Unauthorized', 401);

  const body = await req.json().catch(() => ({})) as {
    mode?: GameMode;
    rules?: number;
    llm?: number;
    teamSizes?: { rules?: number; llm?: number };
  };

  // Optional mode/size override (used by start-arena.bat when switching modes).
  // Query params are accepted too so Windows batch files avoid JSON escaping.
  const q = req.nextUrl.searchParams;
  const modeParam = body.mode ?? q.get('mode') ?? undefined;
  const mode: GameMode | undefined =
    modeParam === 'ffa' || modeParam === 'team' ? modeParam : undefined;
  const rulesNum = body.rules ?? body.teamSizes?.rules ?? (q.get('rules') ? Number(q.get('rules')) : undefined);
  const llmNum = body.llm ?? body.teamSizes?.llm ?? (q.get('llm') ? Number(q.get('llm')) : undefined);
  const sizes = rulesNum !== undefined || llmNum !== undefined
    ? { rules: rulesNum, llm: llmNum }
    : undefined;

  return withGameLock(async () => {
    const current = await getState();
    // Reset ALWAYS restores the full expected lineup for the current mode —
    // eliminations, kicks, or an empty lobby never leave the arena short-handed.
    const fresh = restoreFullLobby(current, mode, sizes);

    await setState(fresh);
    const count = Object.keys(fresh.tanks).length;
    logAction('game_reset', { result: 'ok', tanks: count, mode: fresh.baseMode ?? 'team' });

    return ok({
      success: true,
      mode: fresh.baseMode ?? 'team',
      tanks: count,
      message: `Arena reset to full lobby (${count} tank(s) ready)`,
    });
  });
}
