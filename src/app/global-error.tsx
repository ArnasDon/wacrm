'use client';

// Last-resort error page, shown only when the root layout itself fails
// (so no translations, theme or global CSS are available). Kept plain
// and self-contained on purpose.

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          fontFamily: 'system-ui, sans-serif',
          textAlign: 'center',
          padding: 24,
        }}
      >
        <title>Something went wrong</title>
        <h1 style={{ fontSize: 20, margin: 0 }}>Something went wrong</h1>
        <p style={{ margin: 0, opacity: 0.7 }}>Please try again in a moment.</p>
        {error.digest ? <p style={{ margin: 0, fontSize: 12, opacity: 0.6 }}>Reference: {error.digest}</p> : null}
        <button
          onClick={() => retry()}
          style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid currentColor', background: 'none', cursor: 'pointer' }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
