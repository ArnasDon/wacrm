import type { HandlerOptions, JobHandler } from './types'

export interface RegisteredHandler extends Required<HandlerOptions> {
  run: JobHandler<unknown>
}

const handlers = new Map<string, RegisteredHandler>()

/**
 * Declares who runs the jobs of `kind`. Call it at module level and import
 * that module from `./handlers`, so whoever drains the queue knows it.
 */
export function registerHandler<T>(kind: string, fn: JobHandler<T>, options: HandlerOptions = {}): void {
  handlers.set(kind, {
    maxAttempts: options.maxAttempts ?? 5,
    backoffMs: options.backoffMs ?? [5_000, 30_000, 120_000, 600_000],
    concurrency: options.concurrency ?? 4,
    perAccount: options.perAccount ?? 2,
    timeoutMs: options.timeoutMs ?? 5 * 60_000,
    run: fn as JobHandler<unknown>,
  })
}

export const registeredHandlers = (): ReadonlyMap<string, RegisteredHandler> => handlers
