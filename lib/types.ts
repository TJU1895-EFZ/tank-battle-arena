export type Direction = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export interface Vec2 { dx: number; dy: number }

export const DIRECTIONS: Record<Direction, Vec2> = {
  N:  { dx:  0, dy: -1 },
  NE: { dx:  1, dy: -1 },
  E:  { dx:  1, dy:  0 },
  SE: { dx:  1, dy:  1 },
  S:  { dx:  0, dy:  1 },
  SW: { dx: -1, dy:  1 },
  W:  { dx: -1, dy:  0 },
  NW: { dx: -1, dy: -1 },
};

export const ALL_DIRECTIONS: Direction[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** What the tank is allowed to do this turn */
export type TurnPhase = 'rotate_or_roll' | 'action';

/** Team battle: two fixed sides */
export type TeamName = 'rules' | 'llm';

/** Game mode: free-for-all (default) or team battle */
export type GameMode = 'ffa' | 'team';

/** Stable identity of a tank in the expected full lineup */
export interface RosterEntry {
  id: string;
  name: string;
  token: string;
  team?: TeamName;
}

/** Team-shared dice pool — rolled once per team turn, shared by all team tanks */
export interface TeamDicePool {
  team: TeamName;
  roll: [number, number];
  used: [boolean, boolean];
  /** Which tank is currently using the dice (for tracking) */
  activeTankId?: string;
}

export interface Tank {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  direction: Direction;
  lastRoll: [number, number] | null;
  usedDice: [boolean, boolean];
  score: number;
  hitsTaken?: number;
  token: string;
  turnPhase: TurnPhase;
  rotationsThisTurn?: number;
  inactive?: boolean;
  /** Team battle only — undefined in free-for-all */
  team?: TeamName;
  /** Team battle only — spawn index within team (0-based) */
  teamIndex?: number;
}

/** Sent once after a fire action; cleared after animation window */
export interface ShotAnimation {
  fromTankId: string;
  /** Cells the dot travels through, starting at circle position */
  path: { x: number; y: number }[];
  hit: boolean;
  hitTankId?: string;
}

/** Sent once after a move action; cleared after animation window */
export interface MoveAnimation {
  tankId: string;
  /** Cells the tank steps through, from old position to new position */
  path: { x: number; y: number }[];
}

export interface GameEvent {
  type:
    | 'register'
    | 'start'
    | 'rotate'
    | 'roll'
    | 'fire_hit'
    | 'fire_miss'
    | 'move'
    | 'move_blocked'
    | 'turn_skip'
    | 'eliminated'
    | 'kicked'
    | 'reset'
    | 'end';
  seq: number;
  tankId?: string;
  tankName?: string;
  message: string;
  timestamp: number;
  /** Attached to fire_hit / fire_miss events — dashboard uses this to animate the shot */
  shotData?: ShotAnimation;
  /** Attached to move events — dashboard uses this to animate the movement */
  moveData?: MoveAnimation;
}

export interface GameState {
  status: 'lobby' | 'running' | 'ended';
  currentTurnId: string | null;
  turnIndex: number;
  turnOrder: string[];
  tanks: Record<string, Tank>;
  events: GameEvent[];
  eventSeq: number;
  winner?: string;
  turnStartedAt?: number;
  version?: number;
  /** Team battle mode — defaults to 'ffa' when absent */
  mode?: GameMode;
  /** Team-shared dice pools, keyed by team */
  dicePool?: Partial<Record<TeamName, TeamDicePool>>;
  /** Team rosters (tank ids) — survives tank deletion on elimination */
  teamRosters?: Record<TeamName, string[]>;
  /** Winning team in team mode */
  winnerTeam?: TeamName;
  /** Organizer-configured team sizes (team mode) */
  teamSizes?: Record<TeamName, number>;
  /** Registered tank identities retained across eliminations so Reset restores everyone */
  registeredRoster?: RosterEntry[];
  /** Expected full lineup for the current mode — Reset always restores this exact roster */
  baseRoster?: RosterEntry[];
  /** Mode used to build baseRoster */
  baseMode?: GameMode;
  /** Team sizes used to build baseRoster (team mode) */
  baseTeamSizes?: Record<TeamName, number>;
}
