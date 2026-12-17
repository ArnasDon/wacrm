'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';

/** Whether a contact gets campaigns, and the button that changes it. */
export function ContactOptOut({ contactId, canEdit }: { contactId: string; canEdit: boolean }) {
  const t = useTranslations('Broadcasts.optOut');
  const [optedOut, setOptedOut] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    void createClient()
      .rpc('broadcast_opted_out_contacts')
      .eq('id', contactId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (current) setOptedOut(error ? null : Boolean(data));
      });
    return () => {
      current = false;
    };
  }, [contactId]);

  async function change(next: boolean) {
    setSaving(true);
    const response = await fetch('/api/whatsapp/broadcast/opt-outs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contact_id: contactId, opted_out: next }),
    }).catch(() => null);
    setSaving(false);
    if (!response?.ok) {
      toast.error(t('failed'));
      return;
    }
    setOptedOut(next);
    toast.success(t(next ? 'optedOut' : 'optedIn'));
  }

  if (optedOut === null) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{t(optedOut ? 'stateOut' : 'stateIn')}</span>
      {canEdit && (
        <Button variant="outline" size="sm" disabled={saving} onClick={() => change(!optedOut)}>
          {t(optedOut ? 'optIn' : 'optOut')}
        </Button>
      )}
    </div>
  );
}
