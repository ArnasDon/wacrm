import { NextResponse } from 'next/server'

/**
 * Local mock external CRM for delivery tests.
 * Not a live CRM. Stores leads in-memory per process.
 */
const leads = new Map<string, Record<string, unknown>>()

export async function GET() {
  return NextResponse.json({
    mock: true,
    liveCrm: false,
    count: leads.size,
    leads: Array.from(leads.values()),
  })
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const id = `mock_${crypto.randomUUID().slice(0, 8)}`
  const row = { id, ...body, created_at: new Date().toISOString() }
  leads.set(id, row)
  return NextResponse.json({ id, mock: true, liveCrm: false }, { status: 201 })
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => ({}))
  const id = typeof body.id === 'string' ? body.id : null
  if (!id || !leads.has(id)) {
    return NextResponse.json({ error: 'not found', mock: true }, { status: 404 })
  }
  const row = { ...leads.get(id), ...body, updated_at: new Date().toISOString() }
  leads.set(id, row)
  return NextResponse.json({ id, mock: true, liveCrm: false })
}
