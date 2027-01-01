'use client';

import { useState, useEffect } from 'react';

interface Tank { id: string; name: string; color: string; score: number; x: number; y: number; inactive?: boolean; team?: 'rules' | 'llm'; }
interface GameState { status: string; tanks: Record<string, Tank>; currentTurnId: string | null; winner?: string; mode?: 'ffa' | 'team'; winnerTeam?: 'rules' | 'llm'; }

const TEAM_COLOR: Record<string, string> = { rules: '#4ecdc4', llm: '#ff6b6b' };
const TEAM_LABEL: Record<string, string> = { rules: 'RULES', llm: 'LLM' };

export default function AdminPage() {
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [authed, setAuthed] = useState(false);
  const [teamMode, setTeamMode] = useState(false);
  const [rulesSize, setRulesSize] = useState(1);
  const [llmSize, setLlmSize] = useState(1);

  const addLog = (msg: string) => setLog((l) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...l.slice(0, 49)]);

  const call = async (method: string, path: string, body?: object) => {
    try {
      const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (res.status === 401) { window.location.href = '/admin-login'; return null; }
      const data = await res.json();
      if (data.error) addLog(`❌ ${data.error}`);
      return data;
    } catch (e) {
      addLog(`❌ Network error: ${e}`);
      return null;
    }
  };

  // Verify session on mount
  useEffect(() => {
    fetch('/api/admin/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then((res) => { if (!res.ok) window.location.href = '/admin-login'; else setAuthed(true); })
      .catch(() => { window.location.href = '/admin-login'; });
  }, []);

  const startGame = async () => {
    const body = teamMode
      ? { mode: 'team', teamSizes: { rules: rulesSize, llm: llmSize } }
      : { mode: 'ffa' };
    const data = await call('POST', '/api/admin/start', body);
    if (data?.success) addLog(`🚀 ${data.message}`);
  };

  const assignTeam = async (tankId: string, team: 'rules' | 'llm' | null) => {
    const data = await call('POST', '/api/admin/teams', { tankId, team });
    if (data?.success) addLog(`🛡️ ${data.message}`);
  };

  const endGame = async () => {
    const data = await call('POST', '/api/admin/end');
    if (data?.winner) addLog(`🏁 Game ended. Winner: ${data.winner}`);
  };

  const resetArena = async () => {
    const data = await call('POST', '/api/admin/reset');
    if (data?.success) addLog('♻️ Arena reset');
  };

  const kickTank = async (tankId: string, tankName: string) => {
    const data = await call('POST', '/api/admin/kick', { tankId });
    if (data?.success) addLog(`🚫 ${data.message}`);
  };

  // Poll game state every 1.5s
  useEffect(() => {
    if (!authed) return;
    const id = setInterval(async () => {
      const data = await call('GET', '/api/game/state');
      if (data && !data.error) setGameState(data);
    }, 1500);
    return () => clearInterval(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);

  const tanks = gameState ? Object.values(gameState.tanks) : [];

  if (!authed) return (
    <div style={{ minHeight: '100vh', background: '#0d0d1a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ color: '#555', fontFamily: 'monospace', fontSize: 13 }}>Verifying session...</div>
    </div>
  );

  return (
    <div style={{ minHeight: '100vh', background: '#0d0d1a', color: '#e2e8f0', fontFamily: 'monospace', padding: 24 }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: '#4ecdc4', marginBottom: 24, letterSpacing: 2 }}>⚙ ARENA ADMIN</h1>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, maxWidth: 900 }}>

        {/* Status */}
        <div style={{ background: '#111128', border: '1px solid #2a2a4e', borderRadius: 8, padding: 20 }}>
          <div style={{ fontSize: 11, color: '#555', letterSpacing: 2, marginBottom: 12, textTransform: 'uppercase' }}>Game Status</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: gameState?.status === 'running' ? '#a8e6cf' : '#ffe66d' }}>
            {gameState?.status?.toUpperCase() ?? '—'}
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: '#555' }}>
            Tanks: {Object.keys(gameState?.tanks ?? {}).length}
          </div>
        </div>

        {/* Controls */}
        <div style={{ background: '#111128', border: '1px solid #2a2a4e', borderRadius: 8, padding: 20 }}>
          <div style={{ fontSize: 11, color: '#555', letterSpacing: 2, marginBottom: 12, textTransform: 'uppercase' }}>Game Controls</div>

          {/* Mode toggle (lobby only) */}
          {gameState?.status === 'lobby' && (
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, color: '#666', marginBottom: 6 }}>Mode</div>
              <div style={{ display: 'flex', gap: 6 }}>
                {[
                  { label: 'Free-for-all', value: false },
                  { label: 'Team Battle', value: true },
                ].map(({ label, value }) => (
                  <button key={label} onClick={() => setTeamMode(value)}
                    style={{
                      background: teamMode === value ? '#1a2a3a' : '#0d0d1a',
                      border: `1px solid ${teamMode === value ? '#4ecdc4' : '#2a2a4e'}`,
                      color: teamMode === value ? '#4ecdc4' : '#666',
                      borderRadius: 4, padding: '6px 12px', cursor: 'pointer', fontSize: 12, fontFamily: 'monospace', fontWeight: 700,
                    }}>
                    {label}
                  </button>
                ))}
              </div>
              {teamMode && (
                <div style={{ marginTop: 10, display: 'flex', gap: 12, alignItems: 'center' }}>
                  <label style={{ fontSize: 11, color: TEAM_COLOR.rules }}>
                    RULES team size:{' '}
                    <input type="number" min={1} max={15} value={rulesSize}
                      onChange={(e) => setRulesSize(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                      style={{ width: 48, background: '#0d0d1a', border: `1px solid ${TEAM_COLOR.rules}`, color: '#e2e8f0', borderRadius: 4, padding: '4px 6px', fontFamily: 'monospace', fontSize: 12 }} />
                  </label>
                  <label style={{ fontSize: 11, color: TEAM_COLOR.llm }}>
                    LLM team size:{' '}
                    <input type="number" min={1} max={15} value={llmSize}
                      onChange={(e) => setLlmSize(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                      style={{ width: 48, background: '#0d0d1a', border: `1px solid ${TEAM_COLOR.llm}`, color: '#e2e8f0', borderRadius: 4, padding: '4px 6px', fontFamily: 'monospace', fontSize: 12 }} />
                  </label>
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[
              { label: '▶ Start', action: startGame, color: '#a8e6cf' },
              { label: '■ End', action: endGame, color: '#ff6b6b' },
              { label: '♻ Reset', action: resetArena, color: '#ffe66d' },
            ].map(({ label, action, color }) => (
              <button key={label} onClick={action}
                style={{ background: '#0d0d1a', border: `1px solid ${color}`, color, borderRadius: 4, padding: '8px 16px', cursor: 'pointer', fontSize: 13, fontFamily: 'monospace', fontWeight: 700 }}>
                {label}
              </button>
            ))}
          </div>
          {gameState?.winner && (
            <div style={{ marginTop: 10, color: '#ffe66d', fontSize: 13 }}>
              🏆 Winner: {gameState.winner}
              {gameState.winnerTeam && (
                <span style={{ marginLeft: 8, color: TEAM_COLOR[gameState.winnerTeam], fontSize: 11 }}>
                  ({TEAM_LABEL[gameState.winnerTeam]} TEAM)
                </span>
              )}
            </div>
          )}
        </div>

        {/* Registered tanks */}
        <div style={{ background: '#111128', border: '1px solid #2a2a4e', borderRadius: 8, padding: 20 }}>
          <div style={{ fontSize: 11, color: '#555', letterSpacing: 2, marginBottom: 12, textTransform: 'uppercase' }}>
            Registered Tanks ({tanks.length})
            {teamMode && gameState?.status === 'lobby' && (
              <span style={{ marginLeft: 10, textTransform: 'none', letterSpacing: 0 }}>
                <span style={{ color: TEAM_COLOR.rules }}>RULES {tanks.filter((t) => t.team === 'rules').length}/{rulesSize}</span>
                {' · '}
                <span style={{ color: TEAM_COLOR.llm }}>LLM {tanks.filter((t) => t.team === 'llm').length}/{llmSize}</span>
              </span>
            )}
          </div>
          {tanks.length === 0 && <div style={{ color: '#333', fontSize: 12 }}>No tanks yet</div>}
          {tanks.map((t) => (
            <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, opacity: t.inactive ? 0.5 : 1 }}>
              <div style={{ width: 12, height: 12, borderRadius: 2, background: t.inactive ? '#555' : t.color }} />
              <span style={{ flex: 1, fontSize: 12 }}>{t.name}{t.inactive ? ' (inactive)' : ''}</span>
              {t.team && (
                <span style={{ color: TEAM_COLOR[t.team], fontSize: 10, fontWeight: 700, border: `1px solid ${TEAM_COLOR[t.team]}50`, borderRadius: 3, padding: '1px 5px' }}>
                  {TEAM_LABEL[t.team]}
                </span>
              )}
              <span style={{ color: '#555', fontSize: 11 }}>{t.x >= 0 ? `(${t.x},${t.y})` : 'lobby'}</span>
              <span style={{ color: '#ffe66d', fontWeight: 700, fontSize: 13 }}>{t.score}pt</span>
              {gameState?.currentTurnId === t.id && (
                <span style={{ color: '#4ecdc4', fontSize: 10, fontWeight: 700 }}>← TURN</span>
              )}
              {teamMode && gameState?.status === 'lobby' && (
                <select
                  value={t.team ?? ''}
                  onChange={(e) => assignTeam(t.id, (e.target.value || null) as 'rules' | 'llm' | null)}
                  style={{ background: '#0d0d1a', border: '1px solid #2a2a4e', color: '#e2e8f0', borderRadius: 3, padding: '2px 4px', fontSize: 10, fontFamily: 'monospace' }}>
                  <option value="">— team —</option>
                  <option value="rules">RULES</option>
                  <option value="llm">LLM</option>
                </select>
              )}
              <button onClick={() => kickTank(t.id, t.name)}
                style={{ background: 'transparent', border: '1px solid #ff6b6b', color: '#ff6b6b', borderRadius: 3, padding: '2px 6px', cursor: 'pointer', fontSize: 10, fontFamily: 'monospace', fontWeight: 700 }}>
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Log */}
      <div style={{ marginTop: 20, maxWidth: 900, background: '#111128', border: '1px solid #2a2a4e', borderRadius: 8, padding: 16 }}>
        <div style={{ fontSize: 11, color: '#555', letterSpacing: 2, marginBottom: 8, textTransform: 'uppercase' }}>Admin Log</div>
        <div style={{ height: 180, overflowY: 'auto', fontSize: 11, lineHeight: 1.8 }}>
          {log.map((line, i) => <div key={i} style={{ color: '#888', borderBottom: '1px solid #1a1a2e', padding: '1px 0' }}>{line}</div>)}
          {log.length === 0 && <div style={{ color: '#333' }}>Actions will appear here…</div>}
        </div>
      </div>

      <div style={{ marginTop: 16, fontSize: 11, color: '#333', maxWidth: 900 }}>
        Dashboard: <a href="/" style={{ color: '#4ecdc4' }}>Open spectator view →</a>
      </div>
    </div>
  );
}
