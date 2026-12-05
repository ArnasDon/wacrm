'use client';

import { useTranslations } from 'next-intl';
import { LogOut, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useBillingState } from '@/hooks/use-billing-state';
import { Checkout } from './checkout';

/**
 * Full-screen plan screen, shown instead of the CRM while the workspace
 * has no plan (right after sign-up) or its plan expired (migration 066).
 * Owners and admins pay here; other members are asked to contact them.
 */
export function Paywall() {
  const t = useTranslations('Billing.paywall');
  const { signOut, profile } = useAuth();
  const { state, reload } = useBillingState();
  if (!state) return null;

  const expired = state.planStatus === 'expired';
  const title = expired ? t('expiredTitle') : state.isNew ? t('newTitle') : t('choosePlanTitle');
  const body = expired ? t('expiredBody') : state.isNew ? t('newBody') : t('choosePlanBody');

  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-primary">
              <Sparkles className="h-5 w-5" />
              <span className="text-sm font-medium">{state.accountName}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold text-foreground">{title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{body}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>
            <LogOut className="h-4 w-4" />
            {t('signOut')}
          </Button>
        </div>

        <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
          {state.canManage ? (
            <Checkout state={state} mode={expired ? 'renew' : 'subscribe'} onPaid={reload} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('askOwner')}</p>
          )}
        </div>

        {profile?.email && (
          <p className="text-center text-xs text-muted-foreground">{t('signedInAs', { email: profile.email })}</p>
        )}
      </div>
    </div>
  );
}
