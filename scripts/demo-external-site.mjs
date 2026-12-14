/**
 * Separate-origin fictional business site for DaniConnect widget demos.
 * Serves on http://127.0.0.1:4173 — must be listed in widget allowed_origins.
 *
 * Usage:
 *   node scripts/demo-external-site.mjs
 * Open:
 *   http://127.0.0.1:4173/?w=YOUR_PUBLIC_ID&base=http://localhost:3000&utm_source=google&utm_campaign=demo_spring
 */
import http from 'node:http'
import { URL } from 'node:url'

const PORT = Number(process.env.DEMO_PORT || 4173)

const html = (qs) => {
  const w = qs.get('w') || 'wg_REPLACE_ME'
  const base = (qs.get('base') || 'http://localhost:3000').replace(/\/$/, '')
  const utm = new URLSearchParams({
    utm_source: qs.get('utm_source') || 'google',
    utm_medium: qs.get('utm_medium') || 'cpc',
    utm_campaign: qs.get('utm_campaign') || 'demo_spring',
    gclid: qs.get('gclid') || 'gclid_demo_001',
  })
  const embedSrc = `${base}/widget/${encodeURIComponent(w)}/embed?${utm}`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Harbor Homes — Demo Property Site</title>
  <style>
    :root { color-scheme: light; --ink:#1c1917; --sand:#f5f0e8; --teal:#0f766e; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: Georgia, 'Times New Roman', serif; background:var(--sand); color:var(--ink); }
    header { padding: 2.5rem 1.25rem 1.5rem; max-width: 920px; margin: 0 auto; }
    h1 { font-size: clamp(2rem, 5vw, 3.2rem); margin: 0 0 .5rem; letter-spacing: -0.02em; }
    p.lead { font-size: 1.1rem; line-height: 1.5; max-width: 36rem; opacity: .85; }
    main { max-width: 920px; margin: 0 auto; padding: 0 1.25rem 4rem; display:grid; gap:1.5rem; }
    .hero { height: 280px; border-radius: 4px; background:
      linear-gradient(120deg, rgba(15,118,110,.55), rgba(28,25,23,.35)),
      url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect fill="%23d6d3d1" width="80" height="80"/><path d="M0 40h80M40 0v80" stroke="%23a8a29e" stroke-width="1"/></svg>');
      background-size: cover, 40px 40px; }
    .note { font-family: ui-sans-serif, system-ui, sans-serif; font-size: .8rem; opacity: .7; }
    #chat { position: fixed; right: 16px; bottom: 16px; width: min(380px, calc(100vw - 24px)); height: min(560px, calc(100vh - 32px));
      border: 0; border-radius: 16px; box-shadow: 0 18px 50px rgba(0,0,0,.28); background: #0b0b0f; }
    @media (max-width: 640px) {
      #chat { right: 0; bottom: 0; width: 100vw; height: 70vh; border-radius: 16px 16px 0 0; }
    }
  </style>
</head>
<body>
  <header>
    <p class="note">Fictional business site · origin http://127.0.0.1:${PORT} · not WACRM same-origin</p>
    <h1>Harbor Homes</h1>
    <p class="lead">Waterfront apartments in Kochi. Ask our assistant about floor plans, pricing, and site visits.</p>
  </header>
  <main>
    <div class="hero" role="img" aria-label="Property atmosphere placeholder"></div>
    <p>Campaign attribution on this page: <code>${utm.toString()}</code></p>
    <p class="note">Widget public id: <code>${w}</code> · API base: <code>${base}</code></p>
  </main>
  <iframe id="chat" title="Harbor Homes chat" src="${embedSrc}" allow="clipboard-write"></iframe>
</body>
</html>`
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  if (u.pathname !== '/' && u.pathname !== '/index.html') {
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('Not found')
    return
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(html(u.searchParams))
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Demo external site: http://127.0.0.1:${PORT}/?w=YOUR_WIDGET_PUBLIC_ID&base=http://localhost:3000`)
})
