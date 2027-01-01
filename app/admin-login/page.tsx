'use client';

import { useState } from 'react';

export default function AdminLogin() {
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!secret.trim()) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/admin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret }),
      });
      const data = await res.json();

      if (data.success) {
        window.location.href = '/admin';
      } else {
        setError('Invalid admin secret');
      }
    } catch {
      setError('Connection error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh', background: '#08080f', color: '#c8d0de',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
    }}>
      <div style={{
        width: 360, padding: 32, borderRadius: 12,
        background: 'linear-gradient(180deg, #10101c 0%, #0c0c16 100%)',
        border: '1px solid #1a1a2a',
      }}>
        <div style={{
          fontSize: 10, fontWeight: 600, color: '#4b5563', letterSpacing: 3,
          textTransform: 'uppercase', marginBottom: 20,
        }}>Arena Admin</div>

        <input
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
          placeholder="Enter admin secret"
          autoFocus
          style={{
            width: '100%', background: '#0a0a14', border: '1px solid #1f2937',
            borderRadius: 6, padding: '10px 14px', color: '#e2e8f0',
            fontSize: 14, fontFamily: 'monospace', marginBottom: 12,
            outline: 'none',
          }}
        />

        {error && (
          <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>{error}</div>
        )}

        <button
          onClick={handleLogin}
          disabled={loading}
          style={{
            width: '100%', padding: '10px 0', borderRadius: 6,
            background: '#1a1a2a', border: '1px solid #2a2a4a',
            color: '#e2e8f0', fontSize: 13, fontWeight: 600,
            cursor: loading ? 'wait' : 'pointer',
          }}
        >
          {loading ? 'Verifying...' : 'Authenticate'}
        </button>
      </div>
    </div>
  );
}
