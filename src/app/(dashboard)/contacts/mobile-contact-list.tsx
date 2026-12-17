'use client';

import { useRouter } from 'next/navigation';
import { Check, CheckSquare, ContactRound, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ActionSheet, SheetItem } from '@/components/layout/mobile-sheet';
import { ContactAvatar } from '@/components/inbox/contact-avatar';
import { useContactConversations } from '@/hooks/use-contact-conversations';
import { cn } from '@/lib/utils';
import type { Contact } from '@/types';

interface MobileContactListProps {
  contacts: Contact[];
  canEdit: boolean;
  canOpenChat: boolean;
  selected: ReadonlySet<string>;
  onToggleSelect: (contactId: string) => void;
  onOpenDetail: (contactId: string) => void;
  onEdit: (contact: Contact) => void;
  onDelete: (contact: Contact) => void;
}

/** Phone version of the contacts table. A tap opens the chat, or the record when there is none. */
export function MobileContactList({ contacts, canEdit, canOpenChat, selected, onToggleSelect, onOpenDetail, onEdit, onDelete }: MobileContactListProps) {
  const t = useTranslations('Mobile');
  const page = useTranslations('Contacts.page');
  const router = useRouter();
  const conversations = useContactConversations(contacts.map((contact) => contact.id), canOpenChat);
  const selecting = selected.size > 0;

  return (
    <ul>
      {contacts.map((contact) => {
        const name = contact.name || contact.phone || page('unnamed');
        const conversationId = conversations.get(contact.id);
        const isSelected = selected.has(contact.id);
        return (
          <li key={contact.id} className={cn('flex items-center border-b', isSelected && 'bg-primary-soft')}>
            <button
              type="button"
              aria-pressed={selecting ? isSelected : undefined}
              onClick={() => {
                if (selecting) onToggleSelect(contact.id);
                else if (conversationId) router.push(`/inbox/${conversationId}`);
                else onOpenDetail(contact.id);
              }}
              className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 text-left"
            >
              {isSelected
                ? <span className="bg-primary text-primary-foreground grid size-10 shrink-0 place-items-center rounded-full"><Check className="size-5" /></span>
                : <ContactAvatar contact={contact} name={name} channel={Boolean(conversationId)} />}
              <span className="min-w-0">
                <span className="block truncate text-sm">{name}</span>
                {(contact.name || !contact.phone) && <span className="text-muted-foreground block truncate text-xs">{contact.phone || page('noPhone')}</span>}
              </span>
            </button>
            <ActionSheet
              title={name}
              trigger={<MoreHorizontal className="size-5" />}
              triggerProps={{ 'aria-label': t('contactActions', { name }), className: 'text-muted-foreground grid size-11 shrink-0 place-items-center' }}
            >
              <SheetItem icon={ContactRound} onClick={() => onOpenDetail(contact.id)}>{t('viewContact')}</SheetItem>
              {canEdit && <SheetItem icon={Pencil} onClick={() => onEdit(contact)}>{page('editAction')}</SheetItem>}
              {canEdit && <SheetItem icon={CheckSquare} onClick={() => onToggleSelect(contact.id)}>{t('select')}</SheetItem>}
              {canEdit && <SheetItem icon={Trash2} onClick={() => onDelete(contact)}>{page('deleteAction')}</SheetItem>}
            </ActionSheet>
          </li>
        );
      })}
    </ul>
  );
}
