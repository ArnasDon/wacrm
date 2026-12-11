const META_MEDIA_ID = /^\d{1,32}$/

const META_MEDIA_HOST_SUFFIXES = ['.fbsbx.com', '.fbcdn.net', '.whatsapp.net']

export function isMetaMediaId(value: string): boolean {
  return META_MEDIA_ID.test(value)
}

export function isMetaMediaHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return META_MEDIA_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

export function parseMetaMediaUrl(raw: string, base?: string): URL {
  let url: URL
  try {
    url = new URL(raw, base)
  } catch {
    throw new Error('Media URL is not a valid URL')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Media URL must be plain https')
  }
  if (!isMetaMediaHost(url.hostname)) {
    throw new Error(`Media URL host is not a Meta media host: ${url.hostname}`)
  }
  return url
}
