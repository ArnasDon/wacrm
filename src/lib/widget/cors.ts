import { NextResponse } from 'next/server'
import { isOriginAllowed, requestOrigin } from './origin'

export function widgetCorsHeaders(
  request: Request,
  allowedOrigins: string[],
  opts?: { allowLocalhost?: boolean },
): HeadersInit {
  const origin = requestOrigin(request)
  const headers: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Widget-Session',
    'Access-Control-Max-Age': '86400',
  }
  if (
    origin &&
    isOriginAllowed(origin, allowedOrigins, opts)
  ) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

export function widgetOptionsResponse(
  request: Request,
  allowedOrigins: string[],
  opts?: { allowLocalhost?: boolean },
): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: widgetCorsHeaders(request, allowedOrigins, opts),
  })
}

/** Preflight before widget lookup — echo Origin so browsers proceed;
 *  the real handler still enforces the allow-list. */
export function openPreflightResponse(request: Request): NextResponse {
  const origin = requestOrigin(request)
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Widget-Session',
    'Access-Control-Max-Age': '86400',
  }
  if (origin) headers['Access-Control-Allow-Origin'] = origin
  return new NextResponse(null, { status: 204, headers })
}

export function jsonWithCors(
  request: Request,
  allowedOrigins: string[],
  body: unknown,
  init?: { status?: number },
  opts?: { allowLocalhost?: boolean },
): NextResponse {
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: widgetCorsHeaders(request, allowedOrigins, opts),
  })
}
