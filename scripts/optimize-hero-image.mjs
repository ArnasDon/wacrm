import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const input = path.resolve('public/images/relax-everything is sorted.jpg')
const output = path.resolve('public/images/relax-everything-is-sorted.webp')
const archiveDir = path.resolve('tmp/original-public-images')
await fs.mkdir(archiveDir, { recursive: true })
await sharp(input).resize({ width: 1000, withoutEnlargement: true }).webp({ quality: 78, effort: 6 }).toFile(output)
await fs.rename(input, path.join(archiveDir, 'relax-everything is sorted.jpg'))
const stat = await fs.stat(output)
const meta = await sharp(output).metadata()
console.log(JSON.stringify({ bytes: stat.size, width: meta.width, height: meta.height }))
