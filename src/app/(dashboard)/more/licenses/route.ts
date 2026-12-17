import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Se lee al compilar: el archivo no hace falta en el servidor. */
export const dynamic = 'force-static'

export async function GET() {
  const notices = await readFile(join(process.cwd(), 'THIRD_PARTY_NOTICES.md'), 'utf8')
  return new Response(notices, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
  })
}
