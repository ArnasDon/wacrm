import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import { isConfigurableRole, isWorkspacePermission } from '@/lib/auth/permissions';

export const GET = withRoute({ minRole: 'viewer' }, async (ctx, request) => {
  const settings = new URL(request.url).searchParams.get('settings') === '1';
  if (settings && ctx.role !== 'owner' && ctx.role !== 'admin') {
    return NextResponse.json({ error: 'Insufficient role' }, { status: 403 });
  }

  const { data, error } = await ctx.supabase.rpc(
    settings ? 'get_workspace_permission_settings' : 'get_workspace_permissions',
    { target_account_id: ctx.accountId },
  );
  if (error) throw error;

  return NextResponse.json({
    accountId: ctx.accountId,
    [settings ? 'settings' : 'permissions']: data ?? [],
  }, { headers: { 'Cache-Control': 'private, no-store' } });
});

export const PATCH = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const body = await request.json().catch(() => null);
  if (
    !isConfigurableRole(body?.role)
    || !isWorkspacePermission(body?.permission)
    || (typeof body?.allowed !== 'boolean' && body?.allowed !== null)
  ) {
    return NextResponse.json({ error: 'Invalid permission setting' }, { status: 400 });
  }

  const { error } = await ctx.supabase.rpc('set_workspace_role_permission', {
    target_account_id: ctx.accountId,
    target_role: body.role,
    target_permission: body.permission,
    target_allowed: body.allowed,
  });
  if (error?.code === '22023') {
    return NextResponse.json({ error: 'Invalid permission for this role' }, { status: 400 });
  }
  if (error?.code === '42501') {
    return NextResponse.json({ error: 'Insufficient role' }, { status: 403 });
  }
  if (error) throw error;
  return new NextResponse(null, { status: 204 });
});
