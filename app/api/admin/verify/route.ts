import { NextRequest, NextResponse } from 'next/server';
import { getRedis } from '@/lib/redis';

const SESSION_PREFIX = 'tankbattle:admin_session:';
const SESSION_TTL_SEC = 60 * 60 * 8; // 8 hours

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const secret = (body as { secret?: string }).secret;
  const adminSecret = process.env.ADMIN_SECRET;

  // If no secret provided, validate existing session cookie
  if (!secret) {
    const cookie = req.cookies.get('admin_session')?.value;
    if (!cookie) return NextResponse.json({ error: 'No session' }, { status: 401 });
    try {
      const exists = await getRedis().get(`${SESSION_PREFIX}${cookie}`);
      if (!exists) return NextResponse.json({ error: 'Session expired' }, { status: 401 });
      return NextResponse.json({ success: true });
    } catch {
      return NextResponse.json({ error: 'Session check failed' }, { status: 401 });
    }
  }

  if (!adminSecret || secret !== adminSecret) {
    return NextResponse.json({ error: 'Invalid secret' }, { status: 401 });
  }

  // Generate a random session token — never store the raw secret in the cookie
  const sessionToken = crypto.randomUUID();
  await getRedis().set(`${SESSION_PREFIX}${sessionToken}`, '1', { ex: SESSION_TTL_SEC });

  const response = NextResponse.json({ success: true });
  response.cookies.set('admin_session', sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_TTL_SEC,
  });

  return response;
}
