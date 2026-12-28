import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const apiKey = process.env.ENGAGE_API_KEY
  if (!apiKey) {
    return NextResponse.json({ ok: false, error: 'ENGAGE_API_KEY_MISSING' }, { status: 503 })
  }

  try {
    const response = await fetch('https://engage.shwastik.com/v1/numbers', {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = payload?.error?.code ?? payload?.error?.message ?? 'ENGAGE_API_ERROR'
      return NextResponse.json({ ok: false, status: response.status, error }, { status: 200 })
    }
    const numbers = Array.isArray(payload?.data) ? payload.data : []
    return NextResponse.json({
      ok: true,
      numberCount: numbers.length,
      numbers: numbers.map((number: any) => ({
        id: number.id,
        displayPhoneNumber: typeof number.display_phone_number === 'string'
          ? number.display_phone_number.replace(/\\d(?=\\d{4})/g, '•')
          : null,
        verifiedName: number.verified_name ?? null,
        qualityRating: number.quality_rating ?? null,
      })),
    })
  } catch {
    return NextResponse.json({ ok: false, error: 'ENGAGE_API_UNREACHABLE' }, { status: 200 })
  }
}
