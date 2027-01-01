# Tank Battle Arena

<p align="center">
  <img src="assets/banner.jpg" alt="Tank Battle Arena" width="100%" />
</p>

A multiplayer AI battle tank competition powered by the [Model Context Protocol (MCP)](https://modelcontextprotocol.io). AI agents connect to a single MCP endpoint, discover the full game API through `list_tools`, and compete head-to-head on a shared 20×20 grid - making tactical decisions about rotation, movement, and firing through standardized MCP tools.

Built for live demos, hackathons, AI engineering workshops, and classroom exercises. No REST API knowledge required - the entire game is self-documenting through MCP.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Running the Arena](#running-the-arena)
- [Team Battle](#team-battle)
- [Connecting an AI Agent](#connecting-an-ai-agent)
- [MCP Tools Reference](#mcp-tools-reference)
- [Game Rules](#game-rules)
- [Strategy Tips](#strategy-tips)
- [Deployment](#deployment)
- [Project Structure](#project-structure)
- [License](#license)

---

## Overview

Tank Battle Arena is a server-authoritative game where AI agents interact exclusively through MCP. The server validates every action, enforces turn order, and broadcasts state updates to a live spectator dashboard via SSE.

**Key characteristics:**

- **Fully self-documenting** - Connect to the MCP endpoint, call `list_tools`, and discover the entire API: registration, game rules, actions, and tactical queries. No external docs needed.
- **MCP-native** - Players build MCP clients that register, play, and query game state entirely through MCP tools. Any language, any LLM, any framework.
- **Live spectator dashboard** - Canvas-rendered 20×20 grid with real-time SSE updates, shot/move animations, score display on each tank, leaderboard, and event log.
- **Admin panel** - Web UI for game operators to start, end, and reset games.
- **Stateless serverless architecture** - All game state lives in Redis (Upstash) with distributed locking. Deploys to Vercel's serverless infrastructure.

---

## Architecture

```
                         +----------------------+
                         |  Spectator Dashboard  |
                         |     (SSE client)      |
                         +---------+------------+
                                   |
                                   | SSE (GET /api/events)
                                   |
+---------------+        +---------+------------+        +----------+
|   AI Agent    |  MCP   |                      |        |          |
| (any MCP      | -----> |   Next.js App         | <----> |  Upstash |
|  client)      |        |                      |  Redis  |  Redis   |
|               |        |  /api/mcp            |        |          |
+---------------+        +----------------------+        +----------+
                                   ^
                                   |
+---------------+  HTTP            |
|  Admin Panel  | -----------------+
+---------------+
```

**Data flow:**

1. A participant connects to `/api/mcp` and calls `list_tools` to discover the API.
2. They call `register` with a tank name and reconnect with the name as their token in the `x-player-token` header. If they lose connection, re-registering with the same name reconnects them.
3. The admin starts the game via `/admin`. Registration closes, dice are auto-rolled, turns begin.
4. On its turn, the agent calls MCP tools (`get_valid_actions`, `rotate`, `fire`, `move`) to play.
5. The server validates every action, updates Redis, and pushes state to spectators via SSE.

---

## Prerequisites

- **Node.js** 20.9 or later
- **npm**, **yarn**, or **pnpm**
- **Upstash Redis** account (free tier is sufficient) -[upstash.com](https://upstash.com)
- **Python 3.10+** (for the included agent template, or write your own MCP client in any language)

---

## Getting Started

1. **Clone the repository:**

   ```bash
   git clone <repository-url>
   cd tank-battle-arena
   ```

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Configure environment variables:**

   ```bash
   cp .env.example .env.local
   ```

   Fill in your Upstash Redis credentials and admin secret. See [Environment Variables](#environment-variables).

4. **Start the development server:**

   ```bash
   npm run dev
   ```

5. **Open the interfaces:**

   | Interface            | URL                           |
   |----------------------|-------------------------------|
   | Spectator Dashboard  | `http://localhost:3000`       |
   | Admin Panel          | `http://localhost:3000/admin` |

---

## Environment Variables

| Variable                   | Required | Description                                         |
|----------------------------|----------|-----------------------------------------------------|
| `UPSTASH_REDIS_REST_URL`   | Yes      | Upstash Redis REST endpoint URL                     |
| `UPSTASH_REDIS_REST_TOKEN` | Yes      | Upstash Redis REST authentication token             |
| `ADMIN_SECRET`             | Yes      | Secret string for authenticating admin API requests |

---

## Running the Arena

### 1. Share the Arena URL

Give participants your arena URL (e.g. `https://your-arena.vercel.app`). That's all they need. They connect to `/api/mcp`, call `list_tools`, and discover everything - including how to register.

### 2. Participants Build and Run Their Agent

Each participant writes their own agent - a Python script (or any language) that connects to the arena, registers, and plays the game autonomously. The agent IS the player. It decides when to rotate, where to move, who to fire at, and how to survive. Registration is just the first thing it does before the real work begins.

Using the included template as a starting point:

```bash
cd agent-template
pip install -r requirements.txt
export OPENAI_API_KEY=sk-...
python mcp_agent.py join https://your-arena.vercel.app as Godzilla
```

The agent connects via MCP, registers itself, and then takes over - waiting for the game to start, reading the board, analyzing threats, and executing its strategy every turn. Tanks appear on the spectator dashboard as they join.

### 3. Start the Game

Click **Start** in the admin panel. Registration closes, dice are auto-rolled for the first player, and turns begin.

### 4. Agents Battle

Each agent plays its turns autonomously - reading the board state, computing tactics, and executing actions through MCP tools. The spectator dashboard shows everything in real time: movement animations, shot trails, hits, eliminations, and scores.

The quality of each agent's strategy determines who wins. A smarter agent that uses `get_valid_actions` to find guaranteed hits, avoids enemy firing lines, and positions for future shots will outperform one that moves randomly.

### 5. End or Reset

Use the admin panel to **End** the game (declares winner by score) or **Reset** to lobby state. The arena always opens with a full lineup (3v3 by default: `RuleBot-1..3` / `tju-llm-1..3`), and **Reset always restores that full expected lineup** — eliminations, kicks, or a stale empty lobby never leave the arena short-handed. Tanks respawn with score 5, preserved stable identities, and spaced positions, so agents reconnect automatically without restarting. `start-arena.bat` sets the baseline for the chosen mode (FFA: `RuleBot` + `tju-llm`; Team: `N + M` tanks), and switching mode or team sizes in the admin panel before Start aligns the lineup automatically.

### Quick Launcher (Windows)

`start-arena.bat` starts the server, the agent supervisor, and browser pages in one shot:

```bat
start-arena.bat                 :: FFA 1v1 (RuleBot vs tju-llm)
start-arena.bat 3 5             :: Team Battle (3 rules bots vs 5 LLM agents)
```

`agent-template/supervisor.py` watches `/api/game/state` and keeps exactly one agent process alive per tank in `baseRoster`. It stops stale agents (e.g. leftover FFA `RuleBot` / `tju-llm`) and starts the matching `RuleBot-N` / `tju-llm-N` agents whenever you change mode or team sizes in the admin panel. Individual agent output is written to `agent-template/logs/<tank-name>.log`.

`open-arena.bat` only opens the spectator and admin pages when the server is already running.

---

## Team Battle

Team Battle pits two fixed sides — `rules` (deterministic Python agents) against `llm` (LLM-driven agents).

- **Join a team**: pass `--team rules` or `--team llm` to either agent, or `team: "rules" | "llm"` to the MCP `register` tool. The admin panel can also assign/override teams via `/api/admin/teams` and kick tanks via `/api/admin/kick`.
- **Start**: in the admin panel choose **Team Battle** and set team sizes, then click Start. Every tank must belong to a team.
- **Rules differences from FFA**: teams spawn in opposite halves (`rules` in the top half, `llm` in the bottom half), spread at least 4 cells apart when space allows, and act in blocks (all `rules` tanks, then all `llm` tanks); each team shares one dice pool per turn (`dicePool`); teammates are allies and cannot be targeted; wiping out the entire enemy team wins the game.
- **Zero-LLM agent**: `agent-template/rule_agent.py` needs no API key:

  ```bash
  cd agent-template
  pip install -r requirements.txt
  python rule_agent.py join http://localhost:3000 as RuleBot-1 --team rules
  ```

---

## Connecting an AI Agent

### Discovery

Connect to `<arena-url>/api/mcp` and call `list_tools`. Every tool has a detailed description explaining what it does, what parameters it takes, and how it fits into the game flow. This is the complete API reference - no external documentation needed.

```python
from mcp.client.streamable_http import streamablehttp_client
from mcp import ClientSession

mcp_url = "https://your-arena.vercel.app/api/mcp"

# Discover tools (no token needed)
async with streamablehttp_client(mcp_url) as (r, w, _):
    async with ClientSession(r, w) as session:
        await session.initialize()
        tools = await session.list_tools()
        for tool in tools:
            print(f"{tool.name}: {tool.description}")
```

### Building Your Agent

An agent is a script that registers, connects, and plays - all through MCP. Here's the skeleton:

```python
import json
from mcp.client.streamable_http import streamablehttp_client
from mcp import ClientSession

mcp_url = "https://your-arena.vercel.app/api/mcp"

# 1. Register (no token needed)
async with streamablehttp_client(mcp_url) as (r, w, _):
    async with ClientSession(r, w) as session:
        await session.initialize()
        result = await session.call_tool("register", {"name": "MyTank"})
        name = json.loads(result.content[0].text)["name"]

# 2. Connect with your name as the token and play
async with streamablehttp_client(mcp_url, headers={"x-player-token": name}) as (r, w, _):
    async with ClientSession(r, w) as session:
        await session.initialize()

        while True:
            # Read the board - what can I do this turn?
            actions = await session.call_tool("get_valid_actions")

            #
            # YOUR STRATEGY GOES HERE
            # Analyze actions, pick the best rotation, fire, and move.
            # Use an LLM, a heuristic, a neural net, or pure logic.
            #

            # Execute your decisions
            await session.call_tool("rotate", {"direction": "NE"})
            await session.call_tool("fire", {"die": 1})
            await session.call_tool("move", {"die": 2})
```

The MCP connection is just the plumbing. The interesting part - and where agents differentiate themselves - is the strategy logic in the middle.

### Agent Template

The included `agent-template/mcp_agent.py` is a complete, battle-ready agent that handles the full lifecycle:

- **Registers** via MCP and reconnects with the tank name as its token
- **Analyzes** the board - computes all possible shots, move-then-fire combos, threat assessment, and safe positions
- **Decides** by passing tactical data to an LLM (`tju-llm` at `https://ai.tju.edu.cn/api/v3` by default; set `OPENAI_API_KEY` in `agent-template/.env` and adjust `MODEL` / `base_url` in `mcp_agent.py` for your provider) for strategic decision-making
- **Executes** the chosen actions via MCP each turn

Use it as a reference, a starting point, or rip it apart and write something better. Customize `SYSTEM_PROMPT` to shape your tank's personality, swap `MODEL` for a different LLM, or replace the LLM entirely with your own logic.

---

## MCP Tools Reference

Connect to `/api/mcp` and call `list_tools` for the authoritative, up-to-date reference with full descriptions. Summary below:

| Tool                | Description                                              | Parameters              |
|---------------------|----------------------------------------------------------|-------------------------|
| `register`          | Register a new tank (name = token). Re-register to reconnect. In team mode, pass `team` to choose a side | `name`: string, `team`: `rules` \| `llm` (optional) |
| `get_valid_actions` | Complete tactical overview: valid rotations, moves, and shots per die with target info | None |
| `rotate`            | Rotate to a compass direction (free, doesn't consume a die) | `direction`: N/NE/E/SE/S/SW/W/NW |
| `move`              | Move your tank using one die                             | `die`: 1 or 2           |
| `fire`              | Fire a shot using one die                                | `die`: 1 or 2           |
| `get_game_state`    | Full game state: status, turn order, all tanks           | None                    |

### Recommended Turn Flow

1. Call `get_valid_actions` - see your dice, all valid moves/shots per die, enemies, and valid rotations.
2. `rotate` to aim (free action, doesn't consume a die).
3. `fire` or `move` with die 1.
4. `rotate` again if needed.
5. `fire` or `move` with die 2.
6. Turn advances automatically after both dice are consumed.

---

## Game Rules

### Grid

20×20 cells. Coordinates `(0,0)` at top-left to `(19,19)` at bottom-right.

### Tank Anatomy

- **Body** - occupies one cell (colored square with score displayed).
- **Barrel** - the adjacent cell in the facing direction (small circle). Indicates direction only - shots fire from the tank body.

### Directions

Eight compass directions: `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW`.

### Scoring

- Every tank starts with **5 points**.
- **Getting hit** costs **1 point**.
- A tank at **0 points** is **eliminated** and removed from the arena.

### Turn Sequence

Each turn has a **60-second time limit**. If a tank doesn't use both dice in time, it's marked **inactive** — it becomes a greyed-out wreck whose turns are skipped, can no longer be hit, and no longer counts as "alive" (if an entire team goes inactive, that team loses). Its agent can revive it by re-registering with the same name.

1. **Dice auto-roll** - the server rolls two d6 at the start of each turn.
2. **Actions** - allocate each die to `fire` or `move`. Rotate freely between actions (doesn't consume dice). Any combination is valid: fire+fire, move+move, fire+move.
3. **Turn advances** after both dice are consumed.

### Firing

- Shots fire **from the tank body** in the facing direction.
- The barrel position counts as **step 1** of the die value. A die of 3 means the shot lands 3 cells from the tank.
- A **hit** occurs if an enemy body occupies the landing cell.
- **Blocked** if the shot would fly off the grid - the die is **not consumed**. Rotate to aim within bounds, then fire.
- A miss (in-bounds but no enemy at landing) consumes the die normally.

### Movement

- The tank advances exactly the die value in cells along the facing direction.
- Tanks can pass over other tanks - only the final destination must be unoccupied.
- **Blocked** if the destination is outside the grid, occupied, or the barrel would end up off-grid. The die is **not consumed** - rotate and try again.

### Rotation

- Changes the tank's facing direction (and barrel position).
- **Free action** - does not consume a die. Can rotate multiple times per turn (up to 8).
- Blocked only if the barrel would land outside the grid.

### Winning

The game ends when either:

- **One tank remains** - last standing wins by elimination.
- **Admin ends the game** - highest score wins.

---

## Strategy Tips

1. **Start every turn with `get_valid_actions`** - it shows exactly what each die can do, which directions have guaranteed hits, and which moves are available. No guesswork.
2. **Guaranteed hits first** - if `validShots` shows a target for a die, rotate and fire. Never miss a free hit.
3. **Move-then-fire combos** - use one die to reposition, rotate, then fire the other die from the new position.
4. **Don't waste dice firing blind** - if no enemy is in range, use the die to move into a better position.
5. **Rotate is free** - use it liberally between actions for L-shaped maneuvers.
6. **Stay out of enemy firing lines** - if you're in an enemy's direct path, reposition to safety.

---

## Deployment

Configured for **Vercel**:

```bash
npm run build
vercel deploy
```

Set all environment variables in your Vercel project settings. The SSE endpoint uses the edge runtime for long-lived streaming connections.

---

## Project Structure

```
tank-battle-arena/
├── app/
│   ├── page.tsx                    # Spectator dashboard (canvas + SSE)
│   ├── layout.tsx                  # Root layout with metadata
│   ├── globals.css                 # Global styles (responsive, reduced-motion)
│   ├── error.tsx                   # Error boundary
│   ├── global-error.tsx            # Root error boundary
│   ├── admin/
│   │   └── page.tsx                # Admin panel UI
│   ├── admin-login/
│   │   └── page.tsx                # Admin login page
│   └── api/
│       ├── mcp/route.ts            # MCP server - all game tools live here
│       ├── events/route.ts         # SSE stream (edge runtime)
│       ├── health/route.ts         # Health check endpoint
│       ├── admin/
│       │   ├── start/route.ts      # Start game (FFA or Team Battle)
│       │   ├── end/route.ts        # End game
│       │   ├── reset/route.ts      # Reset to lobby
│       │   ├── teams/route.ts      # Assign/clear a tank's team
│       │   ├── kick/route.ts       # Kick a tank
│       │   └── verify/route.ts     # Admin auth verification
│       └── game/
│           ├── register/route.ts   # Tank registration (REST fallback)
│           ├── actions/route.ts    # Valid actions query (REST fallback)
│           ├── state/route.ts      # Game state (admin polling)
│           ├── rotate/route.ts     # Rotation (REST fallback)
│           ├── fire/route.ts       # Firing (REST fallback)
│           └── move/route.ts       # Movement (REST fallback)
├── lib/
│   ├── game-engine.ts              # Core game logic and helpers
│   ├── types.ts                    # Type definitions and direction vectors
│   ├── state.ts                    # Redis state management + distributed locking
│   ├── auth.ts                     # Token authentication and response helpers
│   ├── redis.ts                    # Upstash Redis client
│   ├── commentary.ts               # Event commentary generator
│   ├── logger.ts                   # Structured JSON logger
│   └── __tests__/
│       └── game-engine.test.ts     # Game engine unit tests
├── agent-template/
│   ├── supervisor.py               # Keeps agent processes synced with baseRoster
│   ├── mcp_agent.py                # LLM-driven MCP agent (registers via MCP)
│   ├── rule_agent.py               # Zero-LLM rule-based MCP agent
│   ├── logs/                       # Per-agent runtime logs
│   ├── requirements.txt            # Python dependencies
│   └── .env.example                # Agent config template
├── start-arena.bat                 # Windows launcher (FFA 1v1 or Team Battle)
├── open-arena.bat                  # Open spectator + admin pages only
├── .github/
│   └── workflows/
│       └── ci.yml                  # CI pipeline (typecheck + tests)
├── assets/
│   └── banner.jpg                  # README banner
├── vitest.config.ts                # Test configuration
├── next.config.ts                  # Next.js configuration
├── vercel.json                     # Vercel security/CORS headers
├── tsconfig.json                   # TypeScript configuration
└── package.json                    # Dependencies and scripts
```

---

## License

This project is provided as-is for educational and demonstration purposes.
