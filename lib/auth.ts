import { NextRequest } from 'next/server';
import { GameState } from './types';
import { getRedis } from './redis';

const SESSION_PREFIX = 'tankbattle:admin_session:';

export function isAdmin(req: NextRequest): boolean {
  // Header-based auth still uses the raw secret (for API/CLI clients)
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret) return false;
  const header = req.headers.get('x-admin-secret');
  if (header && header === adminSecret) return true;

  // Cookie-based auth is NOT checked synchronously here — use isAdminAsync
  return false;
}

/** Async admin check — validates session token in Redis */
export async function isAdminAsync(req: NextRequest): Promise<boolean> {
  // Header check (for API/CLI)
  if (isAdmin(req)) return true;

  // Cookie check (for browser dashboard)
  const cookie = req.cookies.get('admin_session')?.value;
  if (!cookie) return false;
  const exists = await getRedis().get(`${SESSION_PREFIX}${cookie}`);
  return !!exists;
}

export function getPlayerToken(req: NextRequest): string | null {
  return (
    req.headers.get('x-player-token') ??
    req.headers.get('authorization')?.replace(/^Bearer\s+/, '') ??
    null
  );
}

export function getTankByToken(state: GameState, req: NextRequest) {
  const token = getPlayerToken(req);
  if (!token) return null;
  return Object.values(state.tanks).find((t) => t.name.toLowerCase() === token.toLowerCase()) ?? null;
}

export function ok(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function err(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}
