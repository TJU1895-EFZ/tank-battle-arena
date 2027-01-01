#!/usr/bin/env python3
"""
Tank Battle Arena — Rule-Based Agent
=====================================
Zero-LLM agent. All tactics computed in Python; decisions made by
deterministic rules. No API key required.

Usage:
  python rule_agent.py join <arena-url> as <tank-name> [--team rules|llm]

Example:
  python rule_agent.py join http://localhost:3000 as RuleBot
  python rule_agent.py join http://localhost:3000 as RuleBot-1 --team rules
"""

import sys
import json
import asyncio
import time
from contextlib import asynccontextmanager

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

# ── Grid math ─────────────────────────────────────────────────────────────

GRID = 20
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
    """Shot of diceValue steps from tank body stays in-grid."""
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
    """Guaranteed hits from current position."""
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
    """Two-step combos: move with one die, fire the other."""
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
    """Can position (x,y) be hit by any enemy at any dice 1-6?"""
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


# ── Decision rules (replaces the LLM) ─────────────────────────────────────

def decide(direct, combos, moves, exposed, dice=None, px=None, py=None, my_dir=None):
    """Deterministic policy:
    1. Guaranteed hit -> take it (prefer killing blow / closer range).
    2. Move-then-fire combo -> execute it.
    3. Otherwise move to the best safe position.
    4. No moves -> fire blind as last resort.
    """
    # 1. Direct hits
    if direct:
        # Prefer hits on low-score enemies (more likely to eliminate),
        # then shorter range (less risk of being intercepted).
        best = sorted(direct, key=lambda h: (h["range"],))[0]
        return [
            {"tool": "rotate", "args": {"direction": best["rotate_to"]}},
            {"tool": "fire", "args": {"die": best["die"]}},
        ]

    # 2. Move-then-fire combos
    if combos:
        c = combos[0]
        return [
            {"tool": "rotate", "args": {"direction": c["move_direction"]}},
            {"tool": "move", "args": {"die": c["move_die"]}},
            {"tool": "rotate", "args": {"direction": c["fire_direction"]}},
            {"tool": "fire", "args": {"die": c["then_fire_die"]}},
        ]

    # 3. Move: prefer safe, then most future targets, then nearest enemy
    if moves:
        best = sorted(
            moves,
            key=lambda m: (not m["safe"], -m["future_shot_targets"], m["nearest_enemy"]),
        )[0]
        return [
            {"tool": "rotate", "args": {"direction": best["direction"]}},
            {"tool": "move", "args": {"die": best["die"]}},
        ]

    # 4. Last resort: fire an unused die in a guaranteed-legal direction
    if px is not None and py is not None:
        return _blind_fire_actions(px, py, my_dir or "N", dice)
    die = 1 if (dice is None or dice[0] is not None) else 2
    return [{"tool": "fire", "args": {"die": die}}]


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


def _blind_fire_actions(px, py, my_dir, dice, allies=None):
    """Spend an unused die with a shot that is guaranteed to land in-grid.

    The old fallback fired in the current facing without checking the grid — near
    the map edge that shot often went off-grid, the server rejected it WITHOUT
    consuming the die, and the tank re-picked the same blocked shot forever until
    its turn timed out. Always choose a legal direction instead."""
    die = 1 if (dice is None or dice[0] is not None) else 2
    dv = dice[die - 1]
    ally_pos = {(a["x"], a["y"]) for a in (allies or [])}

    def in_grid_and_ally_safe(d):
        dx, dy = DIRS[d]
        if not _shot_ok(px, py, dx, dy, dv):
            return False
        return not any((px + dx * s, py + dy * s) in ally_pos for s in range(1, dv + 1))

    if in_grid_and_ally_safe(my_dir):
        direction = my_dir
    else:
        direction = next((d for d in ALL_DIRS if in_grid_and_ally_safe(d)), None)
        if direction is None:
            # Extremely crowded: fall back to any in-grid direction (friendly
            # fire is disabled server-side, so this is at worst a harmless miss).
            direction = next(
                (d for d in ALL_DIRS if _shot_ok(px, py, *DIRS[d], dv)),
                my_dir,
            )

    actions = []
    if direction != my_dir:
        actions.append({"tool": "rotate", "args": {"direction": direction}})
    actions.append({"tool": "fire", "args": {"die": die}})
    return actions


def decide_team(direct, combos, moves, exposed, allies=None, my_dir=None, safe_fire_dir=None, dice=None, px=None, py=None):
    """Team-battle policy: focus fire to eliminate enemies, avoid friendly fire.

    Differences from FFA (decide):
      - Prioritise finishing off / weakening the lowest-score enemy instead of
        simply taking the nearest shot (team wins by wiping the enemy roster).
      - Avoid positions that sit in a teammate's firing line.
      - Move toward the weakest enemy when no shot is available.
      - Never blind-fire into a teammate when forced to spend a die.
    """
    # 1. Focus fire: killing blow > lowest remaining score > shortest range
    if direct:
        best = sorted(
            direct,
            key=lambda h: (
                not h.get("kill_shot", False),
                h.get("target_score", 5),
                h["range"],
            ),
        )[0]
        return [
            {"tool": "rotate", "args": {"direction": best["rotate_to"]}},
            {"tool": "fire", "args": {"die": best["die"]}},
        ]

    # 2. Move-then-fire combo, same focus-fire priority
    if combos:
        c = sorted(
            combos,
            key=lambda c: (
                not c.get("kill_shot", False),
                c.get("target_score", 5),
            ),
        )[0]
        return [
            {"tool": "rotate", "args": {"direction": c["move_direction"]}},
            {"tool": "move", "args": {"die": c["move_die"]}},
            {"tool": "rotate", "args": {"direction": c["fire_direction"]}},
            {"tool": "fire", "args": {"die": c["then_fire_die"]}},
        ]

    # 3. Reposition: avoid ally firing lines, stay safe, set up shots on weak enemies
    if moves:
        best = sorted(
            moves,
            key=lambda m: (
                m.get("in_ally_firing_line", False),
                not m["safe"],
                -m["future_shot_targets"],
                m["nearest_weak_enemy"],
                m["nearest_enemy"],
            ),
        )[0]
        return [
            {"tool": "rotate", "args": {"direction": best["direction"]}},
            {"tool": "move", "args": {"die": best["die"]}},
        ]

    # 4. Last resort: spend a die firing in a guaranteed-legal direction
    if px is not None and py is not None:
        return _blind_fire_actions(px, py, my_dir or "N", dice, allies)
    actions = []
    if safe_fire_dir and safe_fire_dir != my_dir:
        actions.append({"tool": "rotate", "args": {"direction": safe_fire_dir}})
    die = 1 if (dice is None or dice[0] is not None) else 2
    actions.append({"tool": "fire", "args": {"die": die}})
    return actions


# ── Registration via MCP ───────────────────────────────────────────────────

async def register_via_mcp(mcp_url, name, team=None):
    """Connect to MCP without a token, call the register tool. Name IS the token.

    The server only accepts registrations in the lobby. If a game is running
    or just ended, wait patiently for the next reset instead of crashing."""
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


# ── MCP helper ─────────────────────────────────────────────────────────────

async def mcp_call(session, tool, args=None):
    result = await session.call_tool(tool, args or {})
    raw = "\n".join(c.text for c in result.content if hasattr(c, "text"))
    return json.loads(raw) if raw else {}


# ── Game loop ──────────────────────────────────────────────────────────────

VALID_ACTIONS = {"rotate", "fire", "move"}


async def run(arena_url, player_name, team=None):
    print(f"\n  Tank Battle Arena — RULE Agent (no LLM)")
    print(f"  ─────────────────────────────")
    print(f"  Tank:  {player_name}")
    if team:
        print(f"  Team:  {team.upper()}")
    print(f"  Arena: {arena_url}\n")

    mcp_url = arena_url.rstrip("/") + "/api/mcp"

    print(f"  Registering via MCP...")
    token = await register_via_mcp(mcp_url, player_name, team)

    print(f"  Connecting to MCP...")

    async with streamablehttp_client(mcp_url, headers={"x-player-token": token}) as (r, w, _):
        async with ClientSession(r, w) as session:
            await session.initialize()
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

                    last_roll = me.get("lastRoll")
                    used = me.get("usedDice", [False, False])

                    if used[0] and used[1]:
                        await asyncio.sleep(0.5)
                        continue

                    if not last_roll:
                        await asyncio.sleep(0.5)
                        continue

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
                    moves = compute_moves(px, py, dice, occupied, enemy_list, ally_list)

                    if direct:
                        for h in direct:
                            print(f"    [HIT] die {h['die']} rotate "
                                  f"{h['rotate_to']} -> {h['target']} "
                                  f"@ range {h['range']}")
                    elif combos:
                        print(f"    [{len(combos)} move-then-fire combos]")
                    else:
                        print(f"    [no hits, {len(moves)} moves available]")

                    exposed = _is_in_enemy_line(px, py, enemy_list)
                    if my_team:
                        actions = decide_team(
                            direct, combos, moves, exposed,
                            allies=ally_list, my_dir=my_dir,
                            safe_fire_dir=_safe_blind_fire_dir(px, py, my_dir, ally_list),
                            dice=dice,
                            px=px, py=py,
                        )
                    else:
                        actions = decide(direct, combos, moves, exposed, dice=dice,
                                         px=px, py=py, my_dir=my_dir)

                    # ── Execute ─────────────────────────────────────
                    for action in actions:
                        tool = action.get("tool", "")
                        args = action.get("args", {})

                        if tool not in VALID_ACTIONS:
                            print(f"  [!] invalid: {tool}")
                            continue

                        print(f"  > {tool}({json.dumps(args)})")
                        res = await mcp_call(session, tool, args)

                        if res.get("error"):
                            print(f"  ! {res['error']}")
                        elif tool == "fire":
                            print(f"  = {'HIT!' if res.get('hit') else 'miss'}"
                                  f" (score: {res.get('score', '?')})")
                        elif tool == "move":
                            if res.get("success"):
                                to = res.get("to", {})
                                px, py = to.get("x", px), to.get("y", py)
                                print(f"  = moved to ({px},{py})")
                            else:
                                print(f"  = blocked: {res.get('reason')}")
                        elif tool == "rotate":
                            my_dir = args.get("direction", my_dir)
                            print(f"  = facing {my_dir}")

                        await asyncio.sleep(0.3)

                    await asyncio.sleep(0.5)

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
        print("Usage: python rule_agent.py join <arena-url> as <tank-name> [--team rules|llm]")
        sys.exit(1)

    idx = next(i for i, a in enumerate(args) if a.lower() == "as")
    url = " ".join(args[1:idx])
    name = " ".join(args[idx + 1:])

    if not url or not name:
        print("Usage: python rule_agent.py join <arena-url> as <tank-name> [--team rules|llm]")
        sys.exit(1)

    asyncio.run(run(url, name, team))


if __name__ == "__main__":
    main()