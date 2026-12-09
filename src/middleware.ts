import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  if (request.nextUrl.pathname === '/api/contacts/import-template') {
    return NextResponse.next({ request })
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
  let configured = Boolean(supabaseUrl && supabaseKey && !['your-anon-key', 'your-public-key'].includes(supabaseKey))
  if (configured) {
    try {
      const url = new URL(supabaseUrl!)
      configured = ['http:', 'https:'].includes(url.protocol) && url.hostname !== 'your-project.supabase.co' && !url.username && !url.password
    } catch {
      configured = false
    }
  }
  if (!configured || !supabaseUrl || !supabaseKey) {
    const message = 'CRM database connection is not configured.'
    if (request.nextUrl.pathname.startsWith('/api/')) {
      return NextResponse.json({ error: message, code: 'server_not_configured' }, {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
    const guidance = process.env.NODE_ENV === 'development'
      ? '<p>Copy <code>.env.local.example</code> to <code>.env.local</code> in the CRM project root, then set your existing Supabase project values:</p><pre>NEXT_PUBLIC_SUPABASE_URL=your-project-url<br>NEXT_PUBLIC_SUPABASE_ANON_KEY=your-public-key</pre><p>Complete the other required settings from the example file and restart the development server. Never use the service-role key as the public key.</p>'
      : '<p>Please ask your administrator to configure the database connection and restart the server.</p>'
    return new NextResponse(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CRM setup required</title><style>body{margin:0;background:#f5f7fb;color:#172033;font:16px/1.6 system-ui,sans-serif;display:grid;min-height:100vh;place-items:center}main{box-sizing:border-box;width:min(640px,calc(100% - 32px));padding:32px;background:white;border-radius:20px;box-shadow:0 12px 40px #17203312}h1{font-size:26px;line-height:1.2}pre{padding:16px;background:#f0f3f9;border-radius:10px;overflow-x:auto;font-size:13px}code{font-size:14px}a{color:#4f46e5}</style></head><body><main><p>BOOKIZAP CRM</p><h1>Database setup required</h1><p>' + message + '</p>' + guidance + '<a href="">Retry connection</a></main></body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    )
  }
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    supabaseUrl,
    supabaseKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  if (user && (
    request.nextUrl.pathname === '/login' ||
    request.nextUrl.pathname === '/signup' ||
    request.nextUrl.pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (request.nextUrl.pathname === '/login' ||
        request.nextUrl.pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      url.pathname = '/dashboard'
      url.search = ''
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  // Every top-level route under src/app/(dashboard)/ belongs here —
  // middleware.test.ts reads that directory and fails on a missing one.
  const protectedPaths = ['/dashboard', '/inbox', '/contacts', '/pipelines', '/broadcasts', '/automations', '/flows', '/agents', '/notifications', '/settings']
  if (!user && protectedPaths.some(path => request.nextUrl.pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // API routes that need auth (not webhooks)
  if (!user && request.nextUrl.pathname.startsWith('/api/whatsapp/') &&
      !request.nextUrl.pathname.includes('/webhook')) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
