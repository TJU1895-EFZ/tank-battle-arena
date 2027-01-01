'use client';

import { useEffect } from 'react';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Dashboard error:', error);
  }, [error]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        background: '#08080f',
        color: '#c8d0de',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", Roboto, sans-serif',
        gap: 16,
      }}
    >
      <h2 style={{ fontSize: 20, color: '#ef4444' }}>Something went wrong</h2>
      <p style={{ fontSize: 14, opacity: 0.7 }}>
        The arena hit an unexpected error. Try refreshing.
      </p>
      <button
        onClick={reset}
        style={{
          padding: '8px 20px',
          background: '#1a1d2e',
          color: '#c8d0de',
          border: '1px solid #2a2d3a',
          borderRadius: 6,
          cursor: 'pointer',
          fontSize: 14,
        }}
      >
        Try again
      </button>
    </div>
  );
}
