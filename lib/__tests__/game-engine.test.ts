import { describe, it, expect } from 'vitest';
import {
  inGrid,
  getCirclePos,
  isCellOccupied,
  rollDice,
  canRotate,
  canMove,
  findValidMoveDirections,
  findValidRotations,
  findValidFiringDirections,
  computeValidActions,
  computeShot,
  computeMovePath,
  addEvent,
  advanceTurn,
  checkTurnTimeout,
  spawnTank,
  rememberTank,
  createInitialState,
  createFullLobbyState,
  buildRosterPreset,
  restoreFullLobby,
  buildTeamTurnOrder,
  checkVictory,
  teamAliveCount,
  rollForTank,
  consumeDie,
  GRID_SIZE,
  MIN_SPAWN_DISTANCE,
  ROTATION_CAP,
  TURN_TIMEOUT_MS,
} from '../game-engine';
import { Tank, GameState, Direction } from '../types';

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeTank(overrides: Partial<Tank> = {}): Tank {
  return {
    id: 'tank-1',
    name: 'TestTank',
    color: '#ff0000',
    x: 5,
    y: 5,
    direction: 'E' as Direction,
    lastRoll: null,
    usedDice: [false, false],
    score: 5,
    token: 'test-token',
    turnPhase: 'action',
    ...overrides,
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    status: 'running',
    currentTurnId: 'tank-1',
    turnIndex: 0,
    turnOrder: ['tank-1'],
    tanks: { 'tank-1': makeTank() },
    eventSeq: 0,
    events: [],
    ...overrides,
  };
}

// ── inGrid ──────────────────────────────────────────────────────────────────

describe('inGrid', () => {
  it('returns true for valid coordinates', () => {
    expect(inGrid(0, 0)).toBe(true);
    expect(inGrid(19, 19)).toBe(true);
    expect(inGrid(10, 10)).toBe(true);
  });

  it('returns false for out-of-bounds coordinates', () => {
    expect(inGrid(-1, 0)).toBe(false);
    expect(inGrid(0, -1)).toBe(false);
    expect(inGrid(20, 0)).toBe(false);
    expect(inGrid(0, 20)).toBe(false);
    expect(inGrid(20, 20)).toBe(false);
  });
});

// ── getCirclePos ────────────────────────────────────────────────────────────

describe('getCirclePos', () => {
  it('returns barrel position one cell in facing direction', () => {
    expect(getCirclePos(makeTank({ x: 5, y: 5, direction: 'E' }))).toEqual({ x: 6, y: 5 });
    expect(getCirclePos(makeTank({ x: 5, y: 5, direction: 'N' }))).toEqual({ x: 5, y: 4 });
    expect(getCirclePos(makeTank({ x: 5, y: 5, direction: 'SW' }))).toEqual({ x: 4, y: 6 });
  });
});

// ── isCellOccupied ──────────────────────────────────────────────────────────

describe('isCellOccupied', () => {
  const tanks = {
    't1': makeTank({ id: 't1', x: 3, y: 3 }),
    't2': makeTank({ id: 't2', x: 7, y: 7 }),
  };

  it('returns true when cell has a tank', () => {
    expect(isCellOccupied(3, 3, tanks)).toBe(true);
  });

  it('returns false when cell is empty', () => {
    expect(isCellOccupied(5, 5, tanks)).toBe(false);
  });

  it('excludes a specific tank by id', () => {
    expect(isCellOccupied(3, 3, tanks, 't1')).toBe(false);
  });
});

// ── rollDice ────────────────────────────────────────────────────────────────

describe('rollDice', () => {
  it('returns two values between 1 and 6', () => {
    for (let i = 0; i < 50; i++) {
      const [a, b] = rollDice();
      expect(a).toBeGreaterThanOrEqual(1);
      expect(a).toBeLessThanOrEqual(6);
      expect(b).toBeGreaterThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(6);
    }
  });
});

// ── canRotate ───────────────────────────────────────────────────────────────

describe('canRotate', () => {
  it('allows rotation when barrel stays in grid', () => {
    const tank = makeTank({ x: 10, y: 10 });
    expect(canRotate(tank, 'N', {}).valid).toBe(true);
    expect(canRotate(tank, 'SE', {}).valid).toBe(true);
  });

  it('blocks rotation when barrel goes off grid', () => {
    const tank = makeTank({ x: 0, y: 0 });
    expect(canRotate(tank, 'N', {}).valid).toBe(false);
    expect(canRotate(tank, 'W', {}).valid).toBe(false);
    expect(canRotate(tank, 'NW', {}).valid).toBe(false);
  });

  it('allows rotation when barrel points inward from edge', () => {
    const tank = makeTank({ x: 0, y: 0 });
    expect(canRotate(tank, 'E', {}).valid).toBe(true);
    expect(canRotate(tank, 'S', {}).valid).toBe(true);
    expect(canRotate(tank, 'SE', {}).valid).toBe(true);
  });
});

// ── canMove ─────────────────────────────────────────────────────────────────

describe('canMove', () => {
  it('allows a valid move on open grid', () => {
    const tank = makeTank({ x: 5, y: 5, direction: 'E' });
    const result = canMove(tank, 3, { 'tank-1': tank });
    expect(result.valid).toBe(true);
    expect(result.newX).toBe(8);
    expect(result.newY).toBe(5);
  });

  it('blocks move off grid', () => {
    const tank = makeTank({ x: 18, y: 5, direction: 'E' });
    const result = canMove(tank, 3, { 'tank-1': tank });
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('outside the grid');
  });

  it('blocks move to occupied destination', () => {
    const tank1 = makeTank({ id: 't1', x: 5, y: 5, direction: 'E' });
    const tank2 = makeTank({ id: 't2', x: 8, y: 5 });
    const tanks = { t1: tank1, t2: tank2 };
    const result = canMove(tank1, 3, tanks);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('occupied');
  });

  it('allows moving through (over) other tanks', () => {
    const tank1 = makeTank({ id: 't1', x: 5, y: 5, direction: 'E' });
    const tank2 = makeTank({ id: 't2', x: 6, y: 5 }); // in path but not at destination
    const tanks = { t1: tank1, t2: tank2 };
    const result = canMove(tank1, 3, tanks);
    expect(result.valid).toBe(true);
    expect(result.newX).toBe(8);
  });

  it('blocks move when barrel would go off grid', () => {
    const tank = makeTank({ x: 5, y: 5, direction: 'E' });
    const result = canMove(tank, 13, { 'tank-1': tank });
    // 5+13=18, barrel at 19 — still in grid. Try x=14, dice=5 → 19, barrel at 20
    const tank2 = makeTank({ x: 14, y: 5, direction: 'E' });
    const result2 = canMove(tank2, 5, { 'tank-1': tank2 });
    expect(result2.valid).toBe(false);
    expect(result2.reason).toContain('barrel');
  });
});

// ── findValidMoveDirections ─────────────────────────────────────────────────

describe('findValidMoveDirections', () => {
  it('returns directions with enough open space', () => {
    const tank = makeTank({ x: 10, y: 10, direction: 'E' });
    const dirs = findValidMoveDirections(tank, 3, { 'tank-1': tank });
    expect(dirs.length).toBeGreaterThan(0);
    expect(dirs).toContain('E');
    expect(dirs).toContain('W');
    expect(dirs).toContain('N');
    expect(dirs).toContain('S');
  });

  it('returns fewer directions near grid edge', () => {
    const tank = makeTank({ x: 1, y: 1, direction: 'E' });
    const dirs = findValidMoveDirections(tank, 3, { 'tank-1': tank });
    // Can't go N, W, NW, NE (barrel check), SW (barrel check)
    expect(dirs).not.toContain('N');
    expect(dirs).not.toContain('W');
  });
});

// ── computeShot ─────────────────────────────────────────────────────────────

describe('computeShot', () => {
  it('detects a hit when enemy is at landing cell (barrel = step 1)', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E' });
    // Die=3: shot lands at tank.x + 3 = (8,5)
    const target = makeTank({ id: 'target', x: 8, y: 5 });
    const tanks = { shooter, target };
    const shot = computeShot(shooter, 3, tanks);
    expect(shot.hit).toBe(true);
    expect(shot.hitTankId).toBe('target');
    expect(shot.path.length).toBe(3); // steps 1..3 from tank body
  });

  it('die=1 hits at barrel position (1 cell from tank)', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E' });
    const target = makeTank({ id: 'target', x: 6, y: 5 }); // barrel position
    const tanks = { shooter, target };
    const shot = computeShot(shooter, 1, tanks);
    expect(shot.hit).toBe(true);
    expect(shot.path.length).toBe(1);
  });

  it('reports miss when no enemy at landing', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E' });
    const tanks = { shooter };
    const shot = computeShot(shooter, 3, tanks);
    expect(shot.hit).toBe(false);
    expect(shot.hitTankId).toBeUndefined();
    expect(shot.path.length).toBe(3);
  });

  it('truncates path when shot goes off grid', () => {
    const shooter = makeTank({ id: 'shooter', x: 18, y: 5, direction: 'E' });
    // Die=3: steps 19, 20(off-grid) → only 1 cell in path
    const shot = computeShot(shooter, 3, { shooter });
    expect(shot.path.length).toBeLessThan(3); // truncated
    expect(shot.hit).toBe(false);
  });

  it('does not hit same-team allies in team battles', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E', team: 'rules' });
    const ally = makeTank({ id: 'ally', x: 8, y: 5, team: 'rules' });
    const shot = computeShot(shooter, 3, { shooter, ally });
    expect(shot.hit).toBe(false);
    expect(shot.hitTankId).toBeUndefined();
    expect(shot.path.length).toBe(3);
  });

  it('hits enemy-team tanks in team battles', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E', team: 'rules' });
    const ally = makeTank({ id: 'ally', x: 2, y: 5, team: 'rules' });
    const enemy = makeTank({ id: 'enemy', x: 8, y: 5, team: 'llm' });
    const shot = computeShot(shooter, 3, { shooter, ally, enemy });
    expect(shot.hit).toBe(true);
    expect(shot.hitTankId).toBe('enemy');
  });

  it('omits allies from valid firing targets in team battles', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E', team: 'rules' });
    const ally = makeTank({ id: 'ally', x: 8, y: 5, team: 'rules' });
    const directions = findValidFiringDirections(shooter, 3, { shooter, ally });
    expect(directions.find((d) => d.direction === 'E')?.target).toBeNull();
  });
});

// ── computeMovePath ─────────────────────────────────────────────────────────

describe('computeMovePath', () => {
  it('generates path from current position', () => {
    const tank = makeTank({ x: 5, y: 5, direction: 'E' });
    const move = computeMovePath(tank, 3);
    expect(move.tankId).toBe('tank-1');
    expect(move.path).toEqual([
      { x: 5, y: 5 },
      { x: 6, y: 5 },
      { x: 7, y: 5 },
      { x: 8, y: 5 },
    ]);
  });

  it('handles diagonal movement', () => {
    const tank = makeTank({ x: 5, y: 5, direction: 'SE' });
    const move = computeMovePath(tank, 2);
    expect(move.path).toEqual([
      { x: 5, y: 5 },
      { x: 6, y: 6 },
      { x: 7, y: 7 },
    ]);
  });
});

// ── addEvent ────────────────────────────────────────────────────────────────

describe('addEvent', () => {
  it('adds event to the front of the array', () => {
    const state = makeState();
    addEvent(state, { type: 'fire_hit', tankId: 'tank-1', tankName: 'Test', message: 'Hit!' });
    expect(state.events.length).toBe(1);
    expect(state.events[0].type).toBe('fire_hit');
    expect(state.events[0].seq).toBe(1);
  });

  it('increments seq', () => {
    const state = makeState();
    addEvent(state, { type: 'move', message: 'Move 1' });
    addEvent(state, { type: 'move', message: 'Move 2' });
    expect(state.events[0].seq).toBe(2);
    expect(state.events[1].seq).toBe(1);
  });

  it('caps events at 40', () => {
    const state = makeState();
    for (let i = 0; i < 50; i++) {
      addEvent(state, { type: 'move', message: `Move ${i}` });
    }
    expect(state.events.length).toBe(40);
  });
});

// ── advanceTurn ─────────────────────────────────────────────────────────────

describe('advanceTurn', () => {
  it('cycles to next tank in turn order', () => {
    const t1 = makeTank({ id: 't1', name: 'A' });
    const t2 = makeTank({ id: 't2', name: 'B' });
    const state = makeState({
      turnOrder: ['t1', 't2'],
      turnIndex: 0,
      currentTurnId: 't1',
      tanks: { t1, t2 },
    });
    advanceTurn(state);
    expect(state.currentTurnId).toBe('t2');
    expect(state.turnIndex).toBe(1);
  });

  it('wraps around to first tank', () => {
    const t1 = makeTank({ id: 't1', name: 'A' });
    const t2 = makeTank({ id: 't2', name: 'B' });
    const state = makeState({
      turnOrder: ['t1', 't2'],
      turnIndex: 1,
      currentTurnId: 't2',
      tanks: { t1, t2 },
    });
    advanceTurn(state);
    expect(state.currentTurnId).toBe('t1');
    expect(state.turnIndex).toBe(0);
  });

  it('rolls dice for the next tank', () => {
    const t1 = makeTank({ id: 't1' });
    const t2 = makeTank({ id: 't2' });
    const state = makeState({
      turnOrder: ['t1', 't2'],
      turnIndex: 0,
      tanks: { t1, t2 },
    });
    advanceTurn(state);
    const next = state.tanks['t2'];
    expect(next.lastRoll).not.toBeNull();
    expect(next.usedDice).toEqual([false, false]);
    expect(next.rotationsThisTurn).toBe(0);
    expect(next.turnPhase).toBe('action');
  });

  it('sets turnStartedAt', () => {
    const t1 = makeTank({ id: 't1' });
    const state = makeState({ turnOrder: ['t1'], tanks: { t1 } });
    advanceTurn(state);
    expect(state.turnStartedAt).toBeDefined();
    expect(typeof state.turnStartedAt).toBe('number');
  });
});

// ── checkTurnTimeout ────────────────────────────────────────────────────────

describe('checkTurnTimeout', () => {
  it('returns false if not running', () => {
    const state = makeState({ status: 'lobby' });
    expect(checkTurnTimeout(state)).toBe(false);
  });

  it('returns false if within timeout', () => {
    const state = makeState({ turnStartedAt: Date.now() - 1000 });
    expect(checkTurnTimeout(state)).toBe(false);
  });

  it('skips turn when timeout exceeded', () => {
    const t1 = makeTank({ id: 't1' });
    const t2 = makeTank({ id: 't2' });
    const t3 = makeTank({ id: 't3' });
    const state = makeState({
      turnOrder: ['t1', 't2', 't3'],
      turnIndex: 0,
      currentTurnId: 't1',
      turnStartedAt: Date.now() - TURN_TIMEOUT_MS - 1000,
      tanks: { t1, t2, t3 },
    });
    const result = checkTurnTimeout(state);
    expect(result).toBe(true);
    expect(state.currentTurnId).toBe('t2');
    expect(t1.inactive).toBe(true);
    // Should have a turn_skip event
    expect(state.events.some((e) => e.type === 'turn_skip')).toBe(true);
  });
});

// ── spawnTank ───────────────────────────────────────────────────────────────

describe('spawnTank', () => {
  it('creates a tank with correct properties', () => {
    const state = createInitialState();
    const tank = spawnTank(state, 'id-1', 'Blaster', 'token-123');
    expect(tank).not.toBeNull();
    expect(tank!.id).toBe('id-1');
    expect(tank!.name).toBe('Blaster');
    expect(tank!.token).toBe('token-123');
    expect(tank!.score).toBe(5);
    expect(inGrid(tank!.x, tank!.y)).toBe(true);
  });

  it('barrel is always within grid', () => {
    const state = createInitialState();
    for (let i = 0; i < 20; i++) {
      const tank = spawnTank(state, `id-${i}`, `Tank${i}`, `tok-${i}`);
      expect(tank).not.toBeNull();
      const barrel = getCirclePos(tank!);
      expect(inGrid(barrel.x, barrel.y)).toBe(true);
      state.tanks[tank!.id] = tank!;
    }
  });

  it('does not overlap with existing tanks', () => {
    const state = createInitialState();
    const positions = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const tank = spawnTank(state, `id-${i}`, `Tank${i}`, `tok-${i}`);
      expect(tank).not.toBeNull();
      const key = `${tank!.x},${tank!.y}`;
      expect(positions.has(key)).toBe(false);
      positions.add(key);
      state.tanks[tank!.id] = tank!;
    }
  });

  it('team mode: spawns randomly scattered in team home half', () => {
    const state = createInitialState();
    state.mode = 'team';
    state.teamSizes = { rules: 3, llm: 3 };
    state.teamRosters = { rules: [], llm: [] };

    // Spawn 3 rules team tanks
    for (let i = 0; i < 3; i++) {
      const tank = spawnTank(state, `r${i}`, `Rule${i}`, `tok-r${i}`, 'rules');
      expect(tank).not.toBeNull();
      expect(tank!.team).toBe('rules');
      expect(tank!.teamIndex).toBe(i);
      expect(tank!.y).toBeLessThan(10); // rules team spawns in top half
      state.tanks[tank!.id] = tank!;
      state.teamRosters!.rules.push(tank!.id);
    }

    // Spawn 3 llm team tanks
    for (let i = 0; i < 3; i++) {
      const tank = spawnTank(state, `l${i}`, `LLM${i}`, `tok-l${i}`, 'llm');
      expect(tank).not.toBeNull();
      expect(tank!.team).toBe('llm');
      expect(tank!.teamIndex).toBe(i);
      expect(tank!.y).toBeGreaterThanOrEqual(10); // llm team spawns in bottom half
      state.tanks[tank!.id] = tank!;
      state.teamRosters!.llm.push(tank!.id);
    }
  });

  it('team mode: uses team-specific color palettes', () => {
    const state = createInitialState();
    state.mode = 'team';
    state.teamSizes = { rules: 2, llm: 2 };
    state.teamRosters = { rules: [], llm: [] };

    const r1 = spawnTank(state, 'r1', 'R1', 'tok-r1', 'rules');
    state.tanks['r1'] = r1!;
    state.teamRosters!.rules.push('r1');

    const r2 = spawnTank(state, 'r2', 'R2', 'tok-r2', 'rules');
    state.tanks['r2'] = r2!;
    state.teamRosters!.rules.push('r2');

    const l1 = spawnTank(state, 'l1', 'L1', 'tok-l1', 'llm');
    state.tanks['l1'] = l1!;
    state.teamRosters!.llm.push('l1');

    const l2 = spawnTank(state, 'l2', 'L2', 'tok-l2', 'llm');
    state.tanks['l2'] = l2!;
    state.teamRosters!.llm.push('l2');

    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    expect(l1).not.toBeNull();
    expect(l2).not.toBeNull();

    // Rules team colors should be from TEAM_COLORS_RULES (cool tones)
    const rulesColors = [r1!.color, r2!.color];
    const allRulesColors = rulesColors.every(c =>
      ['#5DDFCE', '#7EB0FF', '#6CD4F0', '#78EDB8', '#70D9E8', '#8FE88C', '#BEAAFF'].includes(c)
    );
    expect(allRulesColors).toBe(true);

    // LLM team colors should be from TEAM_COLORS_LLM (warm tones)
    const llmColors = [l1!.color, l2!.color];
    const allLlmColors = llmColors.every(c =>
      ['#FF8A8A', '#FFD166', '#FF79CD', '#FFB86C', '#E8E85A', '#FF9EC6', '#F5C27A'].includes(c)
    );
    expect(allLlmColors).toBe(true);

    // Teams should have distinct color palettes (no overlap)
    const overlap = rulesColors.filter(c => llmColors.includes(c));
    expect(overlap).toHaveLength(0);
  });
});

// ── createInitialState ──────────────────────────────────────────────────────

describe('createInitialState', () => {
  it('returns lobby state with empty tanks', () => {
    const state = createInitialState();
    expect(state.status).toBe('lobby');
    expect(state.currentTurnId).toBeNull();
    expect(Object.keys(state.tanks)).toHaveLength(0);
    expect(state.events).toHaveLength(0);
  });
});

// ── findValidRotations ─────────────────────────────────────────────────────

describe('findValidRotations', () => {
  it('returns all 7 other directions for a center tank', () => {
    const tank = makeTank({ x: 10, y: 10, direction: 'E' });
    const dirs = findValidRotations(tank, { 'tank-1': tank });
    expect(dirs).toHaveLength(7);
    expect(dirs).not.toContain('E'); // current direction excluded
    expect(dirs).toContain('N');
    expect(dirs).toContain('S');
    expect(dirs).toContain('W');
    expect(dirs).toContain('NE');
    expect(dirs).toContain('NW');
    expect(dirs).toContain('SE');
    expect(dirs).toContain('SW');
  });

  it('returns limited directions for a corner tank', () => {
    // Tank at (0,0): barrel can only point E, S, or SE
    const tank = makeTank({ x: 0, y: 0, direction: 'SE' });
    const dirs = findValidRotations(tank, { 'tank-1': tank });
    expect(dirs).toContain('E');
    expect(dirs).toContain('S');
    expect(dirs).not.toContain('SE'); // current direction excluded
    expect(dirs).not.toContain('N');
    expect(dirs).not.toContain('W');
    expect(dirs).not.toContain('NW');
    expect(dirs).toHaveLength(2);
  });

  it('returns limited directions for an edge tank', () => {
    // Tank at (0, 10): barrel can't point W, NW, or SW (x would be -1)
    const tank = makeTank({ x: 0, y: 10, direction: 'E' });
    const dirs = findValidRotations(tank, { 'tank-1': tank });
    expect(dirs).not.toContain('W');
    expect(dirs).not.toContain('NW');
    expect(dirs).not.toContain('SW');
    expect(dirs).not.toContain('E'); // current direction excluded
    expect(dirs).toContain('N');
    expect(dirs).toContain('S');
    expect(dirs).toContain('NE');
    expect(dirs).toContain('SE');
    expect(dirs).toHaveLength(4);
  });
});

// ── findValidFiringDirections ──────────────────────────────────────────────

describe('findValidFiringDirections', () => {
  it('includes direction with enemy at exact landing cell', () => {
    const shooter = makeTank({ id: 'shooter', x: 5, y: 5, direction: 'E' });
    const target = makeTank({ id: 'target', name: 'Enemy', x: 8, y: 5 }); // die=3: 5+3=8
    const tanks = { shooter, target };
    const options = findValidFiringDirections(shooter, 3, tanks);
    const eastOption = options.find((o) => o.direction === 'E');
    expect(eastOption).toBeDefined();
    expect(eastOption!.target).toBe('Enemy');
    expect(eastOption!.landing).toEqual({ x: 8, y: 5 });
  });

  it('returns null target for miss directions', () => {
    const shooter = makeTank({ id: 'shooter', x: 10, y: 10, direction: 'E' });
    const tanks = { shooter };
    const options = findValidFiringDirections(shooter, 2, tanks);
    // No enemies on the board — all targets should be null
    for (const opt of options) {
      expect(opt.target).toBeNull();
    }
    expect(options.length).toBeGreaterThan(0);
  });

  it('excludes directions where shot goes off-grid', () => {
    // Tank at (1, 1), die=3: W would need x=1-3=-2, off-grid
    const shooter = makeTank({ id: 'shooter', x: 1, y: 1, direction: 'E' });
    const tanks = { shooter };
    const options = findValidFiringDirections(shooter, 3, tanks);
    const dirs = options.map((o) => o.direction);
    expect(dirs).not.toContain('W');
    expect(dirs).not.toContain('N');
    expect(dirs).not.toContain('NW');
    expect(dirs).toContain('E');
    expect(dirs).toContain('S');
    expect(dirs).toContain('SE');
  });

  it('includes all 8 directions for a well-centered tank with small die', () => {
    const shooter = makeTank({ id: 'shooter', x: 10, y: 10, direction: 'E' });
    const tanks = { shooter };
    const options = findValidFiringDirections(shooter, 1, tanks);
    expect(options).toHaveLength(8);
  });
});

// ── computeValidActions ────────────────────────────────────────────────────

describe('computeValidActions', () => {
  it('returns complete structure with both dice available', () => {
    const me = makeTank({
      id: 'me', name: 'Hero', x: 10, y: 10, direction: 'E',
      lastRoll: [3, 5], usedDice: [false, false], score: 4,
    });
    const enemy = makeTank({
      id: 'enemy', name: 'Villain', x: 15, y: 10, direction: 'W', score: 3,
    });
    const tanks = { me, enemy };
    const result = computeValidActions(me, tanks);

    expect(result.gridSize).toBe(GRID_SIZE);
    expect(result.you.x).toBe(10);
    expect(result.you.y).toBe(10);
    expect(result.you.direction).toBe('E');
    expect(result.you.score).toBe(4);
    expect(result.you.dice).toEqual([3, 5]);
    expect(result.you.usedDice).toEqual([false, false]);

    expect(result.enemies).toHaveLength(1);
    expect(result.enemies[0].name).toBe('Villain');
    expect(result.enemies[0].x).toBe(15);

    expect(result.validRotations.length).toBe(7); // center tank, all but current

    expect(result.die1).not.toBeNull();
    expect(result.die1!.die).toBe(1);
    expect(result.die1!.value).toBe(3);
    expect(result.die1!.validMoves.length).toBeGreaterThan(0);
    expect(result.die1!.validShots.length).toBeGreaterThan(0);

    expect(result.die2).not.toBeNull();
    expect(result.die2!.die).toBe(2);
    expect(result.die2!.value).toBe(5);
  });

  it('returns null for a used die', () => {
    const me = makeTank({
      id: 'me', x: 10, y: 10, direction: 'E',
      lastRoll: [2, 4], usedDice: [true, false],
    });
    const result = computeValidActions(me, { me });

    expect(result.die1).toBeNull();
    expect(result.die2).not.toBeNull();
    expect(result.die2!.value).toBe(4);
  });

  it('returns null for both dice when both used', () => {
    const me = makeTank({
      id: 'me', x: 10, y: 10, direction: 'E',
      lastRoll: [2, 4], usedDice: [true, true],
    });
    const result = computeValidActions(me, { me });
    expect(result.die1).toBeNull();
    expect(result.die2).toBeNull();
  });

  it('shows enemy as target in validShots when aligned', () => {
    const me = makeTank({
      id: 'me', name: 'Hero', x: 5, y: 5, direction: 'E',
      lastRoll: [3, 1], usedDice: [false, false],
    });
    const enemy = makeTank({ id: 'enemy', name: 'Target', x: 8, y: 5 });
    const tanks = { me, enemy };
    const result = computeValidActions(me, tanks);

    // Die 1 (value=3): shot E from (5,5) lands at (8,5) where enemy is
    const die1East = result.die1!.validShots.find((s) => s.direction === 'E');
    expect(die1East).toBeDefined();
    expect(die1East!.target).toBe('Target');
  });

  it('team mode: same-team tanks are allies, not enemies', () => {
    const me = makeTank({
      id: 'me', name: 'Hero', x: 5, y: 5, direction: 'E', team: 'rules',
      lastRoll: [3, 1], usedDice: [false, false],
    });
    const ally = makeTank({ id: 'ally', name: 'Ally', x: 8, y: 5, team: 'rules' });
    const enemy = makeTank({ id: 'enemy', name: 'Foe', x: 12, y: 5, team: 'llm' });
    const tanks = { me, ally, enemy };
    const result = computeValidActions(me, tanks);

    expect(result.team).toBe('rules');
    expect(result.enemies).toHaveLength(1);
    expect(result.enemies[0].name).toBe('Foe');
    expect(result.teammates).toHaveLength(1);
    expect(result.teammates[0].name).toBe('Ally');
  });

  it('ffa mode: no team field means everyone is an enemy', () => {
    const me = makeTank({ id: 'me', name: 'Hero', lastRoll: [3, 1], usedDice: [false, false] });
    const other = makeTank({ id: 'other', name: 'Other' });
    const result = computeValidActions(me, { me, other });
    expect(result.team).toBeNull();
    expect(result.teammates).toHaveLength(0);
    expect(result.enemies).toHaveLength(1);
  });
});

// ── Team mode ───────────────────────────────────────────────────────────────

describe('buildTeamTurnOrder', () => {
  it('builds strict team blocks: all rules tanks, then all llm tanks', () => {
    const tanks: Record<string, Tank> = {
      r1: makeTank({ id: 'r1', team: 'rules' }),
      r2: makeTank({ id: 'r2', team: 'rules' }),
      r3: makeTank({ id: 'r3', team: 'rules' }),
      l1: makeTank({ id: 'l1', team: 'llm' }),
      l2: makeTank({ id: 'l2', team: 'llm' }),
    };
    const { order, rosters } = buildTeamTurnOrder(tanks);
    expect(order).toEqual(['r1', 'r2', 'r3', 'l1', 'l2']);
    expect(rosters.rules).toEqual(['r1', 'r2', 'r3']);
    expect(rosters.llm).toEqual(['l1', 'l2']);
  });

  it('handles uneven team sizes (3v2)', () => {
    const tanks: Record<string, Tank> = {
      r1: makeTank({ id: 'r1', team: 'rules' }),
      r2: makeTank({ id: 'r2', team: 'rules' }),
      r3: makeTank({ id: 'r3', team: 'rules' }),
      l1: makeTank({ id: 'l1', team: 'llm' }),
      l2: makeTank({ id: 'l2', team: 'llm' }),
    };
    const { order } = buildTeamTurnOrder(tanks);
    expect(order).toHaveLength(5);
    // rules block first, then llm block
    expect(order.indexOf('r3')).toBeLessThan(order.indexOf('l1'));
  });

  it('supports llm-first ordering', () => {
    const tanks: Record<string, Tank> = {
      r1: makeTank({ id: 'r1', team: 'rules' }),
      l1: makeTank({ id: 'l1', team: 'llm' }),
      l2: makeTank({ id: 'l2', team: 'llm' }),
    };
    const { order } = buildTeamTurnOrder(tanks, 'llm');
    expect(order).toEqual(['l1', 'l2', 'r1']);
  });
});

describe('rollForTank (team mode)', () => {
  it('fills the team dice pool and mirrors onto the tank', () => {
    const t1 = makeTank({ id: 't1', team: 'rules' });
    const state = makeState({
      mode: 'team',
      teamRosters: { rules: ['t1'], llm: [] },
      dicePool: {},
      turnOrder: ['t1'],
      tanks: { t1 },
    });
    rollForTank(state, t1);
    expect(t1.lastRoll).not.toBeNull();
    expect(t1.usedDice).toEqual([false, false]);
    const pool = state.dicePool!.rules!;
    expect(pool.roll).toEqual(t1.lastRoll);
    expect(pool.used).toEqual([false, false]);
    expect(pool.activeTankId).toBe('t1');
    // Roll event mentions the team
    expect(state.events[0].message).toContain('RULES');
  });

  it('ffa mode: no pool is written', () => {
    const t1 = makeTank({ id: 't1' });
    const state = makeState({ turnOrder: ['t1'], tanks: { t1 } });
    rollForTank(state, t1);
    expect(state.dicePool).toBeUndefined();
    expect(t1.lastRoll).not.toBeNull();
  });
});

describe('consumeDie (team mode)', () => {
  it('mirrors die usage onto the team pool', () => {
    const t1 = makeTank({ id: 't1', team: 'llm', lastRoll: [3, 5], usedDice: [false, false] });
    const state = makeState({
      mode: 'team',
      teamRosters: { rules: [], llm: ['t1'] },
      dicePool: { llm: { team: 'llm', roll: [3, 5], used: [false, false], activeTankId: 't1' } },
      tanks: { t1 },
    });
    consumeDie(state, t1, 0);
    expect(t1.usedDice[0]).toBe(true);
    expect(state.dicePool!.llm!.used[0]).toBe(true);
    expect(state.dicePool!.llm!.used[1]).toBe(false);
  });
});

describe('checkVictory (team mode)', () => {
  function teamState(): GameState {
    const r1 = makeTank({ id: 'r1', name: 'R1', team: 'rules' });
    const r2 = makeTank({ id: 'r2', name: 'R2', team: 'rules' });
    const l1 = makeTank({ id: 'l1', name: 'L1', team: 'llm' });
    return makeState({
      mode: 'team',
      turnOrder: ['r1', 'r2', 'l1'],
      turnIndex: 0,
      currentTurnId: 'r1',
      tanks: { r1, r2, l1 },
      teamRosters: { rules: ['r1', 'r2'], llm: ['l1'] },
    });
  }

  it('does not end the game while both teams have tanks', () => {
    const state = teamState();
    expect(checkVictory(state)).toBe(false);
    expect(state.status).toBe('running');
  });

  it('ends the game when the llm team is wiped out', () => {
    const state = teamState();
    delete state.tanks['l1'];
    state.turnOrder = state.turnOrder.filter((id) => id !== 'l1');
    expect(checkVictory(state)).toBe(true);
    expect(state.status).toBe('ended');
    expect(state.winnerTeam).toBe('rules');
    expect(state.winner).toBe('RULES TEAM');
  });

  it('ends the game when the rules team is wiped out', () => {
    const state = teamState();
    delete state.tanks['r1'];
    delete state.tanks['r2'];
    state.turnOrder = ['l1'];
    expect(checkVictory(state)).toBe(true);
    expect(state.winnerTeam).toBe('llm');
  });

  it('teamAliveCount counts roster tanks that still exist', () => {
    const state = teamState();
    expect(teamAliveCount(state, 'rules')).toBe(2);
    expect(teamAliveCount(state, 'llm')).toBe(1);
    delete state.tanks['r1'];
    expect(teamAliveCount(state, 'rules')).toBe(1);
  });

  it('timed-out (inactive) tanks no longer count as alive, ending the game', () => {
    const state = teamState();
    state.tanks['r1'].inactive = true;
    state.tanks['r2'].inactive = true;
    expect(teamAliveCount(state, 'rules')).toBe(0);
    expect(checkVictory(state)).toBe(true);
    expect(state.status).toBe('ended');
    expect(state.winnerTeam).toBe('llm');
    // Inactive tanks stay on the battlefield (greyed out) rather than vanishing.
    expect(state.tanks['r1']).toBeDefined();
    expect(state.tanks['r2']).toBeDefined();
  });

  it('advanceTurn triggers team victory check', () => {
    const state = teamState();
    delete state.tanks['l1'];
    state.turnOrder = ['r1', 'r2'];
    state.turnIndex = 0;
    advanceTurn(state);
    expect(state.status).toBe('ended');
    expect(state.winnerTeam).toBe('rules');
  });

  it('checkTurnTimeout ends the game when the last active enemy times out', () => {
    const state = teamState();
    state.tanks['r2'].inactive = true;
    state.currentTurnId = 'l1';
    state.turnIndex = 2;
    state.turnStartedAt = Date.now() - TURN_TIMEOUT_MS - 1000;
    expect(checkTurnTimeout(state)).toBe(true);
    expect(state.status).toBe('ended');
    expect(state.winnerTeam).toBe('rules');
    expect(state.tanks['l1'].inactive).toBe(true);
    expect(state.tanks['l1']).toBeDefined();
  });
});

describe('spawnTank (team mode)', () => {
  it('spawns rules tanks in the top half and llm tanks in the bottom half', () => {
    const state = createInitialState();
    for (let i = 0; i < 5; i++) {
      const r = spawnTank(state, `r${i}`, `R${i}`, `rtok${i}`, 'rules');
      expect(r).not.toBeNull();
      expect(r!.y).toBeLessThan(GRID_SIZE / 2);
      expect(r!.team).toBe('rules');
      state.tanks[r!.id] = r!;
    }
    for (let i = 0; i < 5; i++) {
      const l = spawnTank(state, `l${i}`, `L${i}`, `ltok${i}`, 'llm');
      expect(l).not.toBeNull();
      expect(l!.y).toBeGreaterThanOrEqual(GRID_SIZE / 2);
      expect(l!.team).toBe('llm');
      state.tanks[l!.id] = l!;
    }
  });

  it('spreads a 3v3 team battle across the arena with at least MIN_SPAWN_DISTANCE between tanks', () => {
    const state = createInitialState();
    const spawned: NonNullable<ReturnType<typeof spawnTank>>[] = [];
    for (let i = 0; i < 3; i++) {
      const r = spawnTank(state, `r${i}`, `R${i}`, `rtok${i}`, 'rules');
      expect(r).not.toBeNull();
      state.tanks[r!.id] = r!;
      spawned.push(r!);
    }
    for (let i = 0; i < 3; i++) {
      const l = spawnTank(state, `l${i}`, `L${i}`, `ltok${i}`, 'llm');
      expect(l).not.toBeNull();
      state.tanks[l!.id] = l!;
      spawned.push(l!);
    }
    expect(spawned).toHaveLength(6);
    for (let i = 0; i < spawned.length; i++) {
      for (let j = i + 1; j < spawned.length; j++) {
        const dist = Math.max(
          Math.abs(spawned[i].x - spawned[j].x),
          Math.abs(spawned[i].y - spawned[j].y)
        );
        expect(dist).toBeGreaterThanOrEqual(MIN_SPAWN_DISTANCE);
      }
    }
  });

  it('ffa spawn has no team field', () => {
    const state = createInitialState();
    const tank = spawnTank(state, 'x', 'X', 'xtok');
    expect(tank).not.toBeNull();
    expect(tank!.team).toBeUndefined();
  });
});

// ── rememberTank ─────────────────────────────────────────────────────────────

describe('rememberTank', () => {
  it('records tank identity and team without duplicates', () => {
    const state = createInitialState();
    const tank = makeTank({ id: 't1', name: 'Alpha', token: 'Alpha', team: 'rules' });
    rememberTank(state, tank);
    rememberTank(state, tank);
    expect(state.registeredRoster).toHaveLength(1);
    expect(state.registeredRoster![0]).toEqual({
      id: 't1', name: 'Alpha', token: 'Alpha', team: 'rules',
    });
  });
});

// ── Full baseline lineup (open / Reset guarantees) ───────────────────────────

describe('full baseline lineup', () => {
  it('builds FFA preset with two unteamed tanks', () => {
    const roster = buildRosterPreset('ffa');
    expect(roster.map((r) => r.name)).toEqual(['RuleBot', 'tju-llm']);
    expect(roster.every((r) => r.team === undefined)).toBe(true);
    expect(roster.map((r) => r.id)).toEqual(['tank_ffa_rules', 'tank_ffa_llm']);
  });

  it('builds team preset with exact requested sizes and stable ids', () => {
    const roster = buildRosterPreset('team', { rules: 2, llm: 3 });
    expect(roster.map((r) => r.name)).toEqual([
      'RuleBot-1', 'RuleBot-2', 'tju-llm-1', 'tju-llm-2', 'tju-llm-3',
    ]);
    expect(roster.map((r) => r.id)).toEqual([
      'tank_rules_1', 'tank_rules_2', 'tank_llm_1', 'tank_llm_2', 'tank_llm_3',
    ]);
    expect(roster.filter((r) => r.team === 'rules')).toHaveLength(2);
    expect(roster.filter((r) => r.team === 'llm')).toHaveLength(3);
  });

  it('opens with a full spaced 3v3 lobby by default', () => {
    const state = createFullLobbyState();
    const tanks = Object.values(state.tanks);
    expect(state.status).toBe('lobby');
    expect(state.baseMode).toBe('team');
    expect(tanks).toHaveLength(6);
    expect(state.baseRoster).toHaveLength(6);
    expect(state.registeredRoster).toHaveLength(6);
    for (let i = 0; i < tanks.length; i++) {
      for (let j = i + 1; j < tanks.length; j++) {
        expect(Math.max(
          Math.abs(tanks[i].x - tanks[j].x),
          Math.abs(tanks[i].y - tanks[j].y)
        )).toBeGreaterThanOrEqual(MIN_SPAWN_DISTANCE);
      }
    }
  });

  it('Reset restores the full lineup after eliminations and kicks', () => {
    const state = createFullLobbyState('team', { rules: 2, llm: 2 });
    const victim = state.baseRoster![1];
    delete state.tanks[victim.id]; // elimination
    state.registeredRoster = state.registeredRoster!.filter((r) => r.id !== victim.id); // kick
    state.eventSeq = 10;

    const restored = restoreFullLobby(state);
    expect(Object.keys(restored.tanks)).toHaveLength(4);
    expect(Object.values(restored.tanks).every((t) => t.score === 5)).toBe(true);
    expect(restored.tanks[victim.id]?.name).toBe(victim.name);
    expect(restored.eventSeq).toBeGreaterThan(10);
    expect(restored.events.some((e) => e.type === 'reset')).toBe(true);
  });

  it('Reset restores the full lineup from an empty lobby', () => {
    const state = createFullLobbyState('ffa');
    state.tanks = {};
    state.registeredRoster = [];
    const restored = restoreFullLobby(state);
    expect(Object.values(restored.tanks).map((t) => t.name).sort()).toEqual(['RuleBot', 'tju-llm']);
    expect(restored.baseMode).toBe('ffa');
  });
});
