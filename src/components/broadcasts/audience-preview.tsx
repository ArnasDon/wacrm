'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { audienceRecipientKey, previewCsvAudienceContacts, resolveAudienceContacts, type AudienceConfig } from '@/lib/broadcast-audience';
import type { Contact } from '@/types';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';

interface AudiencePreviewProps {
  audience: AudienceConfig;
  onUpdate: (audience: AudienceConfig) => void;
  onReadyChange: (ready: boolean) => void;
}

export function AudiencePreview({ audience, onUpdate, onReadyChange }: AudiencePreviewProps) {
  const t = useTranslations('AudiencePreview');
  const { accountId } = useAuth();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [retry, setRetry] = useState(0);
  const { type, tagIds, customField, csvContacts, excludeTagIds, countryCode } = audience;

  useEffect(() => {
    let cancelled = false;
    async function loadRecipients() {
      onReadyChange(false);
      setLoading(true);
      setError(false);
      setContacts([]);
      if (!accountId) return;
      try {
        const db = createClient();
        const result = await resolveAudienceContacts(db, { type, tagIds, customField, csvContacts, excludeTagIds, countryCode }, (rows) => previewCsvAudienceContacts(db, rows));
        if (!cancelled) { setContacts(result); onReadyChange(true); }
      } catch {
        if (!cancelled) { setContacts([]); setError(true); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadRecipients();
    return () => { cancelled = true; };
  }, [accountId, type, tagIds, customField, csvContacts, excludeTagIds, countryCode, retry, onReadyChange]);

  const excluded = new Set((audience.excludedRecipients ?? []).map((key) => key.startsWith('+') ? key.replace(/\D/g, '') : key));
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return contacts.filter((contact) => [contact.name, contact.phone, contact.email, contact.company, contact.id]
      .some((value) => value?.toLowerCase().includes(query)));
  }, [contacts, search]);
  const selectedCount = contacts.filter((contact) => !excluded.has(audienceRecipientKey(contact))).length;

  function toggle(contact: Contact) {
    const next = new Set(audience.excludedRecipients ?? []);
    const key = audienceRecipientKey(contact);
    if (next.has(key)) next.delete(key); else next.add(key);
    onUpdate({ ...audience, excludedRecipients: [...next] });
  }

  function selectVisible(selected: boolean) {
    const next = new Set(audience.excludedRecipients ?? []);
    for (const contact of visible) {
      const key = audienceRecipientKey(contact);
      if (selected) next.delete(key); else next.add(key);
    }
    onUpdate({ ...audience, excludedRecipients: [...next] });
  }

  return (
    <aside aria-labelledby="audience-preview-title" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card lg:sticky lg:top-6">
      <div className="space-y-3 border-b border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="audience-preview-title" className="flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4 text-primary" />{t('title')}</h3>
          <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary" aria-live="polite">{loading ? t('loading') : t('selected', { count: selectedCount, total: contacts.length })}</span>
        </div>
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={loading || error || !visible.length} onClick={() => selectVisible(true)}>{t('selectAll')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={loading || error || !visible.length} onClick={() => selectVisible(false)}>{t('clear')}</Button>
        </div>
      </div>
      <div role="region" aria-label={t('title')} tabIndex={0} className="max-h-[560px] overflow-y-auto overscroll-contain p-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" aria-busy={loading}>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t('loading')}</div>
        ) : error ? (
          <div className="space-y-3 p-4 text-sm" role="alert"><p>{t('error')}</p><Button type="button" variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>{t('retry')}</Button></div>
        ) : !visible.length ? (
          <p className="py-12 text-center text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <ul className="space-y-2">{visible.map((contact) => {
            const selected = !excluded.has(audienceRecipientKey(contact));
            return (
              <li key={contact.id}>
                <label className={'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ' + (selected ? 'border-primary/20 bg-primary/5' : 'border-border hover:bg-muted/50')}>
                  <input type="checkbox" checked={selected} onChange={() => toggle(contact)} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{contact.name || contact.phone || contact.id}</p>
                    <p className="break-all text-xs text-muted-foreground">{contact.phone}</p>
                    {contact.email && <p className="break-all text-xs text-muted-foreground">{contact.email}</p>}
                    {contact.company && <p className="break-words text-xs text-muted-foreground">{contact.company}</p>}
                    <p className="mt-1 break-all text-[10px] text-muted-foreground">{t('contactId')}: {contact.id}</p>
                  </div>
                </label>
              </li>
            );
          })}</ul>
        )}
      </div>
    </aside>
  );
}
