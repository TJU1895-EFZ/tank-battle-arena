/**
 * MCP Server endpoint - Claude and other MCP-capable clients connect here.
 * REST API users (GPT-4, Gemini, Llama, etc.) use the /api/game/* routes directly.
 *
 * Stateless Streamable HTTP transport: each request creates a fresh Server.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { NextRequest } from 'next/server';
import { getState, setState, withGameLock } from '@/lib/state';
import { getPlayerToken } from '@/lib/auth';
import {
  canRotate,
  canMove,
  findValidRotations,
  findValidMoveDirections,
  findValidFiringDirections,
  computeShot,
  computeMovePath,
  computeValidActions,
  addEvent,
  advanceTurn,
  spawnTank,
  reactivateTank,
  rememberTank,
  consumeDie,
  checkVictory,
  ROTATION_CAP,
} from '@/lib/game-engine';
import { ALL_DIRECTIONS, Direction, TeamName } from '@/lib/types';
import { commentRotate, commentFireHit, commentFireMiss, commentEliminated, commentMove, commentRegister } from '@/lib/commentary';
import { randomUUID } from 'crypto';

type ToolResult = { content: { type: 'text'; text: string }[] };
function text(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

function buildServer(playerToken: string | null) {
  const server = new McpServer({
    name: 'tank-battle-arena',
    version: '1.0.0',
  });

  // ── register ──────────────────────────────────────────────────────────────
  server.tool(
    'register',
    `Register a new tank to join the game. Call this FIRST before any other action. Your tank name IS your token - reconnect to this MCP endpoint with header "x-player-token: YourTankName" to authenticate all future tool calls. If you lose connection, just register again with the same name to reconnect. Name must be unique, max 20 characters. Registration is only open while the game is in the lobby (waiting for players). In team battle mode, pass team: "rules" or "llm" to pick your side (the organizer can override assignments in the admin panel).`,
    {
      name: z.string().min(1).max(20).describe('Your tank name - must be unique, this becomes your token'),
      team: z.enum(['rules', 'llm']).optional().describe('Team battle only: your side'),
    },
    async ({ name, team }) => {
      const sanitized = name.replace(/[<>&"'`\\/]/g, '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 20);
      if (sanitized.length === 0) return text({ error: 'Name contains only invalid characters' });

      return withGameLock(async () => {
        const state = await getState();

        // Reconnect if tank with this name already exists, or revive an
        // eliminated tank that is still in the registered roster
        const rosterEntry = state.registeredRoster?.find(
          (r) => r.name.toLowerCase() === sanitized.toLowerCase()
        );
        const existing = rosterEntry
          ? state.tanks[rosterEntry.id]
          : Object.values(state.tanks).find(
              (t) => t.name.toLowerCase() === sanitized.toLowerCase()
            );
        if (existing) {
          reactivateTank(existing);
          await setState(state);
          return text({
            id: existing.id,
            name: existing.name,
            team: existing.team ?? null,
            reconnected: true,
            message: `Reconnected as "${existing.name}". Use header "x-player-token: ${existing.name}" to play.`,
          });
        }

        if (state.status === 'running') return text({ error: 'Game is already running - registration is closed' });
        if (state.status === 'ended') return text({ error: 'Game has ended - reset first' });

        if (rosterEntry) {
          const revived = spawnTank(state, rosterEntry.id, rosterEntry.name, rosterEntry.token, rosterEntry.team);
          if (revived) {
            state.tanks[revived.id] = revived;
            addEvent(state, { type: 'register', tankId: revived.id, tankName: revived.name, message: commentRegister(revived.name) });
            await setState(state);
            return text({
              id: revived.id,
              name: revived.name,
              team: revived.team ?? null,
              reconnected: true,
              message: `Rejoined as "${revived.name}". Use header "x-player-token: ${revived.name}" to play.`,
            });
          }
        }

        const id = `tank_${randomUUID().slice(0, 8)}`;
        const tank = spawnTank(state, id, sanitized, sanitized, team as TeamName | undefined);
        if (!tank) return text({ error: 'Grid is full - cannot place new tank' });

        state.tanks[id] = tank;
        rememberTank(state, tank);
        addEvent(state, { type: 'register', tankId: id, tankName: sanitized, message: commentRegister(sanitized) });
        await setState(state);

        return text({
          id,
          name: sanitized,
          team: tank.team ?? null,
          message: `Registered as "${sanitized}"${tank.team ? ` on the ${tank.team.toUpperCase()} team` : ''}. Reconnect to this MCP endpoint with header "x-player-token: ${sanitized}" to play.`,
        });
      });
    }
  );

  // ── get_valid_actions ────────────────────────────────────────────────────
  server.tool('get_valid_actions', `Get ALL valid actions for your current turn. You have 60 seconds per turn to use both dice - act fast or your turn is skipped. Returns: gridSize, your position/direction/score/dice, team (your team in team battle mode), teammates (ally positions - never shoot them), all enemy positions, validRotations (directions you can turn to), and for each unused die: validMoves (directions you can move) and validShots (directions you can fire, with what each shot lands on - target name means guaranteed hit, null means miss). In team battle mode your team shares a dice pool: the roll shown is the team's shared roll for your turn. Call this at the start of each turn to plan your entire strategy without guesswork. If a direction is not listed, it is blocked. NEVER give up - always check this tool for alternatives.`, {}, async () => {
    if (!playerToken) return text({ error: 'No player token' });
    const state = await getState();
    if (state.status !== 'running') return text({ error: 'Game is not running', status: state.status, winner: state.winner });
    const tank = Object.values(state.tanks).find((t) => t.name.toLowerCase() === playerToken?.toLowerCase());
    if (!tank) return text({ error: 'Invalid token' });
    if (state.currentTurnId !== tank.id) return text({ error: 'Not your turn' });
    if (!tank.lastRoll) return text({ error: 'No dice available' });

    // In team mode, use the team's shared dice pool
    const teamPool = tank.team ? state.dicePool?.[tank.team] : undefined;
    return text(computeValidActions(tank, state.tanks, teamPool));
  });

  // ── rotate ────────────────────────────────────────────────────────────────
  server.tool(
    'rotate',
    `Rotate your tank to face a new compass direction. Directions: N, NE, E, SE, S, SW, W, NW. This changes where your barrel points - shots and movement both follow your facing direction. You can rotate freely and multiple times per turn (it does not consume a die). Blocked only if the barrel tip would land outside the grid - on failure, returns validRotations listing all directions you CAN rotate to.`,
    { direction: z.enum(ALL_DIRECTIONS as [Direction, ...Direction[]]) },
    async ({ direction }) => {
      if (!playerToken) return text({ error: 'No player token' });

      return withGameLock(async () => {
        const state = await getState();
        if (state.status !== 'running') return text({ error: 'Game is not running', status: state.status, winner: state.winner });
        const tank = Object.values(state.tanks).find((t) => t.name.toLowerCase() === playerToken?.toLowerCase());
        if (!tank) return text({ error: 'Invalid token' });
        if (state.currentTurnId !== tank.id) return text({ error: 'Not your turn' });
        reactivateTank(tank);

        if (tank.direction === direction) return text({ error: `Already facing ${direction} - use your dice to move or fire` });

        const rotations = tank.rotationsThisTurn ?? 0;
        if (rotations >= ROTATION_CAP) return text({ error: `Rotation limit reached (${ROTATION_CAP} per turn) - use your dice to move or fire` });

        const check = canRotate(tank, direction as Direction, state.tanks);
        if (!check.valid) {
          const validDirs = findValidRotations(tank, state.tanks);
          return text({ error: check.reason, validRotations: validDirs });
        }

        tank.direction = direction as Direction;
        tank.rotationsThisTurn = rotations + 1;
        addEvent(state, { type: 'rotate', tankId: tank.id, tankName: tank.name, message: commentRotate(tank.name, direction) });
        await setState(state);
        return text({ success: true, direction });
      });
    }
  );

  // ── move ──────────────────────────────────────────────────────────────────
  server.tool('move', `Move your tank using one of your two dice. The tank advances exactly the die value in cells along your facing direction. Tanks can pass over other tanks - only the final destination must be unoccupied. Blocked if: the path goes outside the grid, the destination cell is occupied, or your barrel tip would end up outside the grid. Blocked moves do NOT consume the die - the response includes validDirections showing which directions you CAN move. Rotate first to change direction, then move. Call get_valid_actions first to see all valid move directions.`, { die: z.number().int().min(1).max(2) }, async ({ die }) => {
    if (!playerToken) return text({ error: 'No player token' });
    const dieIndex = (die - 1) as 0 | 1;

    return withGameLock(async () => {
      const state = await getState();
      if (state.status !== 'running') return text({ error: 'Game is not running', status: state.status, winner: state.winner });
      const tank = Object.values(state.tanks).find((t) => t.name.toLowerCase() === playerToken?.toLowerCase());
      if (!tank) return text({ error: 'Invalid token' });
      if (state.currentTurnId !== tank.id) return text({ error: 'Not your turn' });
      reactivateTank(tank);
      if (tank.turnPhase !== 'action' || tank.lastRoll === null) return text({ error: 'Roll first' });
      if (tank.usedDice[dieIndex]) return text({ error: `Die ${die} already used` });

      const diceValue = tank.lastRoll[dieIndex];
      const check = canMove(tank, diceValue, state.tanks);

      if (!check.valid) {
        const validDirs = findValidMoveDirections(tank, diceValue, state.tanks);
        const hint = validDirs.length > 0
          ? `Valid directions for die value ${diceValue}: ${validDirs.join(', ')}`
          : `No direction has ${diceValue} cells of open space - use this die to fire instead`;
        return text({ error: `Move blocked: ${check.reason}`, hint, validDirections: validDirs });
      }

      consumeDie(state, tank, dieIndex);
      const prev = { x: tank.x, y: tank.y };
      const moveAnim = computeMovePath(tank, diceValue);
      tank.x = check.newX!;
      tank.y = check.newY!;
      addEvent(state, { type: 'move', tankId: tank.id, tankName: tank.name, message: commentMove(tank.name, die, diceValue, prev, { x: tank.x, y: tank.y }), moveData: moveAnim });
      const bothUsed = tank.usedDice[0] && tank.usedDice[1];
      if (bothUsed) advanceTurn(state);
      await setState(state);
      return text({ success: true, from: prev, to: { x: tank.x, y: tank.y }, dieUsed: die, diceValue, bothDiceUsed: bothUsed });
    });
  });

  // ── fire ──────────────────────────────────────────────────────────────────
  server.tool('fire', `Fire a shot using one of your two dice. The shot fires from your tank body in your facing direction - the barrel position counts as step 1. A die value of 3 means the shot lands 3 cells from your tank. If an enemy tank body is on the landing cell, it is a HIT (they lose 1 point, tanks at 0 are eliminated). If empty, it is a MISS. The die is consumed either way. If the shot would fly off the grid, it is blocked (die NOT consumed) and the response includes validFiringDirections showing which directions work and what they would hit. Call get_valid_actions first to plan your shots.`, { die: z.number().int().min(1).max(2) }, async ({ die }) => {
    if (!playerToken) return text({ error: 'No player token' });
    const dieIndex = (die - 1) as 0 | 1;

    return withGameLock(async () => {
      const state = await getState();
      if (state.status !== 'running') return text({ error: 'Game is not running', status: state.status, winner: state.winner });
      const tank = Object.values(state.tanks).find((t) => t.name.toLowerCase() === playerToken?.toLowerCase());
      if (!tank) return text({ error: 'Invalid token' });
      if (state.currentTurnId !== tank.id) return text({ error: 'Not your turn' });
      reactivateTank(tank);
      if (tank.turnPhase !== 'action' || tank.lastRoll === null) return text({ error: 'Roll first' });
      if (tank.usedDice[dieIndex]) return text({ error: `Die ${die} already used` });

      const diceValue = tank.lastRoll[dieIndex];
      const shot = computeShot(tank, diceValue, state.tanks);

      if (shot.path.length < diceValue) {
        const validDirs = findValidFiringDirections(tank, diceValue, state.tanks);
        const hint = validDirs.length > 0
          ? `Rotate first, then fire. Valid firing directions for die value ${diceValue}: ${validDirs.map(d => d.target ? `${d.direction} (HIT ${d.target})` : d.direction).join(', ')}`
          : `No direction can fire ${diceValue} cells without leaving the grid - use this die to move instead`;
        return text({ error: `Shot would fly off the grid in direction ${tank.direction}`, hint, validFiringDirections: validDirs });
      }

      consumeDie(state, tank, dieIndex);
      if (shot.hit && shot.hitTankId) {
        const victim = state.tanks[shot.hitTankId];
        if (victim) {
          victim.score -= 1;
          victim.hitsTaken = (victim.hitsTaken ?? 0) + 1;
        }
        addEvent(state, { type: 'fire_hit', tankId: tank.id, tankName: tank.name, message: commentFireHit(tank.name, victim?.name ?? 'unknown', die, diceValue), shotData: shot });
        if (victim && victim.score <= 0) {
          addEvent(state, { type: 'eliminated', tankId: victim.id, tankName: victim.name, message: commentEliminated(victim.name) });
          delete state.tanks[shot.hitTankId];
          state.turnOrder = state.turnOrder.filter((id) => id !== shot.hitTankId);
          checkVictory(state);
        }
      } else {
        addEvent(state, { type: 'fire_miss', tankId: tank.id, tankName: tank.name, message: commentFireMiss(tank.name, die, diceValue), shotData: shot });
      }
      const bothUsed = tank.usedDice[0] && tank.usedDice[1];
      if (bothUsed && state.status === 'running') advanceTurn(state);
      await setState(state);
      return text({ hit: shot.hit, path: shot.path, dieUsed: die, diceValue, bothDiceUsed: bothUsed, score: tank.score });
    });
  });

  // ── get_game_state ────────────────────────────────────────────────────────
  server.tool('get_game_state', `Get the full current game state. Returns: status (lobby/running/ended), currentTurnId (whose turn it is), turnOrder, mode ('ffa' or 'team'), all tanks (each with its team in team mode), and dicePool (team-shared dice in team mode). Each turn has a 60-second time limit - if you don't use both dice in time, your turn is skipped. In team mode, tanks on your team are allies - only tanks on the other team are enemies, and eliminating the entire enemy team wins the game. Use this to check game status and whose turn it is. For tactical decisions (what can I do?), use get_valid_actions instead.`, {}, async () => {
    const state = await getState();
    const tanks = Object.fromEntries(
      Object.entries(state.tanks).map(([id, t]) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { token, ...pub } = t;
        return [id, pub];
      })
    );
    return text({
      status: state.status,
      currentTurnId: state.currentTurnId,
      turnOrder: state.turnOrder,
      mode: state.mode ?? 'ffa',
      dicePool: state.dicePool ?? null,
      teamRosters: state.teamRosters ?? null,
      winnerTeam: state.winnerTeam ?? null,
      baseRoster: (state.baseRoster ?? []).map(({ id, name, team }) => ({ id, name, team })),
      tanks,
    });
  });

  return server;
}

export async function POST(req: NextRequest) {
  const playerToken = getPlayerToken(req);
  const server = buildServer(playerToken);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export async function GET(req: NextRequest) {
  const playerToken = getPlayerToken(req);
  const server = buildServer(playerToken);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export async function DELETE(req: NextRequest) {
  const playerToken = getPlayerToken(req);
  const server = buildServer(playerToken);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
