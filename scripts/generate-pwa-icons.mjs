import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ICONS_DIR = path.resolve('public/icons');
if (!fs.existsSync(ICONS_DIR)) {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
}

function createSvg({ size, padding, rx }) {
  const iconSize = size - padding * 2;
  const strokeWidth = (iconSize / 24) * 2;
  const offset = padding;

  return `
<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${size}" height="${size}" rx="${rx}" fill="#7c3aed" />
  <g transform="translate(${offset}, ${offset}) scale(${iconSize / 24})">
    <path
      d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
      fill="none"
      stroke="#ffffff"
      stroke-width="${strokeWidth / (iconSize / 24)}"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </g>
</svg>
`.trim();
}

async function generate() {
  const targets = [
    { file: 'icon-192.png', size: 192, padding: 36, rx: 36 },
    { file: 'icon-512.png', size: 512, padding: 96, rx: 96 },
    { file: 'icon-maskable-192.png', size: 192, padding: 48, rx: 0 },
    { file: 'icon-maskable-512.png', size: 512, padding: 128, rx: 0 },
    { file: 'apple-touch-icon.png', size: 180, padding: 32, rx: 0 },
  ];

  for (const { file, size, padding, rx } of targets) {
    const svg = createSvg({ size, padding, rx });
    const buffer = Buffer.from(svg);
    const dest = path.join(ICONS_DIR, file);
    await sharp(buffer).png().toFile(dest);
    console.log(`Generated ${dest} (${size}x${size})`);
  }
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
