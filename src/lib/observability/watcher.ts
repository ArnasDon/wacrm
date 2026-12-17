import { getHealth, type Alert } from './health'
import { log } from './log'

// ============================================================
// Looks at the installation once a minute from the server itself, so a
// stopped scheduler is noticed without depending on it. If the server is the
// one that stops, only an outside check of /api/health can tell.
//
// Every alert is a log line. With OPS_ALERT_WEBHOOK_URL it is also posted
// there (Slack, Discord, n8n and similar accept the body as is).
// ============================================================

const EVERY_MS = 60_000
const REPEAT_MS = 60 * 60_000
const NOTICE_REPEAT_MS = 24 * REPEAT_MS

export function createWatcher(read = getHealth, post = postAlerts) {
  const reported = new Map<string, number>()

  return async function look(now = Date.now()): Promise<void> {
    const { alerts, notices } = await read()
    const due = (list: Alert[], repeat: number) =>
      list.filter(({ code }) => now - (reported.get(code) ?? -Infinity) >= repeat)

    const fresh = due(alerts, REPEAT_MS)
    for (const { code, detail } of fresh) {
      reported.set(code, now)
      log.error('operations.alert', { code, detail })
    }
    for (const { code, detail } of due(notices, NOTICE_REPEAT_MS)) {
      reported.set(code, now)
      log.warn('operations.notice', { code, detail })
    }

    const current = new Set([...alerts, ...notices].map(({ code }) => code))
    const recovered = [...reported.keys()].filter((code) => !current.has(code))
    for (const code of recovered) {
      reported.delete(code)
      log.event('operations.recovered', { code })
    }

    const lines = [
      ...fresh.map(({ code, detail }) => `ALERTA ${code}: ${detail}`),
      ...recovered.filter((code) => !code.startsWith('env:')).map((code) => `Resuelto ${code}`),
    ]
    if (lines.length > 0) await post(lines)
  }
}

async function postAlerts(lines: string[]): Promise<void> {
  const url = process.env.OPS_ALERT_WEBHOOK_URL
  if (!url) return
  const text = [process.env.NEXT_PUBLIC_SITE_URL ?? 'CRM', ...lines].join('\n')
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `text` for Slack and most receivers, `content` for Discord.
      body: JSON.stringify({ text, content: text }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) log.warn('operations.alert_not_sent', { code: response.status })
  } catch (error) {
    log.warn('operations.alert_not_sent', { error })
  }
}

const started = globalThis as typeof globalThis & { __operationsWatcher?: NodeJS.Timeout }

export function startWatcher() {
  if (started.__operationsWatcher) return
  const look = createWatcher()
  started.__operationsWatcher = setInterval(() => {
    look().catch((error) => log.warn('operations.watch_failed', { error }))
  }, EVERY_MS)
  started.__operationsWatcher.unref()
}
