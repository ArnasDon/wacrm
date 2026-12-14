import { requireRole, toErrorResponse } from '@/lib/auth/account'

function csvEscape(value: unknown): string {
  const s = value == null ? '' : String(value)
  // Prevent spreadsheet formula injection
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
  if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`
  return safe
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const url = new URL(request.url)
    const status = url.searchParams.get('status')?.trim() || ''

    let query = supabase
      .from('enquiries')
      .select(
        'enquiry_number, name, email, phone, channel, qualification_status, requirement, budget, location, project_or_product, source, created_at, updated_at',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(5000)

    if (status) query = query.eq('qualification_status', status)

    const { data, error } = await query
    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const cols = [
      'enquiry_number',
      'name',
      'email',
      'phone',
      'channel',
      'qualification_status',
      'requirement',
      'budget',
      'location',
      'project_or_product',
      'source',
      'created_at',
      'updated_at',
    ] as const

    const lines = [cols.join(',')]
    for (const row of data ?? []) {
      lines.push(cols.map((c) => csvEscape((row as Record<string, unknown>)[c])).join(','))
    }

    return new Response(lines.join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="enquiries.csv"',
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
