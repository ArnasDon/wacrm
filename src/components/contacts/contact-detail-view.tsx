'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { toast } from 'sonner';
import type { Contact, Tag, ContactNote, CustomField, Deal, MessageTemplate } from '@/types';
import {
  TemplatePicker,
  type TemplateSendValues,
} from '@/components/inbox/template-picker';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { PhoneIcon as Phone, EnvelopeIcon as Mail, BuildingsIcon as Building2, CheckIcon as Check, CircleNotchIcon as Loader2, PlusIcon as Plus, TrashIcon as Trash2, XIcon as X, LayoutIcon as LayoutTemplate, CaretUpIcon, CaretDownIcon, ChatCircleIcon, CalendarBlankIcon, UserIcon, SlidersHorizontalIcon } from "@phosphor-icons/react";
import { Chip } from '@/components/ef';
import { formatDistanceToNowStrict } from 'date-fns';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import Link from 'next/link';
import { fallbackTint } from '@/lib/avatar-tint';
import { useLocale, useTranslations } from 'next-intl';
import { planCustomValueWrites } from '@/lib/contacts/custom-value-writes';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

interface ContactDetailViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId: string | null;
  onUpdated: () => void;
  /** Move to the previous / next row of the list behind the drawer. */
  onPrev?: () => void;
  onNext?: () => void;
}

const DRAWER_WIDTH_KEY = 'efchat:contact-drawer-width';
const DRAWER_MIN = 420;

/** Remembered drawer width, clamped to the window so it never covers the list fully. */
function useDrawerWidth() {
  const [width, setWidth] = useState(560);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(DRAWER_WIDTH_KEY));
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved >= DRAWER_MIN) setWidth(saved);
    } catch {
      // storage blocked: keep the default
    }
  }, []);
  const dragging = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    dragging.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    const max = window.innerWidth - 240;
    setWidth(Math.round(Math.min(max, Math.max(DRAWER_MIN, window.innerWidth - e.clientX))));
  };
  const onPointerUp = () => {
    dragging.current = false;
    try {
      localStorage.setItem(DRAWER_WIDTH_KEY, String(width));
    } catch {
      // ignore
    }
  };
  return { width, handle: { onPointerDown, onPointerMove, onPointerUp } };
}

export function ContactDetailView({
  open,
  onOpenChange,
  contactId,
  onUpdated,
  onPrev,
  onNext,
}: ContactDetailViewProps) {
  const drawer = useDrawerWidth();
  const t = useTranslations('Contacts.detailView');
  const locale = useLocale();
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(false);

  // Send template — lets the business initiate (or re-open) a conversation
  // with this contact by sending an approved template. The send route
  // find-or-creates the conversation, so no inbound message is required.
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [sendingTemplate, setSendingTemplate] = useState(false);

  // Details tab
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  // Tags tab
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [contactTagIds, setContactTagIds] = useState<string[]>([]);
  const [savingTags, setSavingTags] = useState(false);

  // Notes tab
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(false);

  // Custom fields tab
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [savingCustom, setSavingCustom] = useState(false);
  const [loadingCustom, setLoadingCustom] = useState(false);

  // Deals tab
  const [deals, setDeals] = useState<Deal[]>([]);
  // Conversation summary for the overview: latest chat, messages in 30 days.
  const [activity, setActivity] = useState<{ conversationId: string | null; lastAt: string | null; messages30: number } | null>(null);
  const [recent, setRecent] = useState<{ id: string; content_text: string | null; sender_type: string; created_at: string }[]>([]);
  const [loadingDeals, setLoadingDeals] = useState(false);

  const fetchContact = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);

    const { data } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', contactId)
      .single();

    if (data) {
      setContact(data);
      setEditName(data.name ?? '');
      setEditPhone(data.phone);
      setEditEmail(data.email ?? '');
      setEditCompany(data.company ?? '');
    }
    setLoading(false);
  }, [contactId, supabase]);

  const fetchTags = useCallback(async () => {
    if (!contactId) return;

    const [tagsRes, contactTagsRes] = await Promise.all([
      supabase.from('tags').select('*').order('name'),
      supabase.from('contact_tags').select('tag_id').eq('contact_id', contactId),
    ]);

    if (tagsRes.data) setAllTags(tagsRes.data);
    if (contactTagsRes.data) {
      setContactTagIds(contactTagsRes.data.map((ct) => ct.tag_id));
    }
  }, [contactId, supabase]);

  const fetchNotes = useCallback(async () => {
    if (!contactId) return;
    setLoadingNotes(true);

    const { data } = await supabase
      .from('contact_notes')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });

    if (data) setNotes(data);
    setLoadingNotes(false);
  }, [contactId, supabase]);

  const fetchCustomFields = useCallback(async () => {
    if (!contactId) return;
    setLoadingCustom(true);

    const [fieldsRes, valuesRes] = await Promise.all([
      supabase.from('custom_fields').select('*').order('field_name'),
      supabase
        .from('contact_custom_values')
        .select('*')
        .eq('contact_id', contactId),
    ]);

    if (fieldsRes.data) setCustomFields(fieldsRes.data);
    if (valuesRes.data) {
      const map: Record<string, string> = {};
      valuesRes.data.forEach((v) => {
        map[v.custom_field_id] = v.value ?? '';
      });
      setCustomValues(map);
    }
    setLoadingCustom(false);
  }, [contactId, supabase]);

  const fetchDeals = useCallback(async () => {
    if (!contactId) return;
    setLoadingDeals(true);
    const { data } = await supabase
      .from('deals')
      .select('*, stage:pipeline_stages(*)')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });
    setDeals((data ?? []) as Deal[]);
    setLoadingDeals(false);
  }, [contactId, supabase]);

  const fetchActivity = useCallback(async () => {
    if (!contactId) return;
    const { data: convs, error } = await supabase
      .from('conversations')
      .select('id, last_message_at')
      .eq('contact_id', contactId)
      .order('last_message_at', { ascending: false, nullsFirst: false });
    if (error) {
      console.error('[contact-drawer] activity failed', { contactId, message: error.message });
      setActivity({ conversationId: null, lastAt: null, messages30: 0 });
      return;
    }
    const ids = (convs ?? []).map((c) => c.id);
    let messages30 = 0;
    if (ids.length) {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { count } = await supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .in('conversation_id', ids)
        .gte('created_at', since);
      messages30 = count ?? 0;
    }
    setActivity({ conversationId: ids[0] ?? null, lastAt: convs?.[0]?.last_message_at ?? null, messages30 });
    if (ids[0]) {
      const { data: last } = await supabase
        .from('messages')
        .select('id, content_text, sender_type, created_at')
        .eq('conversation_id', ids[0])
        .order('created_at', { ascending: false })
        .limit(3);
      setRecent((last ?? []).reverse());
    } else {
      setRecent([]);
    }
  }, [contactId, supabase]);

  useEffect(() => {
    if (open && contactId) {
      fetchActivity();
      fetchContact();
      fetchTags();
      fetchNotes();
      fetchCustomFields();
      fetchDeals();
    }
  }, [open, contactId, fetchContact, fetchTags, fetchNotes, fetchCustomFields, fetchDeals, fetchActivity]);


  async function saveDetails() {
    if (!contactId || !editPhone.trim()) {
      toast.error(t('toastPhoneRequired'));
      return;
    }

    // Same rule as the create form: a changed number must start with `+`
    // and a country code (issue #586). Unchanged numbers — including the
    // digits-only form the inbound webhook stores — are left alone so a
    // name/email edit is never blocked by the phone field.
    const phoneChanged = editPhone.trim() !== (contact?.phone ?? '');
    if (phoneChanged && !parseInternationalPhone(editPhone)) {
      toast.error(t('toastPhoneNeedsCountryCode'));
      return;
    }

    setSavingDetails(true);
    const { error } = await supabase
      .from('contacts')
      .update({
        name: editName.trim() || null,
        phone: editPhone.trim(),
        email: editEmail.trim() || null,
        company: editCompany.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', contactId);

    if (error) {
      toast.error(t('toastUpdateFailed'));
    } else {
      toast.success(t('toastUpdated'));
      fetchContact();
      onUpdated();
    }
    setSavingDetails(false);
  }

  async function toggleTag(tagId: string) {
    if (!contactId) return;
    setSavingTags(true);

    const isSelected = contactTagIds.includes(tagId);

    try {
      if (isSelected) {
        await deleteContactTag(contactId, tagId);
        setContactTagIds((prev) => prev.filter((id) => id !== tagId));
      } else {
        await addContactTag(contactId, tagId);
        setContactTagIds((prev) => [...prev, tagId]);
      }
      onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('toastUpdateFailed'));
    }
    setSavingTags(false);
  }

  async function addNote() {
    if (!contactId || !newNote.trim()) return;
    setSavingNote(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user || !accountId) {
      toast.error(t('toastNotAuthenticated'));
      setSavingNote(false);
      return;
    }

    const { error } = await supabase.from('contact_notes').insert({
      contact_id: contactId,
      account_id: accountId,
      user_id: user.id,
      note_text: newNote.trim(),
    });

    if (error) {
      toast.error(t('toastNoteAddFailed'));
    } else {
      setNewNote('');
      fetchNotes();
      toast.success(t('toastNoteAdded'));
    }
    setSavingNote(false);
  }

  async function deleteNote(noteId: string) {
    const { error } = await supabase
      .from('contact_notes')
      .delete()
      .eq('id', noteId);

    if (error) {
      toast.error(t('toastNoteDeleteFailed'));
    } else {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      toast.success(t('toastNoteDeleted'));
    }
  }

  async function saveCustomFields() {
    if (!contactId) return;
    setSavingCustom(true);

    try {
      const { upserts, clearedFieldIds } = planCustomValueWrites(
        contactId,
        customValues
      );

      if (upserts.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .upsert(upserts, { onConflict: 'contact_id,custom_field_id' });
        if (error) throw error;
      }

      if (clearedFieldIds.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .delete()
          .eq('contact_id', contactId)
          .in('custom_field_id', clearedFieldIds);
        if (error) throw error;
      }

      toast.success(t('toastCustomFieldsSaved'));
    } catch {
      toast.error(t('toastCustomFieldsFailed'));
    }
    setSavingCustom(false);
  }

  async function handleSendTemplate(
    template: MessageTemplate,
    values: TemplateSendValues,
  ) {
    if (!contactId) return;
    setSendingTemplate(true);
    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // No conversation_id — the route find-or-creates one for this
          // contact, mirroring the inbox template-send payload otherwise.
          contact_id: contactId,
          message_type: 'template',
          template_name: template.name,
          template_language: template.language,
          template_message_params: {
            body: values.body,
            headerText: values.headerText,
            buttonParams: values.buttonParams,
          },
          template_params: values.body,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = payload?.error || `HTTP ${res.status}`;
        toast.error(t('toastTemplateFailed', { reason }));
        return;
      }

      toast.success(t('toastTemplateSent', { name: template.name }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : t('networkError');
      toast.error(t('toastTemplateFailed', { reason }));
    } finally {
      setSendingTemplate(false);
    }
  }

  function getInitials(name?: string | null) {
    if (!name) return '?';
    return name
      .split(' ')
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  }

  return (
    <>
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        style={{ '--drawer-w': `${drawer.width}px` } as React.CSSProperties}
        overlayClassName="bg-black/10 supports-backdrop-filter:backdrop-blur-none"
        className="bg-popover border-border text-popover-foreground p-0 data-[side=right]:w-full data-[side=right]:sm:w-(--drawer-w) data-[side=right]:sm:max-w-none"
      >
        {/* Drag the left edge to resize (desktop). */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('resize')}
          {...drawer.handle}
          className="absolute inset-y-0 left-0 z-10 hidden w-1.5 cursor-col-resize hover:bg-primary/40 sm:block"
        />
        {loading || !contact ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            {/* One sheet, no tabs: header with actions, profile (edit in place), activity. */}
            <SheetHeader className="shrink-0 gap-0 border-b border-line p-0">
              <div className="flex items-center gap-1 px-4 pt-3 pr-14">
                {(onPrev || onNext) && (
                  <>
                    <Button variant="outline" size="icon-sm" onClick={onPrev} disabled={!onPrev} aria-label={t('prevRecord')}>
                      <CaretUpIcon />
                    </Button>
                    <Button variant="outline" size="icon-sm" onClick={onNext} disabled={!onNext} aria-label={t('nextRecord')}>
                      <CaretDownIcon />
                    </Button>
                  </>
                )}
                <span className="ml-2 truncate text-sm text-muted-foreground">{t('crumbContacts')}</span>
              </div>
              <div className="flex items-start gap-4 px-5 pt-4 pb-4">
                <span className={`flex size-14 shrink-0 items-center justify-center rounded-full text-lg font-semibold ${fallbackTint(contact.name || contact.phone)}`}>
                  {getInitials(contact.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate text-2xl font-normal tracking-tight">{contact.name || t('unnamed')}</SheetTitle>
                  <SheetDescription className="mt-0.5 truncate text-[15px] text-muted-foreground">
                    {[contact.company, contactHandle(contact)].filter(Boolean).join(' · ')}
                  </SheetDescription>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {activity?.lastAt && <Chip tone="good" dot>{t('chipActive')}</Chip>}
                    {contactTagIds.map((id) => {
                      const tag = allTags.find((x) => x.id === id);
                      return tag ? (
                        <button key={id} type="button" onClick={() => toggleTag(id)} disabled={savingTags} title={t('removeTag')} className="group">
                          <Chip>
                            <span className="size-1.5 rounded-full" style={{ backgroundColor: tag.color }} />
                            {tag.name}
                            <X className="size-3 opacity-40 group-hover:opacity-100" />
                          </Chip>
                        </button>
                      ) : null;
                    })}
                    <DropdownMenu>
                      <DropdownMenuTrigger className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground ring-1 ring-dashed ring-line hover:text-foreground">
                        <Plus className="size-3" />
                        {t('addTag')}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-52">
                        {allTags.map((tag) => (
                          <DropdownMenuItem key={tag.id} onClick={() => toggleTag(tag.id)}>
                            <span className="size-2 rounded-full" style={{ backgroundColor: tag.color }} />
                            <span className="flex-1">{tag.name}</span>
                            {contactTagIds.includes(tag.id) && <Check className="size-3.5" />}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>
              {/* Quick numbers: full-width strip under the identity */}
              <dl className="grid grid-cols-3 divide-x divide-line border-y border-line">
                {[
                  { k: t('qMessages'), v: String(activity?.messages30 ?? 0) },
                  { k: t('qDeals'), v: formatCurrency(deals.filter((d) => d.status !== 'lost').reduce((n, d) => n + Number(d.value || 0), 0), defaultCurrency) },
                  { k: t('qLast'), v: activity?.lastAt ? formatDistanceToNowStrict(new Date(activity.lastAt), { addSuffix: true }) : '—' },
                ].map((x) => (
                  <div key={x.k} className="min-w-0 px-5 py-3">
                    <dt className="text-xs text-muted-foreground">{x.k}</dt>
                    <dd className="mt-0.5 truncate text-lg tabular-nums">{x.v}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2 px-5 py-3">
                {activity?.conversationId ? (
                  <Button render={<Link href={`/inbox?c=${activity.conversationId}`} />} nativeButton={false}>
                    <ChatCircleIcon className="size-4" />
                    {t('openChat')}
                  </Button>
                ) : null}
                <Button variant="outline" onClick={() => setTemplatePickerOpen(true)} disabled={sendingTemplate}>
                  {sendingTemplate ? <Loader2 className="size-4 animate-spin" /> : <LayoutTemplate className="size-4" />}
                  {t('sendTemplateBtn')}
                </Button>
              </div>
            </SheetHeader>

            <div className="min-h-0 flex-1 overflow-y-auto @container">
              <div className="grid gap-px bg-line @[44rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
                {/* Profile: click a value to edit; saves when you leave the field */}
                <section className="space-y-1 bg-background p-5">
                  <p className="mb-2 text-sm font-medium">{t('profileTitle')}</p>
                  <InlineRow icon={UserIcon} label={t('name')} value={editName} onChange={setEditName} onCommit={saveDetails} placeholder={t('unnamed')} />
                  <InlineRow icon={Phone} label={t('phone')} value={editPhone} onChange={setEditPhone} onCommit={saveDetails} />
                  <InlineRow icon={Mail} label={t('email')} value={editEmail} onChange={setEditEmail} onCommit={saveDetails} placeholder="—" />
                  <InlineRow icon={Building2} label={t('company')} value={editCompany} onChange={setEditCompany} onCommit={saveDetails} placeholder="—" />
                  {customFields.map((field) => (
                    <InlineRow
                      key={field.id}
                      icon={SlidersHorizontalIcon}
                      label={field.field_name}
                      value={customValues[field.id] ?? ''}
                      onChange={(v) => setCustomValues((prev) => ({ ...prev, [field.id]: v }))}
                      onCommit={saveCustomFields}
                      placeholder="—"
                    />
                  ))}
                  <p className="flex items-center gap-2 px-2 pt-2 text-xs text-muted-foreground">
                    <CalendarBlankIcon className="size-3.5" />
                    {t('knownSince')} {new Date(contact.created_at).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </section>

                {/* Activity: last messages, notes, deals */}
                <section className="space-y-6 bg-background p-5">
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-sm font-medium">{t('recentTitle')}</p>
                      {activity?.lastAt && (
                        <span className="text-xs text-muted-foreground">
                          {t('statMessages', { count: activity.messages30 })}
                        </span>
                      )}
                    </div>
                    {recent.length === 0 ? (
                      <p className="rounded-md bg-inset px-3 py-4 text-center text-sm text-muted-foreground ring-1 ring-line">{t('activityNone')}</p>
                    ) : (
                      <div className="space-y-1.5 rounded-md bg-inset p-3 ring-1 ring-line">
                        {recent.map((m) => {
                          const mine = m.sender_type !== 'customer';
                          return (
                            <div key={m.id} className={mine ? 'flex justify-end' : 'flex'}>
                              <p
                                className={
                                  mine
                                    ? 'max-w-[85%] rounded-md rounded-br-sm bg-foreground px-2.5 py-1.5 text-sm text-background'
                                    : 'max-w-[85%] rounded-md rounded-bl-sm bg-card px-2.5 py-1.5 text-sm ring-1 ring-line'
                                }
                              >
                                {m.content_text || t('mediaMessage')}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="mb-2 text-sm font-medium">{t('notesTitle', { count: notes.length })}</p>
                    <div className="flex gap-2">
                      <Textarea
                        value={newNote}
                        onChange={(e) => setNewNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void addNote();
                        }}
                        placeholder={t('notePlaceholder')}
                        rows={2}
                        className="min-h-0 resize-none"
                      />
                      <Button size="icon" onClick={addNote} disabled={!newNote.trim() || savingNote} aria-label={t('addNoteBtn')}>
                        {savingNote ? <Loader2 className="animate-spin" /> : <Plus />}
                      </Button>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {notes.slice(0, 5).map((n) => (
                        <li key={n.id} className="group rounded-md bg-accent-orange-soft px-3 py-2 text-sm">
                          <p className="whitespace-pre-wrap">{n.note_text}</p>
                          <p className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                            {new Date(n.created_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
                            <button type="button" onClick={() => deleteNote(n.id)} className="opacity-0 group-hover:opacity-100 hover:text-destructive" aria-label={t('deleteNote')}>
                              <Trash2 className="size-3.5" />
                            </button>
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <p className="mb-2 text-sm font-medium">{t('linkedDeals')}</p>
                    {deals.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t('noDealsYet')}</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {deals.slice(0, 4).map((d) => (
                          <li key={d.id} className="flex items-center gap-3 rounded-md bg-inset px-3 py-2.5 text-sm ring-1 ring-line">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{d.title}</span>
                              {d.stage && <span className="text-xs text-muted-foreground">{d.stage.name}</span>}
                            </span>
                            <span className="tabular-nums">{formatCurrency(Number(d.value || 0), d.currency || defaultCurrency)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
    <TemplatePicker
      open={templatePickerOpen}
      onOpenChange={setTemplatePickerOpen}
      onSelect={handleSendTemplate}
    />
    </>
  );
}

/** A profile value that reads like text and turns into an input on click. Commits on blur / Enter. */
function InlineRow({
  icon: I,
  label,
  value,
  onChange,
  onCommit,
  placeholder,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  placeholder?: string;
}) {
  const [initial, setInitial] = useState(value);
  return (
    <label className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-2 rounded-md px-2 py-1 hover:bg-inset">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <I className="size-4 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <input
        value={value}
        placeholder={placeholder}
        onFocus={() => setInitial(value)}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          if (value !== initial) onCommit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            onChange(initial);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="h-8 min-w-0 rounded-md bg-transparent px-2 text-[15px] outline-none placeholder:text-muted-foreground focus:bg-card focus:ring-2 focus:ring-ring/40"
      />
    </label>
  );
}
