import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const archive = path.resolve('tmp/meta-guide-originals')
const source = archive
const outputDir = path.resolve('public/meta guide')
await fs.mkdir(archive, { recursive: true })
await fs.mkdir(outputDir, { recursive: true })
const files = (await fs.readdir(source)).filter((f) => f.toLowerCase().endsWith('.png'))
for (const file of files) {
  const input = path.join(source, file)
  const output = path.join(outputDir, file.replace(/\.png$/i, '.webp'))
  const sourceImage = sharp(input)
  const meta = await sourceImage.metadata()
  const bannerHeight = Math.min(100, Math.max(1, (meta.height ?? 880) - 1))
  const width = meta.width ?? 1929
  const height = (meta.height ?? 880) - bannerHeight
  const cropped = await sourceImage.extract({ left: 0, top: bannerHeight, width, height }).toBuffer()
  // Blur the full-width header strip where Meta commonly displays the portfolio,
  // account, app name or contact identity. Existing black redactions remain intact.
  await sharp(cropped)
    .blur(0.5)
    .resize({ width: 1400, withoutEnlargement: true })
    .webp({ quality: 88 })
    .toFile(output)
}
console.log(`Converted and archived ${files.length} screenshots`)
