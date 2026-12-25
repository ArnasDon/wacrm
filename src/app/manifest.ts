import type { MetadataRoute } from 'next'
export default function manifest(): MetadataRoute.Manifest {
  return { name: 'WACRM', short_name: 'WACRM', start_url: '/inbox', scope: '/',
    display: 'standalone', background_color: '#020617', theme_color: '#020617',
    icons: [{ src: '/handoff-icon.png', sizes: '192x192', type: 'image/png' },
      { src: '/handoff-icon-512.png', sizes: '512x512', type: 'image/png' }] }
}

