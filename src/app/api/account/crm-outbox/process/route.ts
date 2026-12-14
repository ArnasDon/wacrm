import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { processCrmOutboxBatch } from '@/lib/crm/outbox'

export async function POST() {
  try {
    await requireRole('admin')
    const result = await processCrmOutboxBatch(supabaseAdmin(), 20)
    return NextResponse.json({ ...result, mockNote: 'Deliveries may target local mock CRM' })
  } catch (err) {
    return toErrorResponse(err)
  }
}
