import { checkEnv } from './env'
import { log } from './log'
import { startWatcher } from './watcher'

/** Called once by instrumentation.ts, before the server takes requests. */
export function startUp() {
  const { fatal, warnings } = checkEnv()
  const production = process.env.NODE_ENV === 'production'
  for (const detail of warnings) log.warn('startup.env', { detail })
  for (const detail of fatal) log.error('startup.env', { detail })
  // Better no server than one that looks fine and rejects every message.
  if (fatal.length > 0 && production) process.exit(1)
  if (production) startWatcher()
  log.event('startup.ready', { node: process.version })
}
