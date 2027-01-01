import { getRedis } from '@/lib/redis';

export async function GET() {
  try {
    const start = Date.now();
    await getRedis().ping();
    const latencyMs = Date.now() - start;
    return Response.json({ ok: true, redis: 'connected', latencyMs });
  } catch (e) {
    return Response.json(
      { ok: false, redis: 'unreachable', error: String(e) },
      { status: 503 }
    );
  }
}
