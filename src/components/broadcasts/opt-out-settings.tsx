'use client';

import { useEffect, useState } from 'react';
import { BellOff, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';

const URL = '/api/whatsapp/broadcast/opt-outs';

/** The words a customer can send to stop getting campaigns. */
export function OptOutSettings() {
  const t = useTranslations('Broadcasts.optOut');
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let current = true;
    void fetch(URL)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then(({ keywords }: { keywords: string[] }) => current && setWords(keywords.join('\n')))
      .catch(() => current && toast.error(t('loadFailed')));
    return () => {
      current = false;
    };
  }, [open, t]);

  async function save(keywords: string[] | null) {
    setSaving(true);
    const response = await fetch(URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keywords }),
    }).catch(() => null);
    setSaving(false);
    if (!response?.ok) {
      toast.error(t('failed'));
      return;
    }
    toast.success(t('saved'));
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <BellOff className="h-4 w-4" />
        {t('button')}
      </DialogTrigger>
      <DialogContent className="border-border bg-popover sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {words === null ? (
          <Loader2 aria-label={t('loading')} className="mx-auto h-5 w-5 animate-spin text-primary" />
        ) : (
          <Field label={t('words')} hint={t('wordsHint')}>
            {(control) => (
              <Textarea {...control} rows={8} value={words} onChange={(e) => setWords(e.target.value)} />
            )}
          </Field>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => save(null)}>
            {t('useDefaults')}
          </Button>
          <Button disabled={saving || words === null} onClick={() => save((words ?? '').split('\n').filter((w) => w.trim()))}>
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
