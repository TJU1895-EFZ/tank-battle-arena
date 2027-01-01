#!/usr/bin/env python3
"""
Tank Battle Arena — Agent Supervisor
====================================
Keeps exactly one agent process alive for every tank in the arena's expected
lineup (baseRoster). Because it reads the live roster from /api/game/state,
switching modes or team sizes in the admin panel automatically starts the right
`RuleBot-N` / `tju-llm-N` agents and stops the stale ones.

Usage:
  python supervisor.py [--url http://localhost:3000] [--interval 2]
"""

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(HERE, "logs")


def log(msg):
    print(f"[supervisor] {msg}", flush=True)


def fetch_state(arena_url):
    url = arena_url.rstrip("/") + "/api/game/state"
    with urllib.request.urlopen(url, timeout=5) as resp:
        return json.load(resp)


def expected_agents(state):
    """Return {name: team_or_None} for the arena's full expected lineup."""
    roster = state.get("baseRoster") or []
    if roster:
        return {entry["name"]: entry.get("team") for entry in roster}
    # Fallback for older states without baseRoster: use lobby tanks
    return {
        t["name"]: t.get("team")
        for t in state.get("tanks", {}).values()
    }


def script_for(name, team):
    if team == "rules" or name.lower().startswith("rulebot"):
        return "rule_agent.py"
    return "mcp_agent.py"


def candidate_pythons():
    """Collect interpreter candidates (launcher PATH may differ from cmd.exe)."""
    seen = []

    def add(path):
        if path and os.path.isfile(path) and path not in seen:
            seen.append(path)

    add(sys.executable)
    for exe in ("python", "py"):
        add(shutil.which(exe))
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(
                ["py", "-0p"], text=True, stderr=subprocess.DEVNULL, timeout=5
            )
            for line in out.splitlines():
                match = re.search(r"([A-Za-z]:\\.*?\.exe)\s*$", line.strip(), re.IGNORECASE)
                if match:
                    add(match.group(1))
        except Exception:
            pass
    return seen


def resolve_python(script, cache):
    """Pick a Python interpreter that has the modules required by `script`."""
    if script in cache:
        return cache[script]
    modules = "mcp,dotenv,openai" if script == "mcp_agent.py" else "mcp"
    for candidate in candidate_pythons():
        try:
            result = subprocess.run(
                [candidate, "-c", f"import {modules}"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
            )
            if result.returncode == 0:
                cache[script] = candidate
                log(f"agent interpreter for {script}: {candidate}")
                return candidate
        except Exception:
            continue
    cache[script] = sys.executable
    log(f"WARNING: no interpreter with {modules} found; using {sys.executable}")
    return sys.executable


def kill_legacy_agents():
    """Stop orphan agent processes left by earlier manual launches.

    Only run once at startup, before spawning our own children. Matches the
    exact agent script names plus 'join' so unrelated Python processes are
    never touched.
    """
    if sys.platform != "win32":
        return
    ps = (
        "Get-CimInstance Win32_Process | "
        "Where-Object { $_.ProcessId -ne $PID -and "
        "$_.CommandLine -match '(rule_agent|mcp_agent)\\.py join' } | "
        "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
    )
    try:
        subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=15,
            check=False,
        )
    except Exception as exc:
        log(f"legacy agent cleanup skipped: {exc}")


def spawn_agent(name, team, arena_url, python_cache):
    script_name = script_for(name, team)
    script = os.path.join(HERE, script_name)
    python = resolve_python(script_name, python_cache)
    os.makedirs(LOG_DIR, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", name)
    log_path = os.path.join(LOG_DIR, f"{safe_name}.log")
    cmd = [python, "-u", script, "join", arena_url, "as", name]
    if team:
        cmd += ["--team", team]
    log_file = open(log_path, "a", encoding="utf-8")
    log_file.write(f"\n=== started {time.strftime('%Y-%m-%d %H:%M:%S')} ===\n")
    log_file.flush()
    kwargs = {
        "cwd": HERE,
        "stdin": subprocess.DEVNULL,
        "stdout": log_file,
        "stderr": subprocess.STDOUT,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    proc = subprocess.Popen(cmd, **kwargs)
    log(f"started {name} ({script_name}{' --team ' + team if team else ''}) -> logs/{safe_name}.log")
    return proc


def stop_agent(name, proc):
    try:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
    except Exception:
        pass
    log(f"stopped {name}")


def main():
    parser = argparse.ArgumentParser(description="Tank Battle Arena agent supervisor")
    parser.add_argument("--url", default="http://localhost:3000", help="Arena base URL")
    parser.add_argument("--interval", type=float, default=2.0, help="Poll interval in seconds")
    args = parser.parse_args()

    # Write our own logs to a file instead of stdout. On Windows a console that
    # is put into selection mode blocks any process writing to it, which made the
    # supervisor silently freeze mid-game and stop swapping agents when the lineup
    # changed (leaving tanks with no controller until they timed out).
    os.makedirs(LOG_DIR, exist_ok=True)
    _log_stream = open(os.path.join(LOG_DIR, "supervisor.log"), "a", encoding="utf-8")
    sys.stdout = _log_stream
    sys.stderr = _log_stream

    log(f"watching {args.url} (agent logs: agent-template/logs/)")
    kill_legacy_agents()

    children = {}  # name -> subprocess.Popen
    last_spawn = {}  # name -> monotonic timestamp (crash-loop backoff)
    python_cache = {}
    stopping = False

    def shutdown(_signum, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGINT, shutdown)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, shutdown)

    try:
        while not stopping:
            try:
                state = fetch_state(args.url)
                expected = expected_agents(state)
            except Exception as exc:
                log(f"arena unavailable: {exc}")
                time.sleep(args.interval)
                continue

            # Drop stale or exited children
            for name in list(children):
                if name not in expected or children[name].poll() is not None:
                    stop_agent(name, children.pop(name))

            # Spawn missing agents (with a short backoff to avoid crash loops)
            now = time.monotonic()
            for name, team in expected.items():
                if name not in children and now - last_spawn.get(name, 0) >= 3:
                    children[name] = spawn_agent(name, team, args.url, python_cache)
                    last_spawn[name] = now
                    time.sleep(0.15)

            time.sleep(args.interval)
    finally:
        for name, proc in list(children.items()):
            stop_agent(name, proc)
        log("shutdown complete")


if __name__ == "__main__":
    main()
