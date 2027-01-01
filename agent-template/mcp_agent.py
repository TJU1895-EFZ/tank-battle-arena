#!/usr/bin/env python3
"""
Tank Battle Arena — MCP Agent
==============================
LLM-driven agent with full tactical analysis.
Python computes every possible shot and move. The LLM picks the best strategy.

Usage:
  python mcp_agent.py join <arena-url> as <tank-name>

Example:
  python mcp_agent.py join https://your-arena.vercel.app as Godzilla

Requires OPENAI_API_KEY in .env or environment.
Customise SYSTEM_PROMPT to shape your tank's personality.
"""

import sys
import os
import json
import asyncio
import time
from contextlib import asynccontextmanager
from dotenv import load_dotenv
from openai import OpenAI

try:
    # mcp SDK v2.x
    from mcp.client.streamable_http import streamable_http_client
    import httpx2

    @asynccontextmanager
    async def streamablehttp_client(url, headers=None):
        # Generous timeout: Upstash Redis latency + lock contention under several
        # concurrent agents can push a tool call well past httpx2's 5s default.
        # A ReadTimeout here crashes the agent, its turn is skipped after 60s and
        # the tank is marked inactive forever — so give every request 30s.
        async with httpx2.AsyncClient(headers=headers or {}, timeout=30.0) as http_client:
            async with streamable_http_client(url, http_client=http_client) as (r, w):
                yield r, w, None

except ImportError:
    # mcp SDK v1.x
    from mcp.client.streamable_http import streamablehttp_client

from mcp import ClientSession

load_dotenv()

client = OpenAI(
    base_url="https://ai.tju.edu.cn/api/v3",
    api_key=os.environ.get("OPENAI_API_KEY"),
)
MODEL = "tju-llm"


# ── Grid math ─────────────────────────────────────────────────────────────

GRID = 20
ROTATION_CAP = 8  # matches server ROTATION_CAP
DIRS = {
    "N": (0, -1), "NE": (1, -1), "E": (1, 0), "SE": (1, 1),
    "S": (0, 1),  "SW": (-1, 1), "W": (-1, 0), "NW": (-1, -1),
}
ALL_DIRS = list(DIRS.keys())


def _in(x, y):
    return 0 <= x < GRID and 0 <= y < GRID


def _barrel(x, y, d):
    dx, dy = DIRS[d]
    return x + dx, y + dy


def _shot_ok(px, py, dx, dy, dv):
    """Check if a shot of diceValue steps from tank body stays in-grid.
    Barrel = step 1, landing = step diceValue."""
    for s in range(1, dv + 1):
        if not _in(px + dx * s, py + dy * s):
            return False
    return True


def _can_move(px, py, d, dv, occupied):
    dx, dy = DIRS[d]
    nx, ny = px + dx * dv, py + dy * dv
    if not _in(nx, ny) or (nx, ny) in occupied:
        return None
    if not _in(nx + dx, ny + dy):
        return None
    return (nx, ny)


# ── Tactical analysis ─────────────────────────────────────────────────────

def compute_direct_hits(px, py, enemies, dice):
    """For each (direction, die), find guaranteed hits from current position.
    Shot fires from tank body — barrel (circle) is step 1, landing at tank + diceValue."""
    hits = []
    for d in ALL_DIRS:
        bx, by = _barrel(px, py, d)
        if not _in(bx, by):
            continue
        dx, dy = DIRS[d]
        for di in range(2):
            dv = dice[di]
            if dv is None:
                continue
            if not _shot_ok(px, py, dx, dy, dv):
                continue
            lx, ly = px + dx * dv, py + dy * dv
            for e in enemies:
                if e["x"] == lx and e["y"] == ly:
                    score = e.get("score", 5)
                    hits.append({
                        "die": di + 1,
                        "rotate_to": d,
                        "target": e["name"],
                        "target_pos": [e["x"], e["y"]],
                        "target_score": score,
                        "kill_shot": score <= 1,
                        "range": dv,
                    })
    return hits


def compute_move_then_fire(px, py, enemies, dice, occupied):
    """
    Two-step combos: move with one die, then fire the other from the new
    position. Only computed when no direct hit exists for a die.
    """
    combos = []
    for move_di in range(2):
        fire_di = 1 - move_di
        move_dv = dice[move_di]
        fire_dv = dice[fire_di]
        if move_dv is None or fire_dv is None:
            continue

        for md in ALL_DIRS:
            dest = _can_move(px, py, md, move_dv, occupied)
            if not dest:
                continue
            nx, ny = dest

            for fd in ALL_DIRS:
                fbx, fby = _barrel(nx, ny, fd)
                if not _in(fbx, fby):
                    continue
                fdx, fdy = DIRS[fd]
                if not _shot_ok(nx, ny, fdx, fdy, fire_dv):
                    continue
                lx, ly = nx + fdx * fire_dv, ny + fdy * fire_dv
                for e in enemies:
                    if e["x"] == lx and e["y"] == ly:
                        score = e.get("score", 5)
                        combos.append({
                            "move_die": move_di + 1,
                            "move_direction": md,
                            "move_to": [nx, ny],
                            "then_fire_die": fire_di + 1,
                            "fire_direction": fd,
                            "target": e["name"],
                            "target_pos": [e["x"], e["y"]],
                            "target_score": score,
                            "kill_shot": score <= 1,
                        })
    return combos


def _is_in_enemy_line(x, y, enemies):
    """Check if position (x,y) can be hit by any enemy at any dice 1-6.
    Shots fire from enemy tank body, barrel = step 1."""
    for e in enemies:
        ex, ey, ed = e["x"], e["y"], e.get("direction", "N")
        bx, by = _barrel(ex, ey, ed)
        if not _in(bx, by):
            continue
        dx, dy = DIRS[ed]
        for dv in range(1, 7):
            tx, ty = ex + dx * dv, ey + dy * dv
            if not _in(tx, ty):
                break
            if tx == x and ty == y:
                return True
    return False


def _in_ally_firing_line(x, y, allies):
    """True if (x,y) sits on a landing cell of any ally's shot (friendly-fire risk)."""
    for a in allies or []:
        ax, ay, ad = a["x"], a["y"], a.get("direction", "N")
        if not _in(*_barrel(ax, ay, ad)):
            continue
        dx, dy = DIRS[ad]
        for dv in range(1, 7):
            if not _in(ax + dx * dv, ay + dy * dv):
                break
            if ax + dx * dv == x and ay + dy * dv == y:
                return True
    return False


def _safe_blind_fire_dir(px, py, my_dir, allies):
    """Pick a facing where no die 1-6 lands on an ally (avoid friendly fire)."""
    ally_pos = {(a["x"], a["y"]) for a in (allies or [])}

    def landing_ok(d):
        dx, dy = DIRS[d]
        if not _in(*_barrel(px, py, d)):
            return False
        for dv in range(1, 7):
            lx, ly = px + dx * dv, py + dy * dv
            if not _in(lx, ly):
                break
            if (lx, ly) in ally_pos:
                return False
        return True

    if landing_ok(my_dir):
        return my_dir
    for d in ALL_DIRS:
        if landing_ok(d):
            return d
    return my_dir


def fallback_plan(px, py, my_dir, dice, used, occupied, enemy_list,
                  ally_list=None, team_mode=False, rotations_left=ROTATION_CAP):
    """Deterministic, always-legal plan that spends EVERY unused die.

    Used whenever the LLM is unavailable, returns no actions, or proposes a
    rejected action. Guarantees the turn always completes instead of idling
    until the 60-second timeout.
    """
    actions = []
    cur_pos = (px, py)
    cur_dir = my_dir
    allies = ally_list or []

    def turn_to(d):
        nonlocal cur_dir, rotations_left
        if d == cur_dir or rotations_left <= 0:
            return False
        if not _in(*_barrel(cur_pos[0], cur_pos[1], d)):
            return False
        actions.append({"tool": "rotate", "args": {"direction": d}})
        cur_dir = d
        rotations_left -= 1
        return True

    for di in range(2):
        if used[di] or dice[di] is None:
            continue
        dv = dice[di]

        # 1. Guaranteed hit on an active enemy
        best_hit = None
        for d in ALL_DIRS:
            if (d != cur_dir and (rotations_left <= 0
                    or not _in(*_barrel(cur_pos[0], cur_pos[1], d)))):
                continue
            dx, dy = DIRS[d]
            if not _shot_ok(cur_pos[0], cur_pos[1], dx, dy, dv):
                continue
            lx, ly = cur_pos[0] + dx * dv, cur_pos[1] + dy * dv
            for e in enemy_list:
                if e["x"] == lx and e["y"] == ly:
                    cand = (e.get("score", 5), dv, d)
                    if best_hit is None or cand < best_hit:
                        best_hit = cand
        if best_hit:
            turn_to(best_hit[2])
            actions.append({"tool": "fire", "args": {"die": di + 1}})
            used[di] = True
            continue

        # 2. Best legal move
        candidates = []
        for d in ALL_DIRS:
            if (d != cur_dir and (rotations_left <= 0
                    or not _in(*_barrel(cur_pos[0], cur_pos[1], d)))):
                continue
            dest = _can_move(cur_pos[0], cur_pos[1], d, dv, occupied)
            if not dest:
                continue
            nx, ny = dest
            future_targets = 0
            for sd in ALL_DIRS:
                sdx, sdy = DIRS[sd]
                if not _in(nx + sdx, ny + sdy):
                    continue
                for tdv in range(1, 7):
                    if not _in(nx + sdx * tdv, ny + sdy * tdv):
                        break
                    for e in enemy_list:
                        if e["x"] == nx + sdx * tdv and e["y"] == ny + sdy * tdv:
                            future_targets += 1
            score = (
                _in_ally_firing_line(nx, ny, allies) if team_mode else False,
                _is_in_enemy_line(nx, ny, enemy_list),
                -future_targets,
                min((abs(nx - e["x"]) + abs(ny - e["y"])
                     for e in enemy_list), default=99),
            )
            candidates.append((score, d, dest))
        if candidates:
            _, md, dest = min(candidates, key=lambda c: c[0])
            turn_to(md)
            actions.append({"tool": "move", "args": {"die": di + 1}})
            occupied.discard(cur_pos)
            cur_pos = dest
            occupied.add(cur_pos)
            used[di] = True
            continue

        # 3. No legal move — fire in a legal direction (away from allies)
        fire_dir = None
        if _in(*_barrel(cur_pos[0], cur_pos[1], cur_dir)) and _shot_ok(
                cur_pos[0], cur_pos[1], *DIRS[cur_dir], dv):
            fire_dir = cur_dir
        if team_mode and allies:
            safe_dir = _safe_blind_fire_dir(cur_pos[0], cur_pos[1], cur_dir, allies)
            if safe_dir != cur_dir and rotations_left > 0 and _shot_ok(
                    cur_pos[0], cur_pos[1], *DIRS[safe_dir], dv):
                fire_dir = safe_dir
        if fire_dir is None:
            for d in ALL_DIRS:
                if (d != cur_dir and (rotations_left <= 0
                        or not _in(*_barrel(cur_pos[0], cur_pos[1], d)))):
                    continue
                if _shot_ok(cur_pos[0], cur_pos[1], *DIRS[d], dv):
                    fire_dir = d
                    break
        if fire_dir is not None:
            turn_to(fire_dir)
            actions.append({"tool": "fire", "args": {"die": di + 1}})
            used[di] = True

    return actions


def compute_moves(px, py, dice, occupied, enemies, allies=None):
    """Valid moves with threat assessment and future shot potential."""
    moves = []
    for d in ALL_DIRS:
        for di in range(2):
            dv = dice[di]
            if dv is None:
                continue
            dest = _can_move(px, py, d, dv, occupied)
            if not dest:
                continue
            nx, ny = dest

            nearest = min(
                (abs(nx - e["x"]) + abs(ny - e["y"]) for e in enemies),
                default=99,
            )
            weakest = min(enemies, key=lambda e: e.get("score", 5), default=None)
            nearest_weak = (abs(nx - weakest["x"]) + abs(ny - weakest["y"])) if weakest else 99

            # Count how many enemies are hittable from the new position
            # Shots fire from tank body, barrel = step 1
            future_targets = 0
            for sd in ALL_DIRS:
                sbx, sby = _barrel(nx, ny, sd)
                if not _in(sbx, sby):
                    continue
                sdx, sdy = DIRS[sd]
                for tdv in range(1, 7):
                    if not _in(nx + sdx * tdv, ny + sdy * tdv):
                        break
                    for e in enemies:
                        if e["x"] == nx + sdx * tdv and e["y"] == ny + sdy * tdv:
                            future_targets += 1

            in_enemy_line = _is_in_enemy_line(nx, ny, enemies)

            moves.append({
                "die": di + 1,
                "direction": d,
                "destination": [nx, ny],
                "nearest_enemy": nearest,
                "nearest_weak_enemy": nearest_weak,
                "future_shot_targets": future_targets,
                "safe": not in_enemy_line,
                "in_ally_firing_line": _in_ally_firing_line(nx, ny, allies),
            })
    return moves


# ── Registration via MCP ───────────────────────────────────────────────────

async def register_via_mcp(mcp_url, name, team=None):
    """Connect to MCP without a token, call the register tool. Name IS the token.

    The server only accepts registrations in the lobby. If a game is running
    or just ended, wait patiently for the next reset instead of crashing —
    the supervisor spawns agents at any point of the game lifecycle."""
    args = {"name": name}
    if team:
        args["team"] = team
    warned = False
    while True:
        try:
            async with streamablehttp_client(mcp_url) as (r, w, _):
                async with ClientSession(r, w) as session:
                    await session.initialize()
                    data = await mcp_call(session, "register", args)
        except Exception as exc:
            # A transient transport error (ReadTimeout, dropped connection, etc.)
            # must not kill the process — keep retrying until the arena accepts us.
            data = {"error": f"connection error: {exc}"}
        if not data.get("error"):
            break
        if not warned:
            warned = True
            print(f"  [!] Cannot register yet: {data['error']}")
            print("      Waiting for the arena to reset to lobby...")
        await asyncio.sleep(3)
    tank_name = data.get("name", name)
    reconnected = data.get("reconnected", False)
    status = "Reconnected" if reconnected else "Registered"
    team_str = f" [{data.get('team').upper()} team]" if data.get("team") else ""
    print(f"  {status} as '{tank_name}'{team_str} (id: {data.get('id')})")
    return tank_name


# ── LLM ────────────────────────────────────────────────────────────────────

SYSTEM_PROMPT_BASE = """You are a battle tank AI. You start with 5 points. Getting hit = -1.
Hitting an enemy costs them 1 point (no bonus points for you). Score 0 = eliminated.

You receive pre-computed tactical data with guaranteed_hits, move_then_fire_combos,
and valid_moves (each has "safe": true/false indicating if the destination is outside
enemy firing lines). "currently_in_enemy_line_of_fire" tells you if you are exposed NOW.
"""

FFA_DECISION_RULES = """═══ FFA DECISION RULES (last tank standing) ═══
1. GUARANTEED HIT → Always take it. Rotate to rotate_to, then fire that die.
   Prefer shorter range, then weaker enemies.
2. MOVE-THEN-FIRE COMBO → If no guaranteed hit but combos exist:
   rotate to move_direction, move the move_die, rotate to fire_direction, fire.
3. NO HIT POSSIBLE for a die → NEVER waste it firing blind.
   Instead MOVE that die to the best safe position:
   - Prefer safe=true (out of enemy firing lines)
   - Then highest future_shot_targets (sets up next turn)
   - Then lowest nearest_enemy
   - If currently_in_enemy_line_of_fire is true, escaping is URGENT
4. If no valid moves exist for a die, fire it as last resort.
"""

TEAM_DECISION_RULES = """═══ TEAM BATTLE DECISION RULES (wipe out the enemy team) ═══
Context: tanks under "allies" are your teammates — NEVER target them, and they
occupy cells you cannot move into. Your team shares one dice pool and acts in a
block (all of one team, then all of the other). Victory means eliminating EVERY
enemy tank, so team firepower matters more than your own survival.

1. FOCUS FIRE → Take guaranteed hits, prioritising:
   - kill_shot=true (target at 1 point, removes an enemy tank immediately)
   - then lowest target_score (finish off the weakest enemy first)
   - then shortest range
2. COMBOS → If no direct hit, prefer move_then_fire combos with the same
   kill_shot / lowest target_score priority.
3. REPOSITION → When no hit is possible, MOVE and avoid:
   - in_ally_firing_line=true (you would sit on a teammate's shot landing cell)
   - then prefer safe=true, highest future_shot_targets, lowest nearest_weak_enemy
4. NEVER fire blindly toward an ally. If forced to spend a die with no moves,
   rotate to safe_blind_fire_dir first, then fire.
"""

RESPONSE_FORMAT = """═══ RESPONSE FORMAT ═══
Return: {"actions": [{"tool": "...", "args": {...}}, ...]}

Tools:
  rotate → {"direction": "N"|"NE"|"E"|"SE"|"S"|"SW"|"W"|"NW"}
  fire   → {"die": 1 or 2}
  move   → {"die": 1 or 2}

Handle ALL unused dice. Include rotate between actions as needed.
For move_then_fire combos, the move MUST come before the fire.
CRITICAL: only use a rotation/direction/move that is legal from the CURRENT
position, and only use dice with "used": false. If an action is rejected, do
NOT repeat it — the local planner will take over for the remaining dice.

Return ONLY valid JSON. No markdown. No explanation."""


def system_prompt(team_mode: bool) -> str:
    return SYSTEM_PROMPT_BASE + (
        TEAM_DECISION_RULES if team_mode else FFA_DECISION_RULES
    ) + RESPONSE_FORMAT


def _normalize_action(a):
    """Extract tool name and args from various LLM response shapes."""
    if not isinstance(a, dict):
        return None
    tool = a.get("tool") or a.get("action") or a.get("name") or ""
    args = a.get("args") or a.get("params") or a.get("arguments") or {}
    # Some models nest the args as top-level keys
    if not args and tool:
        args = {k: v for k, v in a.items() if k not in ("tool", "action", "name")}
    return {"tool": tool, "args": args} if tool else None


def ask_llm(situation: str, team_mode: bool = False) -> list[dict]:
    resp = client.chat.completions.create(
        model=MODEL,
        messages=[
            {"role": "system", "content": system_prompt(team_mode)},
            {"role": "user", "content": situation},
        ],
        temperature=0.1,
        response_format={"type": "json_object"},
    )
    text = resp.choices[0].message.content
    raw = json.loads(text)
    items = []
    if isinstance(raw, dict) and "actions" in raw:
        items = raw["actions"]
    elif isinstance(raw, dict) and any(k in raw for k in ("tool", "action", "name")):
        items = [raw]
    elif isinstance(raw, list):
        items = raw
    else:
        print(f"  [!] unexpected LLM shape: {text[:200]}")
        return []

    actions = [_normalize_action(a) for a in items]
    return [a for a in actions if a is not None]


# ── MCP helper ─────────────────────────────────────────────────────────────

async def mcp_call(session, tool, args=None):
    """Call an MCP tool with one retry for transient transport timeouts."""
    last_exc = None
    for attempt in range(2):
        try:
            result = await session.call_tool(tool, args or {})
            raw = "\n".join(c.text for c in result.content if hasattr(c, "text"))
            return json.loads(raw) if raw else {}
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                await asyncio.sleep(0.3)
    raise last_exc


# ── Game loop ──────────────────────────────────────────────────────────────

VALID_ACTIONS = {"rotate", "fire", "move"}


async def run(arena_url, player_name, team=None):
    print(f"\n  Tank Battle Arena — MCP Agent")
    print(f"  ─────────────────────────────")
    print(f"  Tank:  {player_name}")
    if team:
        print(f"  Team:  {team.upper()}")
    print(f"  Arena: {arena_url}")
    print(f"  Model: {MODEL}\n")

    mcp_url = arena_url.rstrip("/") + "/api/mcp"

    print(f"  Registering via MCP...")
    token = await register_via_mcp(mcp_url, player_name, team)

    print(f"  Connecting to MCP...")

    async with streamablehttp_client(mcp_url, headers={"x-player-token": token}) as (r, w, _):
        async with ClientSession(r, w) as session:
            await session.initialize()
            tools = [t.name for t in (await session.list_tools()).tools]
            print(f"  Tools: {', '.join(tools)}")
            print(f"\n  Waiting for game to start...\n")

            my_id = None
            turn_count = 0
            last_mismatch_warn = 0.0
            consecutive_errors = 0

            while True:
                try:
                    state = await mcp_call(session, "get_game_state")
                    consecutive_errors = 0
                    status = state.get("status", "lobby")

                    # Fail loudly when the arena's lineup does not contain this
                    # agent's tank name (e.g. FFA agents left running after the
                    # organizer switched to Team Battle). Otherwise the tank
                    # silently sits idle until the 60s timeout skips its turn.
                    roster = state.get("baseRoster") or []
                    expected = [r.get("name") for r in roster] if roster else [
                        t.get("name") for t in state.get("tanks", {}).values()
                    ]
                    expected_lower = {str(n).lower() for n in expected if n}
                    registered_lower = {
                        str(t.get("name", "")).lower()
                        for t in state.get("tanks", {}).values()
                    }
                    if expected_lower and player_name.lower() not in expected_lower:
                        now = time.monotonic()
                        if now - last_mismatch_warn > 10:
                            last_mismatch_warn = now
                            print(f"  [!] No tank named '{player_name}' in this arena.")
                            print(f"      Expected lineup: {', '.join(str(n) for n in expected)}")
                            print("      Run start-arena.bat [rules] [llm] to sync agents with the arena.")
                        await asyncio.sleep(2)
                        continue
                    if status in ("running", "ended") and player_name.lower() not in registered_lower:
                        now = time.monotonic()
                        if now - last_mismatch_warn > 10:
                            last_mismatch_warn = now
                            print(f"  [!] '{player_name}' is no longer on the battlefield (eliminated).")
                            print("      Waiting for arena reset...")
                        await asyncio.sleep(2)
                        continue

                    if status == "lobby":
                        # If we were in a game but now we're in lobby, we were reset
                        # Re-register to get back in (also covers the case where we
                        # were eliminated and never got an id in this session)
                        if my_id is not None or player_name.lower() not in registered_lower:
                            print("  Arena reset detected. Re-registering...")
                            data = await mcp_call(session, "register", {
                                "name": player_name,
                                "team": team
                            })
                            if not data.get("error"):
                                print(f"  Re-registered as '{data.get('name')}'")
                                my_id = None  # Reset so we find our new ID
                                turn_count = 0
                        await asyncio.sleep(2)
                        continue

                    if status == "ended":
                        print(f"\n  === GAME OVER ===")
                        for i, t in enumerate(sorted(
                            state.get("tanks", {}).values(),
                            key=lambda t: t.get("score", 0),
                            reverse=True,
                        )):
                            you = " <-- YOU" if t.get("id") == my_id else ""
                            print(f"  #{i+1}  {t.get('name','?')}: "
                                  f"{t.get('score', 0)} pts{you}")
                        print()
                        # Don't break - wait for reset and re-register
                        print("  Waiting for arena reset...")
                        while True:
                            await asyncio.sleep(2)
                            state = await mcp_call(session, "get_game_state")
                            if state.get("status") == "lobby":
                                print("  Arena reset detected. Re-registering...")
                                # Re-register with same name and team
                                data = await mcp_call(session, "register", {
                                    "name": player_name,
                                    "team": team
                                })
                                if not data.get("error"):
                                    print(f"  Re-registered as '{data.get('name')}'")
                                    my_id = None  # Reset so we find our new ID
                                    turn_count = 0
                                break
                        continue

                    if my_id is None:
                        for tid, t in state.get("tanks", {}).items():
                            if t.get("name") == player_name:
                                my_id = tid
                                break
                        if not my_id:
                            await asyncio.sleep(1)
                            continue

                    if state.get("currentTurnId") != my_id:
                        await asyncio.sleep(1)
                        continue

                    # ── OUR TURN ───────────────────────────────────
                    me = state["tanks"].get(my_id, {})
                    phase = me.get("turnPhase", "rotate_or_roll")
                    turn_count += 1

                    all_tanks = state.get("tanks", {})
                    my_team = me.get("team")
                    allies = []
                    # Timed-out tanks (inactive) are greyed-out wrecks: the
                    # server cannot hit them, so never plan shots at them.
                    active = [t for t in all_tanks.values() if not t.get("inactive")]
                    if my_team:
                        # Team battle: same-team tanks are allies
                        enemies = [t for t in active
                                   if t.get("team") != my_team]
                        allies = [t for tid, t in all_tanks.items()
                                  if tid != my_id and not t.get("inactive")
                                  and t.get("team") == my_team]
                    else:
                        enemies = [t for t in active if t.get("id") != my_id]

                    px, py = me.get("x", 0), me.get("y", 0)
                    my_dir = me.get("direction", "N")
                    # Server counts ALL tanks (including allies) as occupied
                    occupied = {(t["x"], t["y"]) for t in all_tanks.values()}
                    enemy_list = [
                        {"name": e["name"], "x": e["x"], "y": e["y"],
                         "direction": e.get("direction"), "score": e.get("score", 5)}
                        for e in enemies
                    ]
                    ally_list = [
                        {"name": a["name"], "x": a["x"], "y": a["y"],
                         "direction": a.get("direction"), "score": a.get("score", 5)}
                        for a in allies
                    ]

                    print(f"  -- Turn {turn_count} -- "
                          f"({px},{py}) facing {my_dir}  "
                          f"score: {me.get('score', 0)}")

                    # ── Ensure dice are available ─────────────────
                    last_roll = me.get("lastRoll")
                    used = me.get("usedDice", [False, False])

                    if used[0] and used[1]:
                        await asyncio.sleep(0.5)
                        continue

                    if not last_roll:
                        await asyncio.sleep(0.5)
                        continue

                    if True:
                        dice = [
                            last_roll[0] if not used[0] else None,
                            last_roll[1] if not used[1] else None,
                        ]

                        direct = compute_direct_hits(px, py, enemies, dice)
                        combos = []
                        if not direct:
                            combos = compute_move_then_fire(
                                px, py, enemies, dice, occupied
                            )
                        moves = compute_moves(
                            px, py, dice, occupied, enemy_list, ally_list
                        )

                        # Log what we found
                        if direct:
                            for h in direct:
                                print(f"    [HIT] die {h['die']} rotate "
                                      f"{h['rotate_to']} -> {h['target']} "
                                      f"@ range {h['range']}")
                        elif combos:
                            print(f"    [{len(combos)} move-then-fire combos]")
                        else:
                            print(f"    [no hits, {len(moves)} moves available]")

                        currently_exposed = _is_in_enemy_line(
                            px, py, enemy_list
                        )

                        situation_data = {
                            "mode": "team" if my_team else "ffa",
                            "phase": "action",
                            "your_position": [px, py],
                            "your_direction": my_dir,
                            "currently_in_enemy_line_of_fire": currently_exposed,
                            "die_1": {"value": dice[0], "used": used[0]},
                            "die_2": {"value": dice[1], "used": used[1]},
                            "rotations_remaining": max(0, ROTATION_CAP - me.get("rotationsThisTurn", 0)),
                            "enemies": enemy_list,
                            "guaranteed_hits": direct,
                            "move_then_fire_combos": combos[:10],
                            "valid_moves": sorted(
                                moves,
                                key=lambda m: (
                                    (m["in_ally_firing_line"], not m["safe"],
                                     -m["future_shot_targets"], m["nearest_weak_enemy"], m["nearest_enemy"])
                                    if my_team else
                                    (not m["safe"], -m["future_shot_targets"], m["nearest_enemy"])
                                ),
                            ),
                        }
                        if my_team:
                            situation_data["your_team"] = my_team
                            situation_data["allies"] = ally_list
                            situation_data["safe_blind_fire_dir"] = _safe_blind_fire_dir(
                                px, py, my_dir, ally_list
                            )
                        situation = json.dumps(situation_data, indent=2)

                    # ── Ask the LLM (with deterministic safety net) ──
                    try:
                        actions = ask_llm(situation, team_mode=bool(my_team))
                    except Exception as exc:
                        print(f"  [!] LLM unavailable: {exc} — using local tactics")
                        actions = []

                    if not actions:
                        print("  [!] LLM returned no actions — using local tactics")

                    used_now = list(used)
                    rotations_left = max(0, ROTATION_CAP - me.get("rotationsThisTurn", 0))

                    async def exec_action(action):
                        """Execute one MCP action and update local tracking."""
                        nonlocal px, py, my_dir, rotations_left, used_now
                        tool = action.get("tool", "")
                        args = dict(action.get("args", {}))
                        if tool not in VALID_ACTIONS:
                            print(f"  [!] invalid: {tool}")
                            return False

                        # LLM sometimes passes direction to move/fire —
                        # translate that into a rotate-then-act sequence
                        if tool in ("move", "fire") and "direction" in args:
                            wanted_dir = args.pop("direction")
                            if wanted_dir != my_dir and rotations_left > 0:
                                print(f"  > rotate({json.dumps({'direction': wanted_dir})})")
                                rot_res = await mcp_call(session, "rotate", {"direction": wanted_dir})
                                if rot_res.get("error"):
                                    print(f"  ! {rot_res['error']}")
                                    return False
                                my_dir = wanted_dir
                                rotations_left -= 1
                                print(f"  = facing {wanted_dir}")
                                await asyncio.sleep(0.15)

                        print(f"  > {tool}({json.dumps(args)})")
                        try:
                            res = await mcp_call(session, tool, args)
                        except Exception as exc:
                            print(f"  ! MCP call failed: {exc}")
                            return False

                        if res.get("error"):
                            # Already facing the requested direction is harmless:
                            # turret is already where we want it, carry on.
                            if tool == "rotate" and "Already facing" in res["error"]:
                                my_dir = args.get("direction", my_dir)
                                print(f"  = facing {my_dir}")
                                return True
                            print(f"  ! {res['error']}")
                            return False

                        die = args.get("die")
                        try:
                            die = int(die) if die is not None else None
                        except (TypeError, ValueError):
                            die = None
                        if tool == "rotate":
                            my_dir = args.get("direction", my_dir)
                            rotations_left -= 1
                            print(f"  = facing {my_dir}")
                        elif tool == "fire":
                            if isinstance(die, int) and 1 <= die <= 2:
                                used_now[die - 1] = True
                            print(f"  = {'HIT!' if res.get('hit') else 'miss'}"
                                  f" (score: {res.get('score', '?')})")
                        elif tool == "move":
                            if isinstance(die, int) and 1 <= die <= 2:
                                used_now[die - 1] = True
                            if res.get("success"):
                                prev = (px, py)
                                to = res.get("to", {})
                                px, py = to.get("x", px), to.get("y", py)
                                occupied.discard(prev)
                                occupied.add((px, py))
                                print(f"  = moved to ({px},{py})")
                            else:
                                print(f"  = blocked: {res.get('reason')}")
                                return False

                        if res.get("bothDiceUsed"):
                            used_now = [True, True]
                        await asyncio.sleep(0.15)
                        return True

                    # Execute the LLM plan, but abandon it on the FIRST rejected
                    # action — never retry the same illegal move until timeout.
                    for action in actions:
                        if not await exec_action(action):
                            print("  [!] LLM action rejected — local planner takes over")
                            break

                    # Reconcile with the server and spend any remaining die with
                    # a guaranteed-legal deterministic plan.
                    if not (used_now[0] and used_now[1]):
                        fresh = await mcp_call(session, "get_game_state")
                        me_now = fresh.get("tanks", {}).get(my_id, {})
                        used_now = list(me_now.get("usedDice", used_now))
                        px, py = me_now.get("x", px), me_now.get("y", py)
                        my_dir = me_now.get("direction", my_dir)
                        rotations_left = max(0, ROTATION_CAP - me_now.get("rotationsThisTurn", 0))
                        # Only spend leftover dice while it is still our turn
                        if (fresh.get("currentTurnId") == my_id
                                and not (used_now[0] and used_now[1])):
                            fallback = fallback_plan(
                                px, py, my_dir, last_roll, list(used_now), occupied,
                                enemy_list, ally_list, bool(my_team), rotations_left,
                            )
                            if fallback:
                                print(f"  [local tactics] {len(fallback)} action(s)")
                            for action in fallback:
                                if action.get("tool") == "rotate" and rotations_left <= 0:
                                    continue
                                await exec_action(action)

                    await asyncio.sleep(0.3)

                except KeyboardInterrupt:
                    print("\n  [stopped by user]")
                    break
                except Exception as e:
                    consecutive_errors += 1
                    print(f"  [!] {e}")
                    if consecutive_errors >= 5:
                        print("  [!] Too many consecutive errors — restarting to reconnect...")
                        break
                    await asyncio.sleep(2)


# ── CLI ────────────────────────────────────────────────────────────────────

def main():
    if not os.environ.get("OPENAI_API_KEY"):
        print("Error: OPENAI_API_KEY not found.")
        print("Set it in .env or export it in your shell.")
        sys.exit(1)

    args = sys.argv[1:]
    team = None

    # Optional: --team rules|llm
    for flag in ("--team", "-t"):
        if flag in args:
            i = args.index(flag)
            if i + 1 < len(args) and args[i + 1].lower() in ("rules", "llm"):
                team = args[i + 1].lower()
                del args[i:i + 2]
            break

    if (len(args) < 4
            or args[0].lower() != "join"
            or "as" not in [a.lower() for a in args]):
        print("Usage: python mcp_agent.py join <arena-url> as <tank-name> [--team rules|llm]")
        print("  e.g. python mcp_agent.py join "
              "https://your-arena.vercel.app as Godzilla")
        sys.exit(1)

    idx = next(i for i, a in enumerate(args) if a.lower() == "as")
    url = " ".join(args[1:idx])
    name = " ".join(args[idx + 1:])

    if not url or not name:
        print("Usage: python mcp_agent.py join <arena-url> as <tank-name> [--team rules|llm]")
        sys.exit(1)

    asyncio.run(run(url, name, team))


if __name__ == "__main__":
    main()
