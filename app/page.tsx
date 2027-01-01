'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { DIRECTIONS, Direction } from '@/lib/types';

const CELL = 40;
const GRID = 20;

/* ── Visual Dice Face ─────────────────────────────────────────────────── */
const PIP_LAYOUTS: Record<number, [number, number][]> = {
  1: [[1, 1]],
  2: [[0, 2], [2, 0]],
  3: [[0, 2], [1, 1], [2, 0]],
  4: [[0, 0], [0, 2], [2, 0], [2, 2]],
  5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
  6: [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2]],
};

function DieFace({ value, size = 36, used = false }: {
  value: number; size?: number; used?: boolean;
}) {
  const pips = PIP_LAYOUTS[value] ?? PIP_LAYOUTS[1];
  const pad = size * 0.2;
  const pipR = size * 0.09;
  const step = (size - 2 * pad) / 2;
  const r = size * 0.18;
  return (
    <div style={{
      width: size, height: size, borderRadius: r,
      background: used
        ? 'linear-gradient(145deg, #3a3a48, #2e2e3c)'
        : 'linear-gradient(145deg, #ffffff, #e8e4de)',
      border: used ? '1px solid #4a4a5a' : '1px solid rgba(180,175,165,0.6)',
      boxShadow: used
        ? `inset 0 1px 3px rgba(0,0,0,0.3), 0 1px 2px rgba(0,0,0,0.2)`
        : `0 ${size * 0.06}px ${size * 0.15}px rgba(0,0,0,0.35), 0 ${size * 0.02}px ${size * 0.04}px rgba(0,0,0,0.2), inset 0 1px 1px rgba(255,255,255,0.6)`,
      position: 'relative', flexShrink: 0,
      transition: 'opacity 0.3s',
      overflow: 'hidden',
    }}>
      {/* Glossy highlight */}
      {!used && <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, height: '45%',
        borderRadius: `${r}px ${r}px 0 0`,
        background: 'linear-gradient(180deg, rgba(255,255,255,0.35) 0%, rgba(255,255,255,0) 100%)',
        pointerEvents: 'none',
      }} />}
      {pips.map(([col, row], i) => (
        <div key={i} style={{
          position: 'absolute',
          width: pipR * 2, height: pipR * 2, borderRadius: '50%',
          background: used
            ? '#5a5a6a'
            : 'radial-gradient(circle at 35% 35%, #3a3a3a, #111111)',
          boxShadow: used ? 'inset 0 1px 1px rgba(0,0,0,0.3)' : 'inset 0 1px 2px rgba(0,0,0,0.5), 0 0.5px 0 rgba(255,255,255,0.15)',
          left: pad + col * step - pipR,
          top: pad + row * step - pipR,
        }} />
      ))}
    </div>
  );
}

/* ── Tank icon (canvas-rendered for winner board / UI) ─────────────── */
function TankIcon({ color, size = 48 }: { color: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const S = size;
    ctx.save();
    ctx.translate(S / 2, S / 2);
    // Point the barrel to the right
    ctx.rotate(0);

    const hullW = S * 0.72;
    const hullH = S * 0.52;
    const hullR = S * 0.08;

    // Drop shadow
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = S * 0.08;
    ctx.shadowOffsetY = S * 0.04;

    // Hull base
    ctx.fillStyle = darkenColor(color, 0.4);
    roundRect(ctx, -hullW / 2, -hullH / 2 + 1, hullW, hullH, hullR);
    ctx.fill();

    // Hull main
    ctx.fillStyle = color;
    roundRect(ctx, -hullW / 2, -hullH / 2, hullW, hullH, hullR);
    ctx.fill();

    // Hull highlight
    ctx.fillStyle = lightenColor(color, 0.25);
    roundRect(ctx, -hullW / 2 + 2, -hullH / 2 + 1, hullW - 4, hullH * 0.35, hullR);
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Tracks
    const trackW = hullW * 0.92;
    const trackH = S * 0.09;
    const trackY = hullH / 2 - trackH + 1;
    for (const side of [-1, 1]) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      roundRect(ctx, -trackW / 2, side * trackY - trackH / 2, trackW, trackH, trackH / 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 0.5;
      for (let tx = -trackW / 2 + 3; tx < trackW / 2; tx += S * 0.08) {
        ctx.beginPath();
        ctx.moveTo(tx, side * trackY - trackH / 2 + 1);
        ctx.lineTo(tx, side * trackY + trackH / 2 - 1);
        ctx.stroke();
      }
    }

    // Turret
    const turretR = S * 0.2;
    ctx.fillStyle = darkenColor(color, 0.15);
    ctx.beginPath();
    ctx.arc(0, 0, turretR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = lightenColor(color, 0.15);
    ctx.beginPath();
    ctx.arc(-turretR * 0.15, -turretR * 0.2, turretR * 0.6, 0, Math.PI * 2);
    ctx.fill();

    // Gun barrel
    const barrelLen = S * 0.48;
    const barrelW = S * 0.09;
    ctx.fillStyle = darkenColor(color, 0.3);
    roundRect(ctx, turretR * 0.4, -barrelW / 2, barrelLen, barrelW, barrelW / 3);
    ctx.fill();
    ctx.fillStyle = lightenColor(color, 0.1);
    ctx.fillRect(turretR * 0.4 + 1, -barrelW / 2 + 1, barrelLen - 2, barrelW * 0.35);
    // Muzzle
    ctx.fillStyle = darkenColor(color, 0.5);
    roundRect(ctx, turretR * 0.4 + barrelLen - S * 0.05, -barrelW / 2 - 0.5, S * 0.05, barrelW + 1, 1);
    ctx.fill();

    // Hull outline
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 1;
    roundRect(ctx, -hullW / 2, -hullH / 2, hullW, hullH, hullR);
    ctx.stroke();

    ctx.restore();
  }, [color, size]);

  return <canvas ref={ref} style={{ width: size, height: size }} />;
}

/* ── Canvas helpers for tank rendering ──────────────────────────────── */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function parseColor(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}

function darkenColor(hex: string, amount: number): string {
  const [r, g, b] = parseColor(hex);
  const f = 1 - amount;
  return `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;
}

function lightenColor(hex: string, amount: number): string {
  const [r, g, b] = parseColor(hex);
  return `rgb(${Math.min(255, Math.round(r + (255 - r) * amount))},${Math.min(255, Math.round(g + (255 - g) * amount))},${Math.min(255, Math.round(b + (255 - b) * amount))})`;
}

interface TankPublic {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  direction: Direction;
  lastRoll: [number, number] | null;
  usedDice: [boolean, boolean];
  score: number;
  turnPhase: string;
  inactive?: boolean;
  team?: 'rules' | 'llm';
}

const TEAM_COLOR: Record<string, string> = { rules: '#4ecdc4', llm: '#ff6b6b' };
const TEAM_LABEL: Record<string, string> = { rules: 'RULES', llm: 'LLM' };

interface ShotAnim {
  fromTankId: string;
  path: { x: number; y: number }[];
  hit: boolean;
  hitTankId?: string;
}

interface MoveAnim {
  tankId: string;
  path: { x: number; y: number }[];
}

interface GameEvent {
  type: string;
  seq: number;
  message: string;
  timestamp: number;
  shotData?: ShotAnim;
  moveData?: MoveAnim;
}

interface GameState {
  status: 'lobby' | 'running' | 'ended';
  currentTurnId: string | null;
  tanks: Record<string, TankPublic>;
  events: GameEvent[];
  winner?: string;
  turnStartedAt?: number;
  turnOrder?: string[];
  mode?: 'ffa' | 'team';
  winnerTeam?: 'rules' | 'llm';
  dicePool?: Record<string, { team: string; roll: [number, number]; used: [boolean, boolean]; rolledByTankId: string }>;
}

type AnimQueueItem =
  | { type: 'shot'; data: ShotAnim }
  | { type: 'move'; data: MoveAnim };

interface LiveShot {
  anim: ShotAnim;
  step: number;
  blinkOn: boolean;
  done: boolean;
}

interface LiveMove {
  anim: MoveAnim;
  step: number;
  done: boolean;
}

interface HitBlink {
  tankId: string;
  tankSnapshot: TankPublic;
  count: number;
  on: boolean;
}

export default function Dashboard() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [connected, setConnected] = useState(false);

  const [turnTimeLeft, setTurnTimeLeft] = useState<number | null>(null);

  const liveShotRef = useRef<LiveShot | null>(null);
  const liveMoveRef = useRef<LiveMove | null>(null);
  const hitBlinkRef = useRef<HitBlink | null>(null);
  const animQueueRef = useRef<AnimQueueItem[]>([]);
  const lastEventSeqRef = useRef(0);
  const initializedRef = useRef(false);
  const animFrameRef = useRef<number>(0);
  const pendingStateRef = useRef<GameState | null>(null);
  const lastAnimTankIdRef = useRef('');
  const turnPauseMsRef = useRef(0);

  // Synchronous mirror of gameState for the canvas draw loop.
  // React state updates are async (batched), so the draw loop would
  // read stale positions between ref clears and re-renders. This ref
  // is updated in lockstep with setGameState so the canvas always has
  // the latest positions without waiting for React.
  const gameStateRef = useRef<GameState | null>(null);
  const applyState = (s: GameState) => {
    gameStateRef.current = s;
    setGameState(s);
  };

  const isAnimBusy = () =>
    !!(liveShotRef.current || liveMoveRef.current || hitBlinkRef.current
       || animQueueRef.current.length > 0 || turnPauseMsRef.current > 0);

  // Apply pending state with position patching - tanks with pending move
  // animations are shown at their pre-move position to prevent flash
  const flushPendingState = () => {
    if (!pendingStateRef.current) return;
    const s = pendingStateRef.current;
    const patched = { ...s, tanks: { ...s.tanks } };
    for (const item of animQueueRef.current) {
      if (item.type === 'move') {
        const anim = item.data as MoveAnim;
        const tank = patched.tanks[anim.tankId];
        if (tank && anim.path.length > 0) {
          patched.tanks[anim.tankId] = { ...tank, x: anim.path[0].x, y: anim.path[0].y };
        }
      }
    }
    // Also patch for the currently playing move animation
    const lm = liveMoveRef.current;
    if (lm && lm.anim.path.length > 0) {
      const tank = patched.tanks[lm.anim.tankId];
      if (tank) {
        patched.tanks[lm.anim.tankId] = { ...tank, x: lm.anim.path[lm.step].x, y: lm.anim.path[lm.step].y };
      }
    }
    applyState(patched);
    pendingStateRef.current = null;
  };

  // ── SSE connection ──────────────────────────────────────────────────────
  useEffect(() => {
    let es: EventSource;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      es = new EventSource('/api/events');
      es.onopen = () => setConnected(true);
      es.onerror = () => {
        setConnected(false);
        es.close();
        retry = setTimeout(connect, 2000);
      };
      es.onmessage = (e) => {
        try {
          const raw = JSON.parse(e.data);
          if (!raw || !raw.tanks) return;
          const state: GameState = raw;

          const events = state.events ?? [];
          if (!initializedRef.current) {
            initializedRef.current = true;
            if (events.length > 0) lastEventSeqRef.current = events[0].seq ?? 0;
            applyState(state);
            return;
          }

          // Scan for new events with animation data (events are newest-first)
          const newAnims: AnimQueueItem[] = [];
          for (const ev of events) {
            if ((ev.seq ?? 0) <= lastEventSeqRef.current) break;
            if (ev.shotData) newAnims.push({ type: 'shot', data: ev.shotData });
            if (ev.moveData) newAnims.push({ type: 'move', data: ev.moveData });
          }

          // Always track the latest seq even when no animations were extracted
          if (events.length > 0) {
            lastEventSeqRef.current = events[0].seq ?? 0;
          }

          if (newAnims.length > 0) {
            newAnims.reverse();
            animQueueRef.current.push(...newAnims);
          }

          // Always buffer state while animations are queued or playing —
          // scoreboard and canvas must never be out of sync
          if (isAnimBusy()) {
            pendingStateRef.current = state;
          } else {
            applyState(state);
            pendingStateRef.current = null;
          }
        } catch { /* ignore parse errors */ }
      };
    };

    connect();
    return () => { es?.close(); clearTimeout(retry); };
  }, []);

  // ── Advance shot dot step every 200ms ────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => {
      const ls = liveShotRef.current;
      if (!ls || ls.done) return;
      ls.blinkOn = !ls.blinkOn;
      if (ls.step < ls.anim.path.length - 1) {
        ls.step += 1;
      } else {
        ls.done = true;
        if (ls.anim.hit && ls.anim.hitTankId) {
          const victim = gameStateRef.current?.tanks[ls.anim.hitTankId];
          if (victim) {
            hitBlinkRef.current = { tankId: ls.anim.hitTankId, tankSnapshot: { ...victim }, count: 0, on: false };
          }
        }
        setTimeout(() => { liveShotRef.current = null; }, 1000);
      }
    }, 200);
    return () => clearInterval(id);
  }, []);

  // ── Advance move step every 260ms ──────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => {
      const lm = liveMoveRef.current;
      if (!lm || lm.done) return;
      if (lm.step < lm.anim.path.length - 1) {
        lm.step += 1;
      } else {
        lm.done = true;
        const finalPos = lm.anim.path[lm.anim.path.length - 1];
        const moveTankId = lm.anim.tankId;
        setTimeout(() => {
          const gs = gameStateRef.current;
          if (gs && gs.tanks[moveTankId]) {
            gameStateRef.current = {
              ...gs,
              tanks: {
                ...gs.tanks,
                [moveTankId]: { ...gs.tanks[moveTankId], x: finalPos.x, y: finalPos.y },
              },
            };
          }
          liveMoveRef.current = null;
        }, 500);
      }
    }, 260);
    return () => clearInterval(id);
  }, []);

  // ── Hit blink timer: 5 blinks (10 toggles × 120ms) ─────────────────────
  useEffect(() => {
    const id = setInterval(() => {
      const hb = hitBlinkRef.current;
      if (!hb) return;
      hb.on = !hb.on;
      hb.count += 1;
      if (hb.count >= 10) {
        hitBlinkRef.current = null;
      }
    }, 120);
    return () => clearInterval(id);
  }, []);

  // ── Animation queue processor ─────────────────────────────────────────
  // Dequeues next animation only after current finishes + turn transition pause
  useEffect(() => {
    const id = setInterval(() => {
      // Current animation still playing?
      if (liveShotRef.current || liveMoveRef.current || hitBlinkRef.current) return;

      // Turn transition pause counting down?
      if (turnPauseMsRef.current > 0) {
        turnPauseMsRef.current -= 50;
        if (turnPauseMsRef.current <= 0) {
          flushPendingState();
        }
        return;
      }

      // Queue empty — flush any pending state
      const next = animQueueRef.current[0];
      if (!next) {
        flushPendingState();
        return;
      }

      // Detect turn transition — different player than last animation
      const nextTankId = next.type === 'shot'
        ? (next.data as ShotAnim).fromTankId
        : (next.data as MoveAnim).tankId;

      if (lastAnimTankIdRef.current && nextTankId !== lastAnimTankIdRef.current) {
        lastAnimTankIdRef.current = nextTankId;
        turnPauseMsRef.current = 1000; // visible gap between players
        return;
      }

      // Start next animation
      lastAnimTankIdRef.current = nextTankId;
      animQueueRef.current.shift();
      if (next.type === 'shot') {
        liveShotRef.current = { anim: next.data as ShotAnim, step: 0, blinkOn: true, done: false };
      } else {
        liveMoveRef.current = { anim: next.data as MoveAnim, step: 0, done: false };
      }
    }, 50);
    return () => clearInterval(id);
  }, []);

  // ── Turn countdown timer ─────────────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => {
      if (gameState?.status === 'running' && gameState.turnStartedAt) {
        const elapsed = Date.now() - gameState.turnStartedAt;
        const remaining = Math.max(0, 60000 - elapsed);
        setTurnTimeLeft(remaining);
      } else {
        setTurnTimeLeft(null);
      }
    }, 500);
    return () => clearInterval(id);
  }, [gameState?.status, gameState?.turnStartedAt]);

  // ── Canvas draw loop ────────────────────────────────────────────────────
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Retina/HiDPI: scale canvas buffer, keep CSS size at logical pixels
    const dpr = window.devicePixelRatio || 1;
    const logicalW = GRID * CELL;
    const logicalH = GRID * CELL;
    if (canvas.width !== logicalW * dpr || canvas.height !== logicalH * dpr) {
      canvas.width = logicalW * dpr;
      canvas.height = logicalH * dpr;
    }
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const state = gameStateRef.current;

    // Background
    ctx.fillStyle = '#0a0a14';
    ctx.fillRect(0, 0, GRID * CELL, GRID * CELL);

    // Thin neon grid mesh
    ctx.strokeStyle = 'rgba(0, 255, 200, 0.18)';
    ctx.lineWidth = 0.5;
    for (let i = 1; i < GRID; i++) {
      ctx.beginPath(); ctx.moveTo(i * CELL, 0); ctx.lineTo(i * CELL, GRID * CELL); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * CELL); ctx.lineTo(GRID * CELL, i * CELL); ctx.stroke();
    }

    // Neon arena boundary
    ctx.save();
    ctx.shadowColor = '#00ffc8';
    ctx.shadowBlur = 12;
    ctx.strokeStyle = '#00ffc8';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, GRID * CELL, GRID * CELL);
    // Second pass for extra glow intensity
    ctx.shadowBlur = 24;
    ctx.strokeStyle = 'rgba(0, 255, 200, 0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0, 0, GRID * CELL, GRID * CELL);
    ctx.restore();

    if (!state) { ctx.restore(); animFrameRef.current = requestAnimationFrame(draw); return; }

    // Draw active tank last so its barrel is visible in head-to-head
    const tanks = Object.values(state.tanks).sort((a, b) => {
      if (a.id === state.currentTurnId) return 1;
      if (b.id === state.currentTurnId) return -1;
      return 0;
    });

    // Get move animation state for position override
    const lm = liveMoveRef.current;

    // Hit blink state - if the victim was eliminated from state, add snapshot to draw list
    const hb = hitBlinkRef.current;
    if (hb && !state.tanks[hb.tankId]) {
      tanks.unshift(hb.tankSnapshot);
    }

    for (const tank of tanks) {

      // Override position if this tank is being animated (including linger)
      let drawX = tank.x;
      let drawY = tank.y;
      if (lm && lm.anim.tankId === tank.id && lm.step < lm.anim.path.length) {
        drawX = lm.anim.path[lm.step].x;
        drawY = lm.anim.path[lm.step].y;
      }

      const px = drawX * CELL;
      const py = drawY * CELL;
      const isCurrentTurn = state.currentTurnId === tank.id;
      const tankColor = tank.inactive ? '#555555' : tank.color;
      const { dx, dy } = DIRECTIONS[tank.direction];

      // Compute rotation angle from direction vector
      const angle = Math.atan2(dy, dx);

      ctx.save();
      ctx.translate(px + CELL / 2, py + CELL / 2);
      ctx.rotate(angle);

      const S = CELL * 1.45;

      // ── Hull (rounded rectangle, slightly wider than tall) ──
      const hullW = S * 0.78;
      const hullH = S * 0.58;
      const hullR = S * 0.08;

      // Subtle glow behind active tank
      if (isCurrentTurn && state.status === 'running') {
        ctx.shadowColor = tankColor;
        ctx.shadowBlur = 14;
      }

      // Hull base (dark underside for depth)
      ctx.fillStyle = darkenColor(tankColor, 0.4);
      roundRect(ctx, -hullW / 2, -hullH / 2 + 1, hullW, hullH, hullR);
      ctx.fill();

      // Hull main
      ctx.fillStyle = tankColor;
      roundRect(ctx, -hullW / 2, -hullH / 2, hullW, hullH, hullR);
      ctx.fill();

      // Hull top highlight
      ctx.fillStyle = lightenColor(tankColor, 0.25);
      roundRect(ctx, -hullW / 2 + 2, -hullH / 2 + 1, hullW - 4, hullH * 0.35, hullR);
      ctx.fill();

      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;

      // ── Tracks (two dark strips along the sides) ──
      const trackW = hullW * 0.92;
      const trackH = S * 0.1;
      const trackY = hullH / 2 - trackH + 1;
      for (const side of [-1, 1]) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        roundRect(ctx, -trackW / 2, side * trackY - trackH / 2, trackW, trackH, trackH / 2);
        ctx.fill();
        // Track treads
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 0.5;
        for (let tx = -trackW / 2 + 3; tx < trackW / 2; tx += 4) {
          ctx.beginPath();
          ctx.moveTo(tx, side * trackY - trackH / 2 + 1);
          ctx.lineTo(tx, side * trackY + trackH / 2 - 1);
          ctx.stroke();
        }
      }

      // ── Turret (circle on top) ──
      const turretR = S * 0.22;
      ctx.fillStyle = darkenColor(tankColor, 0.15);
      ctx.beginPath();
      ctx.arc(0, 0, turretR, 0, Math.PI * 2);
      ctx.fill();
      // Turret highlight
      ctx.fillStyle = lightenColor(tankColor, 0.15);
      ctx.beginPath();
      ctx.arc(-turretR * 0.15, -turretR * 0.2, turretR * 0.6, 0, Math.PI * 2);
      ctx.fill();

      // ── Gun barrel (long rectangle extending forward from turret) ──
      const barrelLen = S * 0.55;
      const barrelW = S * 0.1;
      ctx.fillStyle = darkenColor(tankColor, 0.3);
      roundRect(ctx, turretR * 0.4, -barrelW / 2, barrelLen, barrelW, barrelW / 3);
      ctx.fill();
      // Barrel highlight
      ctx.fillStyle = lightenColor(tankColor, 0.1);
      ctx.fillRect(turretR * 0.4 + 1, -barrelW / 2 + 1, barrelLen - 2, barrelW * 0.35);
      // Muzzle ring
      ctx.fillStyle = darkenColor(tankColor, 0.5);
      roundRect(ctx, turretR * 0.4 + barrelLen - S * 0.06, -barrelW / 2 - 0.5, S * 0.06, barrelW + 1, 1);
      ctx.fill();

      // ── Hull edge outline ──
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      roundRect(ctx, -hullW / 2, -hullH / 2, hullW, hullH, hullR);
      ctx.stroke();

      ctx.restore();

      // ── Team ring (team mode only) ──
      if (state.mode === 'team' && tank.team && !tank.inactive) {
        ctx.save();
        ctx.strokeStyle = TEAM_COLOR[tank.team];
        ctx.lineWidth = 2;
        ctx.shadowColor = TEAM_COLOR[tank.team];
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(px + CELL / 2, py + CELL / 2, CELL * 0.62, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // ── Score badge on tank (drawn without rotation) ──
      const scX = px + CELL / 2;
      const scY = py + CELL / 2;
      const badgeR = CELL * 0.3;
      const isDanger = tank.score === 1 && state.status === 'running';
      const isBeingHit = hb && hb.tankId === tank.id;
      const hitFlashOn = isBeingHit && hb.on;

      // Badge background circle with status indicator
      ctx.save();
      if (isBeingHit) {
        // Flash between bright red and white during hit blink
        ctx.shadowColor = '#ef4444';
        ctx.shadowBlur = hitFlashOn ? 18 : 8;
        ctx.fillStyle = hitFlashOn ? '#ef4444' : '#ffffff';
      } else if (isDanger) {
        ctx.shadowColor = '#ef4444';
        ctx.shadowBlur = 12;
        ctx.fillStyle = '#dc2626';
      } else if (isCurrentTurn && state.status === 'running') {
        ctx.shadowColor = '#39ff14';
        ctx.shadowBlur = 12;
        ctx.fillStyle = '#16a34a';
      } else {
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
      }
      ctx.beginPath();
      ctx.arc(scX, scY, isBeingHit ? badgeR * 1.15 : badgeR, 0, Math.PI * 2);
      ctx.fill();

      // Bright ring on the badge for active/danger
      if (isBeingHit) {
        ctx.strokeStyle = hitFlashOn ? '#ffffff' : '#fca5a5';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (isDanger) {
        ctx.strokeStyle = '#fca5a5';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (isCurrentTurn && state.status === 'running') {
        ctx.strokeStyle = '#86efac';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();

      // Score text
      ctx.font = `bold ${Math.floor(CELL * 0.32)}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isBeingHit ? (hitFlashOn ? '#ffffff' : '#1a1a1a') : '#ffffff';
      ctx.fillText(`${tank.score}`, scX, scY);
    }

    // ── Shot animation ───────────────────────────────────────────────
    const ls = liveShotRef.current;
    if (ls && ls.anim.path.length > 0) {
      const cell = ls.anim.path[ls.step];
      const isLast = ls.step === ls.anim.path.length - 1;
      const isHit = isLast && ls.anim.hit;
      const isMiss = isLast && !ls.anim.hit;

      for (let i = 0; i < ls.step; i++) {
        const tc = ls.anim.path[i];
        ctx.beginPath();
        ctx.arc(tc.x * CELL + CELL / 2, tc.y * CELL + CELL / 2, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,220,100,0.2)';
        ctx.fill();
      }

      const dotR = isLast ? Math.floor(CELL * 0.22) : Math.floor(CELL * 0.14);
      let dotColor: string;
      if (isHit) dotColor = ls.blinkOn ? '#ef4444' : '#f87171';
      else if (isMiss) dotColor = '#4b5563';
      else dotColor = ls.blinkOn ? '#fbbf24' : '#f59e0b';

      ctx.beginPath();
      ctx.arc(cell.x * CELL + CELL / 2, cell.y * CELL + CELL / 2, dotR, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (isHit && ls.anim.hitTankId) {
        const victim = state.tanks[ls.anim.hitTankId];
        if (victim) {
          ctx.fillStyle = ls.blinkOn ? 'rgba(239,68,68,0.4)' : 'rgba(239,68,68,0.12)';
          ctx.fillRect(victim.x * CELL, victim.y * CELL, CELL, CELL);
        }
      }
    }

    ctx.restore();
    animFrameRef.current = requestAnimationFrame(draw);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    animFrameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animFrameRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Sidebar data ─────────────────────────────────────────────────────
  const sortedTanks = gameState
    ? Object.values(gameState.tanks)
    : [];

  const totalTanks = sortedTanks.length;

  const tankStats: Record<string, { hits: number; misses: number; moves: number }> = {};
  for (const tank of sortedTanks) {
    tankStats[tank.id] = { hits: 0, misses: 0, moves: 0 };
  }
  for (const ev of gameState?.events ?? []) {
    for (const tank of sortedTanks) {
      if (ev.type === 'fire_hit' && ev.message.includes(tank.name + ' HIT')) tankStats[tank.id].hits++;
      if (ev.type === 'fire_miss' && ev.message.includes(tank.name + ' fired')) tankStats[tank.id].misses++;
      if (ev.type === 'move' && ev.message.includes(tank.name + ' moved')) tankStats[tank.id].moves++;
    }
  }

  const eventTypeColor: Record<string, string> = {
    fire_hit: '#ef4444',
    fire_miss: '#6b7280',
    move: '#34d399',
    move_blocked: '#4b5563',
    rotate: '#fbbf24',
    roll: '#a78bfa',
    start: '#6ee7b7',
    eliminated: '#dc2626',
    kicked: '#dc2626',
    turn_skip: '#f97316',
    end: '#fb923c',
    register: '#38bdf8',
    reset: '#38bdf8',
  };

  const statusColor = gameState?.status === 'running' ? '#34d399' : gameState?.status === 'ended' ? '#ef4444' : '#fbbf24';

  // ── Leaderboard row renderer (shared by FFA list and team-grouped list) ──
  const renderTankRow = (tank: TankPublic, i: number) => {
    const stats = tankStats[tank.id] ?? { hits: 0, misses: 0, moves: 0 };
    const isActive = gameState?.currentTurnId === tank.id;
    const accuracy = stats.hits + stats.misses > 0
      ? Math.round((stats.hits / (stats.hits + stats.misses)) * 100)
      : 0;
    return (
      <div key={tank.id} style={{
        display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6,
        padding: '10px 10px', borderRadius: 8,
        background: isActive ? `${tank.inactive ? '#555555' : tank.color}18` : 'transparent',
        border: isActive ? `1px solid ${tank.inactive ? '#555555' : tank.color}40` : '1px solid transparent',
        opacity: tank.inactive ? 0.5 : 1,
        transition: 'all 0.3s',
      }}>
        <div style={{
          width: 28, minWidth: 28, textAlign: 'center',
          fontSize: 12, fontWeight: 700, color: i === 0 ? '#fbbf24' : i === 1 ? '#9ca3af' : i === 2 ? '#b45309' : '#4b5563',
          fontFamily: 'monospace',
        }}>{i + 1}</div>
        <TankIcon color={tank.inactive ? '#555555' : tank.color} size={56} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            color: isActive ? '#ffffff' : '#e2e8f0',
          }}>
            {tank.name}
            {isActive && tank.lastRoll && (
              <span style={{ marginLeft: 8, display: 'inline-flex', gap: 3, verticalAlign: 'middle' }}>
                <DieFace value={tank.lastRoll[0]} size={18} used={tank.usedDice[0]} />
                <DieFace value={tank.lastRoll[1]} size={18} used={tank.usedDice[1]} />
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, color: '#4b5563', marginTop: 2, fontFamily: 'monospace' }}>
            ({tank.x},{tank.y}) {tank.direction}
            {(stats.hits + stats.misses) > 0 && <span> | {accuracy}% acc</span>}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{
            fontWeight: 700, fontSize: 20, fontFamily: 'monospace', color: tank.inactive ? '#555555' : tank.color,
            lineHeight: 1,
          }}>{tank.score}</div>
          <div style={{ fontSize: 12, color: '#4b5563', fontFamily: 'monospace', marginTop: 2 }}>
            {stats.hits}H {stats.misses}M
          </div>
        </div>
      </div>
    );
  };

  // ── Team squad info block (left = rules, right = llm) ──
  const renderTeamSection = (team: 'rules' | 'llm') => {
    const color = TEAM_COLOR[team];
    const teamTanks = sortedTanks.filter((t) => t.team === team);
    const teamScore = teamTanks.reduce((s, t) => s + t.score, 0);
    const aliveCount = teamTanks.filter((t) => !t.inactive).length;
    const pool = gameState?.mode === 'team' ? gameState.dicePool?.[team] : undefined;
    return (
      <div>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6,
        }}>
          <span style={{ fontSize: 14, fontWeight: 700, color, letterSpacing: 2 }}>
            {TEAM_LABEL[team]} TEAM
          </span>
          <span style={{ fontSize: 11, fontFamily: 'monospace', color: '#6b7280' }}>
            {aliveCount}/{teamTanks.length} alive
          </span>
        </div>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
          fontSize: 11, color: '#4b5563', letterSpacing: 1,
        }}>
          <span>SQUAD SCORE</span>
          <span style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color, letterSpacing: 0 }}>
            {teamScore} pts
          </span>
        </div>
        {pool && gameState?.status === 'running' && (
          <div style={{
            marginTop: 10, padding: '6px 10px', borderRadius: 6,
            display: 'flex', alignItems: 'center', gap: 10,
            background: `${color}10`, border: `1px solid ${color}30`,
          }}>
            <span style={{ fontSize: 10, fontWeight: 700, color, letterSpacing: 1 }}>TEAM DICE</span>
            <DieFace value={pool.roll[0]} size={22} used={pool.used[0]} />
            <DieFace value={pool.roll[1]} size={22} used={pool.used[1]} />
          </div>
        )}
        <div style={{ marginTop: 14 }}>
          {teamTanks.length === 0 && (
            <div style={{ color: '#374151', fontSize: 13, padding: '10px 0' }}>No tanks on this team</div>
          )}
          {teamTanks.map((tank) => renderTankRow(tank, sortedTanks.indexOf(tank)))}
        </div>
      </div>
    );
  };

  const isTeam = gameState?.mode === 'team';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#08080f', color: '#c8d0de' }}>

      {/* ── Header ── */}
      <header style={{
        background: 'linear-gradient(180deg, #10101c 0%, #0c0c16 100%)',
        borderBottom: '1px solid #1a1a2a',
        padding: '14px 28px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ fontSize: 18, fontWeight: 600, color: '#e2e8f0', letterSpacing: 3, textTransform: 'uppercase' }}>
            Tank Battle Arena
          </span>
          <span style={{
            fontSize: 12, color: '#4b5563', border: '1px solid #1f2937', borderRadius: 4, padding: '2px 8px',
            fontFamily: 'monospace', letterSpacing: 1,
          }}>20x20</span>
          {gameState?.mode === 'team' && (() => {
            const rulesN = Object.values(gameState.tanks).filter((t) => t.team === 'rules').length;
            const llmN = Object.values(gameState.tanks).filter((t) => t.team === 'llm').length;
            return (
              <span style={{
                fontSize: 12, border: '1px solid #2a2a4e', borderRadius: 4, padding: '2px 8px',
                fontFamily: 'monospace', letterSpacing: 1,
              }}>
                <span style={{ color: TEAM_COLOR.rules }}>TEAM {rulesN}v{llmN}</span>
              </span>
            );
          })()}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24, fontSize: 13 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{
              width: 6, height: 6, borderRadius: '50%',
              background: connected ? '#34d399' : '#ef4444',
              boxShadow: connected ? '0 0 6px #34d399' : '0 0 6px #ef4444',
            }} />
            <span style={{ color: '#6b7280' }}>{connected ? 'Connected' : 'Reconnecting'}</span>
          </div>
          <div style={{ width: 1, height: 16, background: '#1f2937' }} />
          <span style={{ color: '#6b7280' }}>Tanks <span style={{ color: '#a78bfa', fontWeight: 600, fontFamily: 'monospace' }}>{totalTanks}</span></span>
          <div style={{ width: 1, height: 16, background: '#1f2937' }} />
          <span style={{ color: '#6b7280' }}>Status{' '}
            <span style={{ color: statusColor, fontWeight: 600, textTransform: 'uppercase', fontSize: 12, letterSpacing: 1 }}>
              {gameState?.status ?? '...'}
            </span>
          </span>
          {gameState?.status === 'ended' && gameState.winner && (
            <>
              <div style={{ width: 1, height: 16, background: '#1f2937' }} />
              <span style={{ color: '#fbbf24', fontWeight: 600 }}>Winner: {gameState.winner}</span>
            </>
          )}
        </div>
      </header>

      {/* ── Body ── */}
      <div className="arena-body" style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>

        {/* ── Left team panel (team mode: RULES) ── */}
        {isTeam && (
          <aside className="arena-team-panel arena-team-left" aria-label="Rules team information" style={{
            width: 288, flexShrink: 0,
            background: 'linear-gradient(180deg, #0e0e1a 0%, #0a0a14 100%)',
            borderRight: '1px solid #1a1a2a',
            overflowY: 'auto', padding: '18px 16px',
          }}>
            {renderTeamSection('rules')}
          </aside>
        )}

        {/* ── Grid canvas ── */}
        <main className="arena-canvas-area" aria-label="Battle arena grid" style={{
          flex: 1, overflow: 'auto', padding: 20, background: '#08080f',
          display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        }}>
          <canvas
            ref={canvasRef}
            style={{
              display: 'block', cursor: 'default',
              width: GRID * CELL, height: GRID * CELL,
              maxWidth: '100%', aspectRatio: '1 / 1',
              border: '1px solid #161625',
              borderRadius: 4,
            }}
          />
        </main>

        {/* ── Right sidebar (team mode: LLM; FFA: full leaderboard) ── */}
        <aside className={`arena-sidebar${isTeam ? ' arena-team-right' : ''}`} aria-label="Game information" style={{
          width: isTeam ? 288 : 360, flexShrink: 0,
          background: 'linear-gradient(180deg, #0e0e1a 0%, #0a0a14 100%)',
          borderLeft: '1px solid #1a1a2a',
          display: 'flex', flexDirection: 'column', overflowY: 'auto',
        }}>

          {/* Right team squad / FFA leaderboard */}
          <div style={{ padding: isTeam ? '18px 16px' : '18px 22px', borderBottom: '1px solid #151520', flexShrink: 0 }}>
            {isTeam ? (
              renderTeamSection('llm')
            ) : (
              <>
                <div style={{
                  fontSize: 12, fontWeight: 600, color: '#4b5563', letterSpacing: 3,
                  marginBottom: 14, textTransform: 'uppercase',
                }}>Leaderboard</div>
                {sortedTanks.map((tank, i) => renderTankRow(tank, i))}
                {sortedTanks.length === 0 && (
                  <div style={{ color: '#374151', fontSize: 13, padding: '12px 0' }}>Waiting for tanks to register...</div>
                )}
              </>
            )}
          </div>

          {/* Current turn */}
          {gameState?.status === 'running' && gameState.currentTurnId && (() => {
            const tank = gameState.tanks[gameState.currentTurnId];
            if (!tank) return null;
            return (
              <div style={{ padding: '16px 22px', borderBottom: '1px solid #151520' }}>
                <div style={{
                  fontSize: 12, fontWeight: 600, color: '#4b5563', letterSpacing: 3,
                  marginBottom: 10, textTransform: 'uppercase',
                }}>Active Turn</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                  <div style={{
                    width: 10, height: 10, borderRadius: 2, background: tank.color,
                    boxShadow: `0 0 8px ${tank.color}60`,
                  }} />
                  <span style={{ color: '#e2e8f0', fontWeight: 600, fontSize: 14 }}>{tank.name}</span>
                  <span style={{
                    fontSize: 12, color: '#a78bfa', background: '#a78bfa15',
                    padding: '1px 8px', borderRadius: 10, fontWeight: 500,
                  }}>{tank.turnPhase?.replace('_', ' ')}</span>
                </div>
                {/* Turn timer bar */}
                {turnTimeLeft !== null && (
                  <div style={{ marginBottom: 10 }}>
                    <div style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      fontSize: 11, marginBottom: 4,
                    }}>
                      <span style={{ color: '#4b5563' }}>Time</span>
                      <span style={{
                        fontFamily: 'monospace', fontWeight: 600,
                        color: turnTimeLeft < 10000 ? '#ef4444' : turnTimeLeft < 20000 ? '#fbbf24' : '#34d399',
                      }}>
                        {Math.ceil(turnTimeLeft / 1000)}s
                      </span>
                    </div>
                    <div style={{
                      height: 4, borderRadius: 2, background: '#1a1a2a', overflow: 'hidden',
                    }}>
                      <div style={{
                        height: '100%', borderRadius: 2,
                        width: `${Math.min(100, (turnTimeLeft / 60000) * 100)}%`,
                        background: turnTimeLeft < 10000 ? '#ef4444' : turnTimeLeft < 20000 ? '#fbbf24' : '#34d399',
                        transition: 'width 0.5s linear, background 0.3s',
                      }} />
                    </div>
                  </div>
                )}
                <div style={{
                  display: 'flex', gap: 16, fontSize: 12, color: '#6b7280', marginBottom: 8,
                }}>
                  <span>Pos <span style={{ color: '#34d399', fontFamily: 'monospace' }}>({tank.x},{tank.y})</span></span>
                  <span>Dir <span style={{ color: '#fbbf24', fontFamily: 'monospace' }}>{tank.direction}</span></span>
                  {gameState?.mode === 'team' && tank.team && (
                    <span style={{ color: TEAM_COLOR[tank.team], fontWeight: 700 }}>{TEAM_LABEL[tank.team]} TEAM</span>
                  )}
                </div>
                {tank.lastRoll && (() => {
                  // Team mode: show the team's shared dice pool when it belongs to this tank's turn
                  const pool = gameState?.mode === 'team' && tank.team
                    ? gameState.dicePool?.[tank.team]
                    : undefined;
                  const usePool = pool && pool.rolledByTankId === tank.id;
                  const roll = usePool ? pool.roll : tank.lastRoll;
                  const used = usePool ? pool.used : tank.usedDice;
                  return (
                    <div style={{ marginTop: 4 }}>
                      {usePool && (
                        <div style={{
                          fontSize: 10, color: TEAM_COLOR[tank.team!], letterSpacing: 2,
                          textTransform: 'uppercase', marginBottom: 6, fontWeight: 700,
                        }}>
                          {TEAM_LABEL[tank.team!]} team dice pool
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 10 }}>
                        {roll.map((val: number, i: number) => {
                          const isUsed = used[i];
                          return (
                            <div key={i} style={{
                              flex: 1, padding: '8px 0', borderRadius: 6,
                              display: 'flex', flexDirection: 'column', alignItems: 'center',
                              background: isUsed ? '#111118' : '#14142a',
                              border: `1px solid ${isUsed ? '#1a1a25' : '#2a2a4a'}`,
                            }}>
                              <div style={{
                                fontSize: 10, color: isUsed ? '#374151' : '#6b7280',
                                textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6,
                              }}>Die {i + 1}</div>
                              <DieFace value={val} size={36} used={isUsed} />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          {/* Event log */}
          <section aria-label="Event log" style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', padding: '16px 22px' }}>
            <div style={{
              fontSize: 12, fontWeight: 600, color: '#4b5563', letterSpacing: 3,
              marginBottom: 12, textTransform: 'uppercase',
            }}>Event Log</div>
            <div aria-live="polite" style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
              {(gameState?.events ?? []).slice(0, 30).map((ev, i) => (
                <div key={i} style={{
                  fontSize: 12, color: eventTypeColor[ev.type] ?? '#6b7280',
                  lineHeight: 1.6, padding: '4px 0',
                  borderBottom: '1px solid #0f0f18',
                  opacity: i < 3 ? 1 : i < 10 ? 0.8 : 0.5,
                }}>
                  {ev.message}
                </div>
              ))}
              {!gameState && <div style={{ color: '#374151', fontSize: 12 }}>Connecting to arena...</div>}
            </div>
          </section>

          {/* Legend */}
          <div style={{
            flexShrink: 0, padding: '14px 22px', borderTop: '1px solid #151520',
            fontSize: 12, color: '#374151', lineHeight: 2.2,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 1, background: '#4b5563' }} />
              Tank body
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: '#4b5563' }} />
              Barrel direction
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 1, border: '1.5px solid #fff' }} />
              Active turn
            </div>
          </div>
        </aside>
      </div>

      {/* ── Game-end celebration overlay ── */}
      {gameState?.status === 'ended' && gameState.winner && (
        <div className="arena-overlay" style={{
          position: 'fixed', inset: 0, zIndex: 100,
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          background: 'radial-gradient(ellipse at center, rgba(8,8,15,0.92) 0%, rgba(8,8,15,0.98) 100%)',
          backdropFilter: 'blur(8px)',
        }}>
          <div style={{
            fontSize: 14, fontWeight: 600, color: '#4b5563', letterSpacing: 6,
            textTransform: 'uppercase', marginBottom: 16,
          }}>Game Over</div>

          {/* Winner tank trophy */}
          {(() => {
            const winnerTank = sortedTanks[0];
            return winnerTank ? (
              <div style={{ marginBottom: 8 }}>
                <TankIcon color={winnerTank.color} size={100} />
              </div>
            ) : null;
          })()}

          <div style={{
            fontSize: 48, fontWeight: 800, letterSpacing: 2,
            color: gameState.winnerTeam ? TEAM_COLOR[gameState.winnerTeam] : '#fbbf24',
            textShadow: gameState.winnerTeam
              ? `0 0 40px ${TEAM_COLOR[gameState.winnerTeam]}80, 0 0 80px ${TEAM_COLOR[gameState.winnerTeam]}40`
              : '0 0 40px rgba(251,191,36,0.5), 0 0 80px rgba(251,191,36,0.2)',
            marginBottom: 8,
          }}>
            {gameState.winner}
          </div>
          <div style={{
            fontSize: 16, color: '#6b7280', marginBottom: 40,
          }}>
            {gameState.winnerTeam ? 'team wins the battle — enemy squad eliminated!' : 'wins the battle!'}
          </div>

          {/* Final scoreboard */}
          <div style={{
            display: 'flex', gap: 24, flexWrap: 'wrap', justifyContent: 'center',
            maxWidth: 700,
          }}>
            {sortedTanks.map((tank, i) => (
              <div key={tank.id} style={{
                background: '#0e0e1a', border: `1px solid ${i === 0 ? '#fbbf2440' : '#1a1a2a'}`,
                borderRadius: 12, padding: '16px 24px', textAlign: 'center', minWidth: 130,
                boxShadow: i === 0 ? '0 0 30px rgba(251,191,36,0.1)' : 'none',
              }}>
                <div style={{
                  fontSize: 12, fontWeight: 700, color: i === 0 ? '#fbbf24' : '#4b5563',
                  fontFamily: 'monospace', marginBottom: 8,
                }}>#{i + 1}</div>
                <div style={{ margin: '0 auto 10px', display: 'flex', justifyContent: 'center', opacity: tank.inactive ? 0.5 : 1 }}>
                  <TankIcon color={tank.inactive ? '#555555' : tank.color} size={i === 0 ? 56 : 44} />
                </div>
                <div style={{
                  fontSize: 14, fontWeight: 600, color: tank.inactive ? '#555555' : '#e2e8f0', marginBottom: 4,
                }}>{tank.name}</div>
                <div style={{
                  fontSize: 28, fontWeight: 800, fontFamily: 'monospace',
                  color: tank.inactive ? '#555555' : tank.color,
                }}>{tank.score}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
