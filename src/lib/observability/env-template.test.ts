import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Set by Node, Next or the test bench, not by who installs the app.
const NOT_CONFIGURED = new Set(['NODE_ENV', 'NEXT_RUNTIME', 'NEXT_PHASE', 'TEST_DB_URL', 'PORT'])

const root = process.cwd()
const sources = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith('test/') && !file.includes('/acceptance/'))
  .map((file) => join('src', file))

it('the template documents every variable the code reads, and no other (OPS-010)', () => {
  const read = new Set<string>()
  for (const file of [...sources, 'next.config.ts']) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const [, name] of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) read.add(name)
    // env.ts looks them up by name.
    if (file.endsWith('observability/env.ts')) {
      for (const [, name] of text.matchAll(/'([A-Z][A-Z0-9]*_[A-Z0-9_]+)'/g)) read.add(name)
    }
  }
  const template = readFileSync(join(root, '.env.local.example'), 'utf8')
  const documented = new Set([...template.matchAll(/^(?:# +)?([A-Z][A-Z0-9_]+)=/gm)].map(([, name]) => name))

  expect([...read].filter((name) => !documented.has(name) && !NOT_CONFIGURED.has(name)).sort()).toEqual([])
  expect([...documented].filter((name) => !read.has(name)).sort()).toEqual([])
})

it('the template points only to documents that exist', () => {
  const template = readFileSync(join(root, '.env.local.example'), 'utf8')
  for (const [path] of template.matchAll(/\b(?:docs|src)\/[\w/.-]+\.(?:md|sql|ts)\b/g)) {
    expect(() => readFileSync(join(root, path)), path).not.toThrow()
  }
})
