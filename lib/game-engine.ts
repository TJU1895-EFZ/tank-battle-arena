import {
  GameState,
  Tank,
  Direction,
  TeamName,
  DIRECTIONS,
  ALL_DIRECTIONS,
  ShotAnimation,
  MoveAnimation,
  GameEvent,
  TurnPhase,
  GameMode,
  RosterEntry,
} from './types';
import { commentRoll, commentTurnSkip, commentTeamRoll, commentTeamWin } from './commentary';

export const TEAM_LABELS: Record<TeamName, string> = {
  rules: 'RULES',
  llm: 'LLM',
};

export const GRID_SIZE = 20;
export const ROTATION_CAP = 8;
export const TURN_TIMEOUT_MS = 60_000;
/** Preferred minimum Chebyshev distance between spawned tank bodies. */
export const MIN_SPAWN_DISTANCE = 4;

// 15 light, maximally-spaced colors for tank assignment.
// Ordered so adjacent entries are far apart in hue to avoid similar neighbors.
export const TANK_COLORS = [
  '#FF8A8A', // rose
  '#5DDFCE', // mint
  '#FFD166', // sunflower
  '#7EB0FF', // cornflower
  '#FF79CD', // bubblegum
  '#8FE88C', // spring green
  '#C4A0FF', // wisteria
  '#FFB86C', // tangerine
  '#6CD4F0', // sky
  '#E8E85A', // lemon
  '#FF9EC6', // flamingo
  '#78EDB8', // seafoam
  '#BEAAFF', // periwinkle
  '#F5C27A', // honey
  '#70D9E8', // ice blue
];

// Team-specific color palettes for team battle mode
// Rules team: cool blues/greens/cyans
// LLM team: warm reds/oranges/pinks
export const TEAM_COLORS_RULES = [
  '#5DDFCE', // mint
  '#7EB0FF', // cornflower
  '#6CD4F0', // sky
  '#78EDB8', // seafoam
  '#70D9E8', // ice blue
  '#8FE88C', // spring green
  '#BEAAFF', // periwinkle
];

export const TEAM_COLORS_LLM = [
  '#FF8A8A', // rose
  '#FFD166', // sunflower
  '#FF79CD', // bubblegum
  '#FFB86C', // tangerine
  '#E8E85A', // lemon
  '#FF9EC6', // flamingo
  '#F5C27A', // honey
];

// ─── Geometry helpers ────────────────────────────────────────────────────────

export function inGrid(x: number, y: number): boolean {
  return x >= 0 && x < GRID_SIZE && y >= 0 && y < GRID_SIZE;
}

export function getCirclePos(tank: Tank): { x: number; y: number } {
  const { dx, dy } = DIRECTIONS[tank.direction];
  return { x: tank.x + dx, y: tank.y + dy };
}

export function isCellOccupied(
  x: number,
  y: number,
  tanks: Record<string, Tank>,
  excludeId?: string
): boolean {
  return Object.values(tanks).some(
    (t) => t.id !== excludeId && t.x === x && t.y === y
  );
}

// ─── Dice ────────────────────────────────────────────────────────────────────

export function rollDice(): [number, number] {
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  return [
    (bytes[0] % 6) + 1,
    (bytes[1] % 6) + 1,
  ];
}

// ─── Rotation validation ─────────────────────────────────────────────────────

export function canRotate(
  tank: Tank,
  direction: Direction,
  tanks: Record<string, Tank>
): { valid: boolean; reason?: string } {
  const { dx, dy } = DIRECTIONS[direction];
  const cx = tank.x + dx;
  const cy = tank.y + dy;

  if (!inGrid(cx, cy)) {
    return { valid: false, reason: 'Circle would land outside the grid' };
  }
  return { valid: true };
}

// ─── Move validation ─────────────────────────────────────────────────────────

export function canMove(
  tank: Tank,
  diceValue: number,
  tanks: Record<string, Tank>
): { valid: boolean; reason?: string; newX?: number; newY?: number } {
  const { dx, dy } = DIRECTIONS[tank.direction];

  // Every cell along the path must be within the grid
  for (let step = 1; step <= diceValue; step++) {
    const cx = tank.x + dx * step;
    const cy = tank.y + dy * step;

    if (!inGrid(cx, cy)) {
      return {
        valid: false,
        reason: `Destination is outside the grid — rotate to face a direction with ${diceValue} cells of open space`,
      };
    }
  }

  const newX = tank.x + dx * diceValue;
  const newY = tank.y + dy * diceValue;

  // Only the final destination must be unoccupied (tanks can pass over others)
  if (isCellOccupied(newX, newY, tanks, tank.id)) {
    return {
      valid: false,
      reason: `Destination (${newX},${newY}) is occupied by another tank — rotate to find a clear route`,
    };
  }

  const barrelX = newX + dx;
  const barrelY = newY + dy;
  if (!inGrid(barrelX, barrelY)) {
    return { valid: false, reason: 'Move would push your barrel outside the grid — rotate first' };
  }

  return { valid: true, newX, newY };
}

// ─── Valid move directions ───────────────────────────────────────────────────
// When a move is blocked, find all directions the tank could rotate to and
// successfully move the same dice value — saves the agent a round-trip.

export function findValidMoveDirections(
  tank: Tank,
  diceValue: number,
  tanks: Record<string, Tank>
): Direction[] {
  return (ALL_DIRECTIONS as readonly Direction[]).filter((dir) => {
    // Must be able to rotate to this direction (barrel tip in-grid)
    if (!canRotate(tank, dir, tanks).valid) return false;
    // Must be able to move the full dice value in this direction
    return canMove({ ...tank, direction: dir }, diceValue, tanks).valid;
  });
}

// ─── Valid rotations ─────────────────────────────────────────────────────────

export function findValidRotations(
  tank: Tank,
  tanks: Record<string, Tank>
): Direction[] {
  return (ALL_DIRECTIONS as readonly Direction[]).filter(
    (dir) => dir !== tank.direction && canRotate(tank, dir, tanks).valid
  );
}

// ─── Valid firing directions ─────────────────────────────────────────────────

export interface FiringOption {
  direction: Direction;
  landing: { x: number; y: number };
  target: string | null;
}

export function findValidFiringDirections(
  tank: Tank,
  diceValue: number,
  tanks: Record<string, Tank>
): FiringOption[] {
  const results: FiringOption[] = [];
  for (const dir of ALL_DIRECTIONS as readonly Direction[]) {
    const virtualTank = { ...tank, direction: dir };
    const shot = computeShot(virtualTank, diceValue, tanks);
    if (shot.path.length < diceValue) continue; // off-grid
    const landing = shot.path[shot.path.length - 1];
    const hitTank = shot.hitTankId ? tanks[shot.hitTankId] : null;
    results.push({ direction: dir, landing, target: hitTank?.name ?? null });
  }
  return results;
}

// ─── Compute all valid actions ──────────────────────────────────────────────

export interface DieActions {
  die: 1 | 2;
  value: number;
  validMoves: Direction[];
  validShots: FiringOption[];
}

export function computeValidActions(
  tank: Tank,
  tanks: Record<string, Tank>,
  teamDicePool?: { team: TeamName; roll: [number, number]; used: [boolean, boolean] }
) {
  const validRotations = findValidRotations(tank, tanks);

  // In team mode, use the team's shared dice pool if available
  const dice = teamDicePool ? teamDicePool.roll : tank.lastRoll;
  const usedDice = teamDicePool ? teamDicePool.used : tank.usedDice;

  function dieActions(dieIndex: 0 | 1): DieActions | null {
    if (!dice || usedDice[dieIndex]) return null;
    const value = dice[dieIndex];
    return {
      die: (dieIndex + 1) as 1 | 2,
      value,
      validMoves: findValidMoveDirections(tank, value, tanks),
      validShots: findValidFiringDirections(tank, value, tanks),
    };
  }

  // Team battle: same-team tanks are allies, not enemies
  const isTeamMode = !!tank.team;
  const enemies = Object.values(tanks)
    .filter((t) => t.id !== tank.id && !t.inactive && (!isTeamMode || t.team !== tank.team))
    .map((t) => ({ name: t.name, x: t.x, y: t.y, direction: t.direction, score: t.score }));

  const teammates = isTeamMode
    ? Object.values(tanks)
        .filter((t) => t.id !== tank.id && !t.inactive && t.team === tank.team)
        .map((t) => ({ name: t.name, x: t.x, y: t.y, direction: t.direction, score: t.score }))
    : [];

  return {
    gridSize: GRID_SIZE,
    you: { x: tank.x, y: tank.y, direction: tank.direction, score: tank.score, dice, usedDice },
    team: tank.team ?? null,
    teammates,
    enemies,
    validRotations,
    die1: dieActions(0),
    die2: dieActions(1),
  };
}

// ─── Shot computation ─────────────────────────────────────────────────────────
// Shot fires from the tank body. The barrel (circle) position counts as step 1
// of the die value. Landing cell = tank + diceValue * direction.

export function computeShot(
  tank: Tank,
  diceValue: number,
  tanks: Record<string, Tank>
): ShotAnimation {
  const { dx, dy } = DIRECTIONS[tank.direction];

  // Build path: steps 1..diceValue from tank body (barrel = step 1)
  const path: { x: number; y: number }[] = [];
  for (let i = 1; i <= diceValue; i++) {
    const px = tank.x + dx * i;
    const py = tank.y + dy * i;
    if (!inGrid(px, py)) break; // shot goes off-grid; stop path here
    path.push({ x: px, y: py });
  }

  const landing = path[path.length - 1];
  // Same-team tanks are allies and can never be hit (friendly fire disabled)
  const hitTank =
    path.length === diceValue
      ? Object.values(tanks).find(
          (t) =>
            t.id !== tank.id &&
            !t.inactive &&
            (!tank.team || t.team !== tank.team) &&
            t.x === landing.x &&
            t.y === landing.y
        )
      : undefined;

  return {
    fromTankId: tank.id,
    path,
    hit: !!hitTank,
    hitTankId: hitTank?.id,
  };
}

// ─── Move path computation ───────────────────────────────────────────────────

export function computeMovePath(
  tank: Tank,
  diceValue: number
): MoveAnimation {
  const { dx, dy } = DIRECTIONS[tank.direction];
  const path: { x: number; y: number }[] = [];
  for (let i = 0; i <= diceValue; i++) {
    path.push({ x: tank.x + dx * i, y: tank.y + dy * i });
  }
  return { tankId: tank.id, path };
}

// ─── Event log ───────────────────────────────────────────────────────────────

export function addEvent(
  state: GameState,
  event: Omit<GameEvent, 'timestamp' | 'seq'>
): void {
  state.eventSeq = (state.eventSeq ?? 0) + 1;
  state.events.unshift({ ...event, seq: state.eventSeq, timestamp: Date.now() });
  if (state.events.length > 40) state.events = state.events.slice(0, 40);
}

// ─── Team battle helpers ─────────────────────────────────────────────────────

/** Count engaged tanks on a team, using rosters so eliminated (deleted) tanks
 *  are handled correctly. A turn-timeout sets `inactive = true` — the tank
 *  stays visible on the battlefield as a greyed-out wreck, but it has forfeited
 *  the fight (cannot be hit, cannot act), so it no longer counts as alive.
 *  When a whole team times out, the game ends instead of dragging on forever
 *  against untargetable tanks. */
export function teamAliveCount(state: GameState, team: TeamName): number {
  if (!state.teamRosters) return 0;
  return state.teamRosters[team].filter((id) => {
    const t = state.tanks[id];
    return !!t && !t.inactive;
  }).length;
}

/**
 * Check victory conditions. In team mode: a team is wiped out when none of
 * its roster tanks remain. In FFA: fewer than 2 active tanks remain.
 * Returns true if the game just ended.
 */
export function checkVictory(state: GameState): boolean {
  if (state.status !== 'running') return false;

  if (state.mode === 'team' && state.teamRosters) {
    const rulesAlive = teamAliveCount(state, 'rules');
    const llmAlive = teamAliveCount(state, 'llm');
    if (rulesAlive === 0 || llmAlive === 0) {
      const winner: TeamName = rulesAlive === 0 ? 'llm' : 'rules';
      state.status = 'ended';
      state.winnerTeam = winner;
      state.winner = `${TEAM_LABELS[winner]} TEAM`;
      state.currentTurnId = null;
      addEvent(state, { type: 'end', message: commentTeamWin(TEAM_LABELS[winner]) });
      return true;
    }
    return false;
  }

  // FFA: last tank standing
  const activeTanks = state.turnOrder
    .map((id) => state.tanks[id])
    .filter((t) => t && !t.inactive);
  if (activeTanks.length < 2 && state.turnOrder.length >= 2) {
    state.status = 'ended';
    state.winner = activeTanks[0]?.name ?? 'No winner';
    state.currentTurnId = null;
    addEvent(state, { type: 'end', message: `${state.winner} wins — last active tank standing` });
    return true;
  }
  return false;
}

/**
 * Build turn order for team mode: strict team blocks —
 * all rules-team tanks act first, then all llm-team tanks, round by round.
 * Also returns the rosters (tank ids per team).
 */
export function buildTeamTurnOrder(
  tanks: Record<string, Tank>,
  firstTeam: TeamName = 'rules'
): { order: string[]; rosters: Record<TeamName, string[]> } {
  const byTeam: Record<TeamName, string[]> = { rules: [], llm: [] };
  for (const t of Object.values(tanks)) {
    if (t.team && byTeam[t.team]) byTeam[t.team].push(t.id);
  }
  const first = firstTeam === 'rules' ? byTeam.rules : byTeam.llm;
  const second = firstTeam === 'rules' ? byTeam.llm : byTeam.rules;
  // Strict blocks: every tank of the first team acts, then every tank of the second
  const order = [...first, ...second];
  return { order, rosters: byTeam };
}

/** Roll dice for a tank; in team mode also fill the team's shared pool. */
export function rollForTank(state: GameState, tank: Tank): void {
  const dice = rollDice();
  tank.lastRoll = dice;
  tank.usedDice = [false, false];
  tank.rotationsThisTurn = 0;
  tank.turnPhase = 'action';
  if (state.mode === 'team' && tank.team) {
    state.dicePool = state.dicePool ?? {};
    state.dicePool[tank.team] = {
      team: tank.team,
      roll: dice,
      used: [false, false],
      activeTankId: tank.id,
    };
    addEvent(state, {
      type: 'roll',
      tankId: tank.id,
      tankName: tank.name,
      message: commentTeamRoll(TEAM_LABELS[tank.team], tank.name, dice[0], dice[1]),
    });
  } else {
    addEvent(state, {
      type: 'roll',
      tankId: tank.id,
      tankName: tank.name,
      message: commentRoll(tank.name, dice[0], dice[1]),
    });
  }
}

/** Mark a die as used on the tank and mirror it onto the team pool. */
export function consumeDie(state: GameState, tank: Tank, dieIndex: 0 | 1): void {
  tank.usedDice[dieIndex] = true;
  const pool = tank.team ? state.dicePool?.[tank.team] : undefined;
  if (pool && pool.activeTankId === tank.id) {
    pool.used[dieIndex] = true;
  }
}

// ─── Turn management ─────────────────────────────────────────────────────────

export function advanceTurn(state: GameState): void {
  if (state.turnOrder.length === 0) return;

  // Victory check (team wipe-out in team mode, last tank in FFA)
  if (checkVictory(state)) return;

  // Skip inactive tanks (cap iterations to avoid infinite loop if all inactive)
  for (let i = 0; i < state.turnOrder.length; i++) {
    state.turnIndex = (state.turnIndex + 1) % state.turnOrder.length;
    state.currentTurnId = state.turnOrder[state.turnIndex];
    const tank = state.tanks[state.currentTurnId];
    if (tank && !tank.inactive) {
      state.turnStartedAt = Date.now();
      rollForTank(state, tank);
      return;
    }
  }

  // All tanks inactive — still set a current turn so the game doesn't stall
  state.turnIndex = (state.turnIndex + 1) % state.turnOrder.length;
  state.currentTurnId = state.turnOrder[state.turnIndex];
  state.turnStartedAt = Date.now();
}

// ─── Turn timeout ───────────────────────────────────────────────────────────
// Auto-skip turns that exceed the time limit (stuck agents).

export function checkTurnTimeout(state: GameState): boolean {
  if (state.status !== 'running') return false;
  if (!state.turnStartedAt || !state.currentTurnId) return false;
  if (Date.now() - state.turnStartedAt < TURN_TIMEOUT_MS) return false;

  const tank = state.tanks[state.currentTurnId];
  if (tank) {
    tank.inactive = true;
    addEvent(state, {
      type: 'turn_skip',
      tankId: tank.id,
      tankName: tank.name,
      message: commentTurnSkip(tank.name),
    });
  }
  advanceTurn(state);
  return true;
}

// ─── Initial state ───────────────────────────────────────────────────────────

export function createInitialState(): GameState {
  return {
    status: 'lobby',
    currentTurnId: null,
    turnIndex: 0,
    turnOrder: [],
    tanks: {},
    eventSeq: 0,
    events: [],
  };
}

// ─── Full expected lineup ("人齐") ───────────────────────────────────────────
// Stable identities so agents reconnect to the same tank after Reset.
// FFA: RuleBot + tju-llm. Team: RuleBot-1..N (rules) + tju-llm-1..M (llm).
export const DEFAULT_TEAM_SIZES: Record<TeamName, number> = { rules: 3, llm: 3 };
export const MAX_TEAM_SIZE = 15;

export function rosterEntry(mode: GameMode, team: TeamName, index: number): RosterEntry {
  const isFfa = mode === 'ffa';
  const name = isFfa
    ? (team === 'rules' ? 'RuleBot' : 'tju-llm')
    : `${team === 'rules' ? 'RuleBot' : 'tju-llm'}-${index}`;
  const id = isFfa ? `tank_ffa_${team}` : `tank_${team}_${index}`;
  return {
    id,
    name,
    token: name,
    ...(isFfa ? {} : { team }),
  };
}

export function clampTeamSize(n: number | undefined, fallback: number): number {
  if (n === undefined || Number.isNaN(n)) return fallback;
  return Math.max(1, Math.min(MAX_TEAM_SIZE, Math.floor(n)));
}

export function buildRosterPreset(
  mode: GameMode,
  sizes?: Partial<Record<TeamName, number>>
): RosterEntry[] {
  if (mode === 'ffa') {
    return [rosterEntry('ffa', 'rules', 1), rosterEntry('ffa', 'llm', 1)];
  }
  const rulesCount = clampTeamSize(sizes?.rules, DEFAULT_TEAM_SIZES.rules);
  const llmCount = clampTeamSize(sizes?.llm, DEFAULT_TEAM_SIZES.llm);
  return [
    ...Array.from({ length: rulesCount }, (_, i) => rosterEntry('team', 'rules', i + 1)),
    ...Array.from({ length: llmCount }, (_, i) => rosterEntry('team', 'llm', i + 1)),
  ];
}

/** Create a fresh lobby already populated with the full expected lineup. */
export function createFullLobbyState(
  mode: GameMode = 'team',
  sizes?: Partial<Record<TeamName, number>>,
  baseRoster?: RosterEntry[]
): GameState {
  const state = createInitialState();
  const roster = baseRoster?.length
    ? baseRoster
    : buildRosterPreset(mode, sizes);
  state.mode = mode;
  state.baseMode = mode;
  state.baseTeamSizes = mode === 'team'
    ? {
        rules: clampTeamSize(sizes?.rules, DEFAULT_TEAM_SIZES.rules),
        llm: clampTeamSize(sizes?.llm, DEFAULT_TEAM_SIZES.llm),
      }
    : undefined;
  state.baseRoster = roster.map((r) => ({ ...r }));
  state.registeredRoster = roster.map((r) => ({ ...r }));

  for (const entry of roster) {
    const spawned = spawnTank(state, entry.id, entry.name, entry.token, entry.team);
    if (spawned) state.tanks[spawned.id] = spawned;
  }

  addEvent(state, {
    type: 'reset',
    message: `Arena ready — ${Object.keys(state.tanks).length} tank(s) in lobby`,
  });
  return state;
}

/** Restore a lobby to its full baseline lineup while keeping event history. */
export function restoreFullLobby(
  current: GameState,
  mode?: GameMode,
  sizes?: Partial<Record<TeamName, number>>
): GameState {
  const targetMode = mode ?? current.baseMode ?? 'team';
  const targetSizes = sizes
    ?? current.baseTeamSizes
    ?? DEFAULT_TEAM_SIZES;
  const roster = mode || sizes
    ? buildRosterPreset(targetMode, targetSizes)
    : (current.baseRoster?.length
        ? current.baseRoster
        : buildRosterPreset(targetMode, targetSizes));

  const fresh = createFullLobbyState(targetMode, targetSizes, roster);
  fresh.eventSeq = current.eventSeq ?? 0;
  fresh.events = current.events ?? [];
  addEvent(fresh, {
    type: 'reset',
    message: `Arena reset — ${Object.keys(fresh.tanks).length} tank(s) ready in lobby`,
  });
  return fresh;
}

// ─── Spawn a new tank at a random valid position ─────────────────────────────

export function spawnTank(
  state: GameState,
  id: string,
  name: string,
  token: string,
  team?: TeamName
): Tank | null {
  // Determine team index for formation spawning
  let teamIndex = 0;
  if (team && state.teamRosters?.[team]) {
    teamIndex = state.teamRosters[team].length;
  }

  // Team mode: use team-specific color palettes
  let color: string;
  if (team === 'rules') {
    const usedColors = new Set(
      Object.values(state.tanks)
        .filter((t) => t.team === 'rules')
        .map((t) => t.color)
    );
    const available = TEAM_COLORS_RULES.filter((c) => !usedColors.has(c));
    const pool = available.length > 0 ? available : TEAM_COLORS_RULES;
    color = pool[teamIndex % pool.length];
  } else if (team === 'llm') {
    const usedColors = new Set(
      Object.values(state.tanks)
        .filter((t) => t.team === 'llm')
        .map((t) => t.color)
    );
    const available = TEAM_COLORS_LLM.filter((c) => !usedColors.has(c));
    const pool = available.length > 0 ? available : TEAM_COLORS_LLM;
    color = pool[teamIndex % pool.length];
  } else {
    // FFA mode: use all colors
    const usedColors = new Set(Object.values(state.tanks).map((t) => t.color));
    const available = TANK_COLORS.filter((c) => !usedColors.has(c));
    const pool = available.length > 0 ? available : TANK_COLORS;
    color = pool[Math.floor(Math.random() * pool.length)];
  }

  // Team mode: spawn randomly scattered in team's home half
  // FFA mode: spawn randomly anywhere
  const yMin = team === 'rules' ? 0 : team === 'llm' ? GRID_SIZE / 2 : 0;
  const yMax = team === 'rules' ? GRID_SIZE / 2 : GRID_SIZE;

  // Relax the spacing requirement as attempts increase so a crowded grid
  // can still place every tank, while normal games start well spread out.
  for (let attempt = 0; attempt < 2000; attempt++) {
    const minDist = attempt < 1200 ? MIN_SPAWN_DISTANCE : attempt < 1800 ? 2 : 0;
    const x = Math.floor(Math.random() * GRID_SIZE);
    const y = yMin + Math.floor(Math.random() * (yMax - yMin));
    const dir = ALL_DIRECTIONS[Math.floor(Math.random() * ALL_DIRECTIONS.length)];
    const { dx, dy } = DIRECTIONS[dir];
    const cx = x + dx;
    const cy = y + dy;

    if (!inGrid(cx, cy)) continue;
    if (isCellOccupied(x, y, state.tanks)) continue;
    if (minDist > 0 && Object.values(state.tanks).some(
      (t) => Math.max(Math.abs(t.x - x), Math.abs(t.y - y)) < minDist
    )) continue;

    return {
      id,
      name,
      color,
      x,
      y,
      direction: dir,
      lastRoll: null,
      usedDice: [false, false],
      score: 5,
      token,
      turnPhase: 'rotate_or_roll',
      ...(team ? { team, teamIndex } : {}),
    };
  }
  return null; // grid too full
}

// ─── Reactivate an inactive tank when it takes any action ────────────────────

export function reactivateTank(tank: Tank): void {
  if (tank.inactive) tank.inactive = false;
}

// ─── Strip tokens before sending to clients ───────────────────────────────────

export function publicTank(tank: Tank): Omit<Tank, 'token'> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { token, ...pub } = tank;
  return pub;
}

// ─── Registered roster (survives eliminations for Reset) ─────────────────────

export function rememberTank(state: GameState, tank: Tank): void {
  state.registeredRoster = state.registeredRoster ?? [];
  if (!state.registeredRoster.some(
    (r) => r.id === tank.id || r.name.toLowerCase() === tank.name.toLowerCase()
  )) {
    state.registeredRoster.push({
      id: tank.id,
      name: tank.name,
      token: tank.token,
      ...(tank.team ? { team: tank.team } : {}),
    });
  }
}
