/**
 * Cross-origin Danitha Digital chatbot demo (local only).
 * Does not touch the live danithadigital.com site.
 *
 *   node scripts/demo-danitha-digital.mjs
 */
import http from 'node:http'
import { URL } from 'node:url'

const PORT = Number(process.env.DANITHA_DEMO_PORT || 4174)

const html = (qs) => {
  const w = qs.get('w') || 'wg_REPLACE'
  const base = (qs.get('base') || 'http://localhost:3000').replace(/\/$/, '')
  const utm = new URLSearchParams({
    utm_source: qs.get('utm_source') || 'demo',
    utm_medium: qs.get('utm_medium') || 'local_site',
    utm_campaign: qs.get('utm_campaign') || 'danitha_ai_validation',
    gclid: qs.get('gclid') || 'gclid_danitha_demo_001',
  })
  const embedSrc = `${base}/widget/${encodeURIComponent(w)}/embed?${utm}`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Danitha Digital — Local Chatbot Demo</title>
  <link rel="preconnect" href="https://danithadigital.com" />
  <style>
    :root {
      --ink: #0f172a;
      --muted: #475569;
      --bg: #f8fafc;
      --panel: #ffffff;
      --blue: #1d4ed8;
      --blue-dark: #1e3a8a;
      --line: #e2e8f0;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", ui-sans-serif, system-ui, sans-serif;
      color: var(--ink);
      background:
        radial-gradient(1200px 600px at 10% -10%, #dbeafe 0%, transparent 55%),
        radial-gradient(900px 500px at 100% 0%, #e0e7ff 0%, transparent 50%),
        var(--bg);
      min-height: 100vh;
    }
    header {
      max-width: 980px;
      margin: 0 auto;
      padding: 2rem 1.25rem 1rem;
      display: flex;
      gap: 1rem;
      align-items: center;
    }
    header img { height: 42px; width: auto; }
    .badge {
      font-size: .75rem;
      color: var(--muted);
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 999px;
      padding: .35rem .7rem;
    }
    main { max-width: 980px; margin: 0 auto; padding: 0 1.25rem 6rem; }
    h1 {
      font-size: clamp(1.8rem, 4vw, 2.6rem);
      line-height: 1.15;
      margin: 0 0 .75rem;
      letter-spacing: -0.02em;
    }
    .lead { color: var(--muted); max-width: 40rem; line-height: 1.55; font-size: 1.05rem; }
    .grid {
      margin-top: 1.75rem;
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 1rem 1.1rem;
    }
    .card h2 { font-size: .95rem; margin: 0 0 .35rem; }
    .card p { margin: 0; color: var(--muted); font-size: .88rem; line-height: 1.45; }
    .note {
      margin-top: 1.25rem;
      font-size: .8rem;
      color: var(--muted);
      word-break: break-all;
    }
    a { color: var(--blue); }
    #chat-panel {
      position: fixed;
      top: 0; right: 0; bottom: 0;
      width: min(420px, 100vw);
      height: 100vh;
      z-index: 40;
      display: flex;
      flex-direction: column;
      background: #0b0b0f;
      box-shadow: -12px 0 40px rgba(15, 23, 42, .28);
      transform: translateX(105%);
      opacity: 0;
      pointer-events: none;
      transition: transform .28s cubic-bezier(.22,1,.36,1), opacity .2s ease;
    }
    #chat-panel.open {
      transform: translateX(0);
      opacity: 1;
      pointer-events: auto;
    }
    #chat-panel iframe {
      flex: 1;
      width: 100%;
      height: 100%;
      border: 0;
      background: #0b0b0f;
    }
    #chat-close {
      position: absolute;
      top: 10px; right: 10px;
      z-index: 2;
      width: 32px; height: 32px;
      border: 0; border-radius: 8px;
      background: rgba(24,24,27,.85);
      color: #e4e4e7;
      cursor: pointer;
      font-size: 18px;
      line-height: 1;
    }
    #chat-launcher {
      position: fixed;
      right: 20px; bottom: 20px;
      z-index: 41;
      width: 56px; height: 56px;
      border: 0; border-radius: 999px;
      background: var(--blue);
      color: #fff;
      cursor: pointer;
      box-shadow: 0 10px 28px rgba(15, 23, 42, .35);
      display: flex; align-items: center; justify-content: center;
    }
    #chat-launcher.hidden { opacity: 0; pointer-events: none; }
    @media (max-width: 720px) {
      #chat-panel { width: 100vw; }
    }
  </style>
</head>
<body>
  <header>
    <img src="https://danithadigital.com/assets/images/danitha-logo.webp" alt="Danitha Digital" />
    <span class="badge">Local demo only · not live site</span>
  </header>
  <main>
    <h1>Digital Marketing, Websites and AI That Move Your Business Forward</h1>
    <p class="lead">
      This local page embeds the DaniConnect website chatbot for Danitha Digital.
      Ask about services, founder background, WhatsApp automation, CRM integration, or training.
      Nothing here is installed on danithadigital.com yet.
    </p>
    <div class="grid">
      <article class="card"><h2>Digital Marketing</h2><p>SEO, Google Ads, Meta Ads and lead generation.</p></article>
      <article class="card"><h2>Websites & Software</h2><p>Design, development and WordPress security.</p></article>
      <article class="card"><h2>AI Services</h2><p>Chatbots, WhatsApp automation, agents and AI discoverability.</p></article>
    </div>
    <p class="note">
      Widget <code>${w}</code> · API base <code>${base}</code> · Attribution <code>${utm.toString()}</code><br/>
      Official site (reference only): <a href="https://danithadigital.com/" target="_blank" rel="noreferrer">danithadigital.com</a>
    </p>
  </main>
  <div id="chat-panel" aria-hidden="true">
    <button id="chat-close" type="button" aria-label="Close chat">&times;</button>
    <iframe title="Danitha Digital AI Assistant" src="${embedSrc}" allow="clipboard-write"></iframe>
  </div>
  <button id="chat-launcher" type="button" aria-label="Open chat" aria-controls="chat-panel">
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H10l-3.8 2.7c-.7.5-1.7 0-1.7-.8V6.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    </svg>
  </button>
  <script>
    (function () {
      var panel = document.getElementById('chat-panel');
      var launcher = document.getElementById('chat-launcher');
      var closeBtn = document.getElementById('chat-close');
      function setOpen(open) {
        panel.classList.toggle('open', open);
        panel.setAttribute('aria-hidden', open ? 'false' : 'true');
        launcher.classList.toggle('hidden', open);
      }
      launcher.addEventListener('click', function () { setOpen(true); });
      closeBtn.addEventListener('click', function () { setOpen(false); });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') setOpen(false);
      });
      setOpen(true);
    })();
  </script>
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
  console.log(
    `Danitha Digital local demo: http://127.0.0.1:${PORT}/?w=YOUR_PUBLIC_ID&base=http://localhost:3000`,
  )
})
