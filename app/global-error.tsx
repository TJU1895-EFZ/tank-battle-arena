'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html>
      <body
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
          margin: 0,
        }}
      >
        <h2 style={{ fontSize: 20, color: '#ef4444' }}>Critical error</h2>
        <p style={{ fontSize: 14, opacity: 0.7 }}>
          The arena encountered a fatal error.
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
          Reload
        </button>
      </body>
    </html>
  );
}
