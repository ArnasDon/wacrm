'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Download, Loader2, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RequireRole } from '@/components/auth/require-role';
import { useAuth } from '@/hooks/use-auth';
import { exportFileName, type AccountExportFormat } from '@/lib/account-data/export';
import { confirmationMatches } from '@/lib/account-data/confirmation';
import { saveBlob } from '@/lib/media/download';

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const payload: unknown = await res.json().catch(() => null);
  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const { error } = payload;
    if (typeof error === 'string' && error.length > 0) return error;
  }
  return fallback;
}

function ExportDataCard() {
  const t = useTranslations('Settings.accountData');
  const [pending, setPending] = useState<AccountExportFormat | null>(null);

  async function handleExport(format: AccountExportFormat) {
    setPending(format);
    try {
      const res = await fetch(`/api/account/export?format=${format}`);
      if (!res.ok) {
        toast.error(await errorMessage(res, t('exportFailed')));
        return;
      }
      saveBlob(await res.blob(), exportFileName(format, new Date()));
    } catch (err) {
      console.error('[AccountDataCard] export error:', err);
      toast.error(t('networkError'));
    } finally {
      setPending(null);
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">{t('exportTitle')}</h3>
          <p className="mt-1 max-w-[62ch] text-xs text-muted-foreground">
            {t('exportDescription')}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            disabled={pending !== null}
            onClick={() => handleExport('contacts-csv')}
          >
            {pending === 'contacts-csv' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {t('exportContactsCsv')}
          </Button>
          <Button disabled={pending !== null} onClick={() => handleExport('json')}>
            {pending === 'json' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {pending === 'json' ? t('exporting') : t('exportJson')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function DeleteAccountCard({ accountName }: { accountName: string }) {
  const t = useTranslations('Settings.accountData');
  const { signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);

  const canConfirm = confirmationMatches(confirmation, accountName) && !deleting;

  function handleOpenChange(next: boolean) {
    if (deleting) return;
    setOpen(next);
    if (!next) setConfirmation('');
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      const res = await fetch('/api/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation }),
      });
      if (!res.ok) {
        toast.error(await errorMessage(res, t('deleteFailed')));
        setDeleting(false);
        return;
      }
      toast.success(t('deletedToast'));
      await signOut();
    } catch (err) {
      console.error('[AccountDataCard] delete error:', err);
      toast.error(t('networkError'));
      setDeleting(false);
    }
  }

  return (
    <Card className="border-destructive/40">
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-destructive">{t('deleteTitle')}</h3>
          <p className="mt-1 max-w-[62ch] text-xs text-muted-foreground">
            {t('deleteDescription')}
          </p>
        </div>
        <Button variant="destructive" className="shrink-0" onClick={() => setOpen(true)}>
          <Trash2 className="size-4" />
          {t('deleteBtn')}
        </Button>
      </CardContent>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="bg-popover border-border sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('deleteDialogTitle', { account: accountName })}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <form
            id="delete-account-form"
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (canConfirm) void handleDelete();
            }}
          >
            <Label htmlFor="delete-account-confirmation">
              {t('deleteConfirmLabel', { account: accountName })}
            </Label>
            <Input
              id="delete-account-confirmation"
              autoComplete="off"
              value={confirmation}
              disabled={deleting}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </form>
          <DialogFooter className="bg-popover border-border">
            <Button variant="outline" disabled={deleting} onClick={() => handleOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              form="delete-account-form"
              variant="destructive"
              disabled={!canConfirm}
            >
              {deleting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('deleting')}
                </>
              ) : (
                t('deleteConfirmBtn')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function AccountDataCards() {
  const { account, isOwner } = useAuth();

  return (
    <RequireRole min="admin">
      <ExportDataCard />
      {isOwner && account?.name ? <DeleteAccountCard accountName={account.name} /> : null}
    </RequireRole>
  );
}
