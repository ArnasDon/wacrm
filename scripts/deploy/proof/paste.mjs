// Ejecuta un archivo igual que el editor SQL de Supabase: node-pg, una
// sola consulta simple, o sea una sola transaccion implicita.
import { readFileSync } from 'node:fs'
import pg from 'pg'
const client = new pg.Client({ connectionString: process.argv[2] })
await client.connect()
try {
  await client.query(readFileSync(process.argv[3], 'utf8'))
  console.log('OK')
} catch (error) {
  console.log(`ERROR ${error.code}: ${error.message}`)
  process.exitCode = 1
}
await client.end()
