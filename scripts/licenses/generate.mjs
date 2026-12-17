#!/usr/bin/env node
// Avisos de licencia de lo que se distribuye con la aplicación (LIC-001).
//
//   node scripts/licenses/generate.mjs           escribe THIRD_PARTY_NOTICES.md
//   node scripts/licenses/generate.mjs --check   falla si no está al día
//
// Recorre las dependencias de producción instaladas y añade lo que no viene de
// npm: tipografía, código copiado y el codificador de audio. Falla ante una
// licencia que nadie ha revisado (LIC-003). No escribe versiones, para que una
// actualización solo lo cambie si cambian los componentes o sus licencias.

import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TEXTS = join(ROOT, 'scripts', 'licenses', 'texts')

const ALLOWED = new Set(['MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'CC-BY-4.0', 'OFL-1.1'])
/** Copyleft débil, revisado: se usan sin modificar y se acompañan sus condiciones. */
const REVIEWED = {
  '@img/sharp-libvips': 'LGPL-3.0-or-later',
  'web-push': 'MPL-2.0',
}

/** Distribuido y que no es una dependencia de producción de npm. */
const EXTRA = [
  {
    name: 'Inter (tipografía)',
    license: 'OFL-1.1',
    source: 'https://github.com/rsms/inter',
    file: 'scripts/licenses/texts/Inter-OFL-1.1.txt',
  },
  {
    name: 'opus-recorder y Opus: codificador en public/opus',
    license: 'MIT AND BSD-3-Clause',
    source: 'https://github.com/chris-rudmin/opus-recorder',
    file: 'public/opus/LICENSE.md',
  },
  {
    name: 'Tremor: src/components/tremor, modificado',
    license: 'Apache-2.0',
    source: 'https://github.com/tremorlabs/tremor',
    file: 'scripts/licenses/texts/Apache-2.0.txt',
  },
  {
    name: 'shadcn/ui: src/components/ui, modificado',
    license: 'MIT',
    source: 'https://github.com/shadcn-ui/ui',
    file: 'node_modules/shadcn/LICENSE.md',
  },
  {
    name: 'Tailwind CSS: estilos base en la hoja generada',
    license: 'MIT',
    source: 'https://github.com/tailwindlabs/tailwindcss',
    file: 'node_modules/tailwindcss/LICENSE',
  },
]

const text = (path) => readFileSync(path, 'utf8').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()

function findPackage(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const path = join(dir, 'node_modules', name)
    if (existsSync(join(path, 'package.json'))) return realpathSync(path)
    if (dir === dirname(dir)) return null
  }
}

function productionPackages() {
  const found = new Map()
  const visit = (dir) => {
    if (found.has(dir)) return
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (dir !== ROOT) found.set(dir, manifest)
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
      const path = findPackage(name, dir)
      if (path) visit(path)
      else if (!manifest.optionalDependencies?.[name]) throw new Error(`Falta instalar ${name}, que pide ${manifest.name}`)
    }
  }
  visit(ROOT)
  return found
}

/** Los binarios tienen un paquete por sistema y cada máquina instala el suyo. */
const familyName = ({ name, os, cpu }) =>
  os || cpu ? name.replace(/-(darwin|linux|linuxmusl|win32|android|freebsd|openharmony|wasm32)(-.*)?$/, '') : name

function checkLicense(name, license) {
  if (REVIEWED[name] === license) return
  const parts = typeof license === 'string' ? license.replace(/[()]/g, '').split(/\s+(?:AND|OR)\s+/) : []
  if (parts.length > 0 && parts.every((part) => ALLOWED.has(part))) return
  throw new Error(
    `${name} declara «${license ?? 'ninguna licencia'}», que no está revisada. ` +
      'Si es compatible, añádela en scripts/licenses/generate.mjs.',
  )
}

function licenseText(dir, name, { license, author, contributors }) {
  if (name === '@img/sharp-libvips') {
    const readme = text(join(dir, 'README.md'))
    const libraries = readme.slice(readme.indexOf('## Licensing')).replace('## Licensing', '').trim()
    return [libraries, text(join(TEXTS, 'LGPL-3.0.txt')), text(join(TEXTS, 'GPL-3.0.txt'))].join('\n\n')
  }
  const files = readdirSync(dir).filter((file) => /^(licen[cs]e|copying|copyrightnotice|notice)/i.test(file)).sort()
  if (files.length > 0) return files.map((file) => text(join(dir, file))).join('\n\n')

  const person = author ?? contributors?.[0]
  const holder = (typeof person === 'string' ? person : person?.name) ?? `los autores de ${name}`
  const texts = license.split(' AND ').map((id) => {
    const path = join(TEXTS, `${id}.txt`)
    if (!existsSync(path)) throw new Error(`${name} no trae su licencia: añade ${id}.txt en scripts/licenses/texts`)
    return text(path)
  })
  return [`Copyright (c) ${holder.replace(/\s*<[^>]*>/, '')}`, ...texts].join('\n\n')
}

function repositoryOf({ repository, homepage }) {
  const url = (typeof repository === 'string' ? repository : repository?.url) ?? homepage ?? ''
  const clean = url.replace(/^git\+/, '').replace(/^(git|ssh):\/\/(git@)?/, 'https://').replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '')
  if (/^https?:/.test(clean)) return clean
  return /^(github:)?[\w.-]+\/[\w.-]+$/.test(clean) ? `https://github.com/${clean.replace('github:', '')}` : ''
}

export function buildNotices() {
  const components = new Map()
  for (const [dir, manifest] of productionPackages()) {
    const name = familyName(manifest)
    checkLicense(name, manifest.license)
    const body = licenseText(dir, name, manifest)
    components.set(`${name}\n${body}`, { name, license: manifest.license, source: repositoryOf(manifest), body })
  }
  for (const { file, ...extra } of EXTRA) {
    checkLicense(extra.name, extra.license)
    components.set(extra.name, { ...extra, body: text(join(ROOT, file)) })
  }

  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.body < b.body ? -1 : 1)
  const groups = new Map()
  for (const component of [...components.values()].sort(byName)) {
    const group = groups.get(component.body) ?? []
    group.push(component)
    groups.set(component.body, group)
  }

  const sections = [...groups].map(([body, members]) => {
    const list = members.map(({ name, license, source }) => `- ${name} (${license})${source ? `: ${source}` : ''}`)
    // El texto va sangrado: en Markdown se muestra tal cual.
    return `${list.join('\n')}\n\n${body.replace(/^(?=.)/gm, '    ')}`
  })
  return `# Avisos de terceros

Esta aplicación incluye los componentes siguientes. Cada grupo lleva el texto de su licencia.
La licencia de la propia aplicación está en el archivo LICENSE.

Generado con \`node scripts/licenses/generate.mjs\`. No se edita a mano.

${sections.join('\n\n---\n\n')}
`
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = join(ROOT, 'THIRD_PARTY_NOTICES.md')
  const notices = buildNotices()
  if (!process.argv.includes('--check')) {
    writeFileSync(target, notices)
  } else if (!existsSync(target) || readFileSync(target, 'utf8') !== notices) {
    console.error('THIRD_PARTY_NOTICES.md no está al día: ejecuta node scripts/licenses/generate.mjs')
    process.exit(1)
  }
}
