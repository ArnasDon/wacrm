'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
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
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';

interface DeleteContactsDialogProps {
  /** Contacts about to be deleted, and how to call the only one. Null: closed. */
  target: { ids: string[]; name: string } | null;
  /** Whether this person may see how many conversations there are. */
  canReadChats: boolean;
  onClose: () => void;
  onDeleted: () => void;
}

/** Deleting a contact deletes its chat too: say how much before doing it. */
export function DeleteContactsDialog({ target, onClose, ...rest }: DeleteContactsDialogProps) {
  // Kept while the dialog fades out, so it does not empty before closing.
  const [shown, setShown] = useState(target);
  if (target && target !== shown) setShown(target);
  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
        {shown && <Confirmation key={shown.ids.join()} contactIds={shown.ids} name={shown.name} onClose={onClose} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

interface ConfirmationProps extends Omit<DeleteContactsDialogProps, 'target'> {
  contactIds: string[];
  name: string;
}

function Confirmation({ contactIds, name, canReadChats, onClose, onDeleted }: ConfirmationProps) {
  const t = useTranslations('Contacts.page');
  const count = contactIds.length;
  const bulk = count > 1;
  // undefined while counting, null when it could not be known.
  const [chats, setChats] = useState<{ conversations: number; messages: number } | null | undefined>(
    canReadChats ? undefined : null,
  );
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!canReadChats) return;
    const controller = new AbortController();
    const db = createClient();
    void Promise.all([
      db.from('conversations').select('id', { count: 'exact', head: true })
        .in('contact_id', contactIds).abortSignal(controller.signal),
      db.from('messages').select('id, conversations!inner(contact_id)', { count: 'exact', head: true })
        .in('conversations.contact_id', contactIds).abortSignal(controller.signal),
    ]).then(([conversations, messages]) => {
      if (controller.signal.aborted) return;
      const known = !conversations.error && !messages.error && conversations.count !== null && messages.count !== null;
      setChats(known ? { conversations: conversations.count!, messages: messages.count! } : null);
    });
    return () => controller.abort();
  }, [contactIds, canReadChats]);

  async function handleDelete() {
    setDeleting(true);
    const { error } = await createClient().from('contacts').delete().in('id', contactIds);
    setDeleting(false);
    if (error) {
      toast.error(t(bulk ? 'toastBulkFailedDelete' : 'toastFailedDelete'));
      return;
    }
    toast.success(bulk ? t('toastBulkDeleted', { count }) : t('toastDeleted'));
    onDeleted();
    onClose();
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-popover-foreground">
          {bulk ? t('deleteBulkTitle') : t('deleteContactTitle')}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere text-muted-foreground">
          {bulk ? t('deleteBulkDesc', { count }) : t('deleteContactDesc', { name })}
        </DialogDescription>
      </DialogHeader>
      <p role="status" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-foreground">
        {chats === undefined ? t('deleteCounting') : chats === null ? t('deleteChatsUnknown', { count }) : t('deleteChats', { count, ...chats })}
      </p>
      {bulk && (
        <Field label={t('deleteBulkType', { count })}>
          {(control) => (
            <Input {...control} inputMode="numeric" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          )}
        </Field>
      )}
      <DialogFooter className="bg-popover border-border">
        <Button variant="outline" onClick={onClose} className="border-border text-muted-foreground hover:bg-muted">
          {t('cancel')}
        </Button>
        <Button
          variant="destructive"
          onClick={handleDelete}
          disabled={deleting || chats === undefined || (bulk && typed.trim() !== String(count))}
        >
          {deleting && <Loader2 className="size-4 animate-spin" />}
          {t('deleteBtn')}
        </Button>
      </DialogFooter>
    </>
  );
}
