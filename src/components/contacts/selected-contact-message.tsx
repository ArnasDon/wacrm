'use client';

import { useRef, useState } from 'react';
import { Loader2, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import type { Contact, MessageTemplate } from '@/types';
import { GatedButton } from '@/components/ui/gated-button';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TemplatePicker, type TemplateSendValues } from '@/components/inbox/template-picker';
import { sendContactTemplate } from '@/lib/inbox/contact-template-send';
import { resolveContactTemplateValues } from '@/lib/inbox/template-contact-values';

export function SelectedContactMessage({ contacts, canSend }: { contacts: Contact[]; canSend: boolean }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [recipients, setRecipients] = useState<Contact[]>([]);
  const [draft, setDraft] = useState<{ template: MessageTemplate; values: TemplateSendValues } | null>(null);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const locked = useRef(false);

  async function send() {
    if (!draft || !canSend || locked.current) return;
    try {
      for (const contact of recipients) resolveContactTemplateValues(draft.values, contact);
    } catch {
      toast.error('A selected contact is missing a chosen field. Update the contact or choose a static value before sending.');
      return;
    }
    locked.current = true;
    setSending(true);
    setProgress(0);
    const failed: Contact[] = [];
    let sent = 0;
    try {
      for (const contact of recipients) {
        try {
          const result = await sendContactTemplate(contact.id, draft.template, resolveContactTemplateValues(draft.values, contact));
          if (result.ok) sent += 1;
          else failed.push(contact);
        } catch {
          failed.push(contact);
        }
        setProgress(sent + failed.length);
      }
      if (sent) toast.success(`Message sent to ${sent} contact${sent === 1 ? '' : 's'}.`);
      if (failed.length) {
        toast.error(`${failed.length} message${failed.length === 1 ? '' : 's'} failed. Check the inbox before retrying: a network failure may have occurred after delivery.`);
        setRecipients(failed);
      } else {
        setDraft(null);
        setRecipients([]);
      }
    } finally {
      locked.current = false;
      setSending(false);
    }
  }

  return <>
    <GatedButton size="sm" canAct={canSend} gateReason="You need permission to send messages." disabled={sending || !contacts.length}
      onClick={() => { setRecipients([...contacts]); setPickerOpen(true); }}>
      <MessageSquare className="size-4" />New message
    </GatedButton>
    <TemplatePicker perContact open={pickerOpen} onOpenChange={setPickerOpen} onSelect={(template, values) => setDraft({ template, values })} />
    <Dialog open={!!draft} onOpenChange={open => { if (!open && !locked.current) setDraft(null); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!sending}>
        <DialogHeader>
          <DialogTitle>Message selected contacts</DialogTitle>
          <DialogDescription>Send the approved template “{draft?.template.name}” to {recipients.length} selected contacts. Chosen contact fields are personalized for each recipient; static text stays the same. Normal WhatsApp charges and messaging rules apply.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2 text-sm">{recipients.map(contact => <li key={contact.id} className="break-words">{contact.name || contact.phone}<span className="ml-2 text-muted-foreground">{contact.name ? contact.phone : ''}</span></li>)}</ul>
        <Button variant="outline" disabled={sending} onClick={() => { setDraft(null); setPickerOpen(true); }}>Change template values</Button>
        {sending && <p role="status" className="text-sm text-muted-foreground">Sending {progress} of {recipients.length}…</p>}
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={() => setDraft(null)}>Cancel</Button>
          <Button disabled={sending || !canSend || !recipients.length} onClick={() => void send()}>{sending && <Loader2 className="size-4 animate-spin" />}Send to {recipients.length} contacts</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
