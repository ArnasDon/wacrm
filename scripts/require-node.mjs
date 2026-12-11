const MINIMUM = [22, 12]

const [major, minor] = process.versions.node.split('.').map(Number)
const isSupported = major > MINIMUM[0] || (major === MINIMUM[0] && minor >= MINIMUM[1])

if (!isSupported) {
  console.error(
    `This script needs Node ${MINIMUM.join('.')} or newer (it runs TypeScript with Node's type stripping); found ${process.versions.node}.`,
  )
  process.exit(1)
}
