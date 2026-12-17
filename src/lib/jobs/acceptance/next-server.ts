// What the webhook route uses of `next/server`, outside of Next.
const pending: Array<() => Promise<void>> = []

export const NextResponse = Response
export const after = (run: () => Promise<void>) => void pending.push(run)
/** To be called once the response is on its way. */
export const runPending = () => {
  for (const run of pending.splice(0)) void run()
}
