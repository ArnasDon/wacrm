import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { listFlowTemplates } from '@/lib/flows/templates'

export async function GET() {
  try {
    await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const templates = listFlowTemplates().map((tpl) => ({
    slug: tpl.slug,
    name: tpl.name,
    description: tpl.description,
    icon: tpl.icon,
    trigger_type: tpl.trigger_type,
    node_count: tpl.nodes.length,
  }))
  return NextResponse.json({ templates })
}
