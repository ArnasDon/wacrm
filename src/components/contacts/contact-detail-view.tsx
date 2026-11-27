'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag, ContactNote, CustomField, ContactCustomValue, Deal, MessageTemplate } from '@/types';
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PhoneIcon as Phone, EnvelopeIcon as Mail, BuildingsIcon as Building2, CopyIcon as Copy, CheckIcon as Check, CircleNotchIcon as Loader2, PlusIcon as Plus, TrashIcon as Trash2, FloppyDiskIcon as Save, XIcon as X, CurrencyDollarIcon as DollarSign, LayoutIcon as LayoutTemplate, CaretUpIcon, CaretDownIcon, ChatCircleIcon, NotePencilIcon, CalendarBlankIcon } from "@phosphor-icons/react";
import Link from 'next/link';
import { formatDistanceToNowStrict } from 'date-fns';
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
  const [copiedPhone, setCopiedPhone] = useState(false);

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
  const [tab, setTab] = useState<string>('overview');
  // Conversation summary for the overview: latest chat, messages in 30 days.
  const [activity, setActivity] = useState<{ conversationId: string | null; lastAt: string | null; messages30: number } | null>(null);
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
  }, [contactId, supabase]);

  useEffect(() => {
    if (open && contactId) {
      setTab('overview');
      fetchActivity();
      fetchContact();
      fetchTags();
      fetchNotes();
      fetchCustomFields();
      fetchDeals();
    }
  }, [open, contactId, fetchContact, fetchTags, fetchNotes, fetchCustomFields, fetchDeals, fetchActivity]);

  async function copyPhone() {
    if (!contact) return;
    await navigator.clipboard.writeText(contactHandle(contact));
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  }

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
          <div className="flex flex-col h-full">
            {/* Record header (Locally record page): nav, identity, actions. */}
            <SheetHeader className="gap-0 border-b border-border p-0">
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
                <span className="ml-2 truncate text-sm text-muted-foreground">
                  {t('crumbContacts')} <span className="mx-1">/</span>
                  <span className="text-foreground">{contact.name || t('unnamed')}</span>
                </span>
              </div>
              <div className="px-5 pt-5 pb-4">
                <span className={`flex size-16 items-center justify-center rounded-full text-xl font-semibold ${fallbackTint(contact.name || contact.phone)}`}>
                  {getInitials(contact.name)}
                </span>
                <SheetTitle className="mt-3 text-2xl font-normal tracking-tight text-foreground">
                  {contact.name || t('unnamed')}
                </SheetTitle>
                <SheetDescription className="mt-0.5 text-[15px] text-muted-foreground">
                  {[contact.company, contactHandle(contact)].filter(Boolean).join(' · ')}
                </SheetDescription>
                {(contactTagIds.length > 0 || activity) && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {activity && activity.lastAt && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-status-good/10 px-2.5 py-0.5 text-sm text-status-good">
                        <span className="size-1.5 rounded-full bg-current" />
                        {t('chipActive')}
                      </span>
                    )}
                    {contactTagIds.map((id) => {
                      const tag = allTags.find((x) => x.id === id);
                      return tag ? (
                        <span key={id} className="rounded-full border border-border px-2.5 py-0.5 text-sm text-foreground">
                          {tag.name}
                        </span>
                      ) : null;
                    })}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setTemplatePickerOpen(true)} disabled={sendingTemplate}>
                    {sendingTemplate ? <Loader2 className="size-4 animate-spin" /> : <LayoutTemplate className="size-4" />}
                    {t('sendTemplateBtn')}
                  </Button>
                  {activity?.conversationId && (
                    <Button variant="outline" render={<Link href={`/inbox?c=${activity.conversationId}`} />} nativeButton={false}>
                      <ChatCircleIcon className="size-4" />
                      {t('openChat')}
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setTab('notes')}>
                    <NotePencilIcon className="size-4" />
                    {t('addNoteBtn')}
                  </Button>
                </div>
              </div>
            </SheetHeader>

            {/* Tabs: underline style */}
            <Tabs value={tab} onValueChange={(v) => setTab(v as string)} className="flex min-h-0 flex-1 flex-col">
              <TabsList variant="line" className="w-full justify-start gap-4 border-b border-border px-5">
                {([
                  ['overview', t('tabs.overview'), undefined],
                  ['details', t('tabs.details'), undefined],
                  ['notes', t('tabs.notes'), notes.length],
                  ['deals', t('tabs.deals'), deals.length],
                  ['tags', t('tabs.tags'), undefined],
                  ['custom', t('tabs.custom'), undefined],
                ] as const).map(([v, label, n]) => (
                  <TabsTrigger key={v} value={v} className="flex-none px-0 text-sm">
                    {label}
                    {!!n && <span className="text-muted-foreground tabular-nums">{n}</span>}
                  </TabsTrigger>
                ))}
              </TabsList>

              {/* Overview: activity summary, about, linked records */}
              <TabsContent value="overview" className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
                <div className="rounded-xl bg-muted/50 p-4 ring-1 ring-border">
                  <p className="text-[15px] text-foreground">
                    {activity?.lastAt
                      ? t('activityLine', { ago: formatDistanceToNowStrict(new Date(activity.lastAt), { addSuffix: true }), count: activity.messages30 })
                      : t('activityNone')}
                  </p>
                  <div className="mt-3 space-y-2 border-t border-border pt-3 text-sm">
                    <p className="flex items-center gap-2 text-muted-foreground"><ChatCircleIcon className="size-4" />{t('statMessages', { count: activity?.messages30 ?? 0 })}</p>
                    <p className="flex items-center gap-2 text-muted-foreground"><NotePencilIcon className="size-4" />{t('statNotes', { count: notes.length })}</p>
                    <p className="flex items-center gap-2 text-muted-foreground"><DollarSign className="size-4" />{t('statDeals', { count: deals.length })}</p>
                  </div>
                </div>

                <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-3.5 text-[15px]">
                  <dt className="flex items-center gap-2 text-muted-foreground"><Phone className="size-4" />{t('phone')}</dt>
                  <dd className="truncate">
                    <button type="button" onClick={copyPhone} className="inline-flex items-center gap-1.5 hover:underline">
                      {contactHandle(contact)}
                      {copiedPhone ? <Check className="size-3.5 text-status-good" /> : <Copy className="size-3.5 text-muted-foreground" />}
                    </button>
                  </dd>
                  <dt className="flex items-center gap-2 text-muted-foreground"><Mail className="size-4" />{t('email')}</dt>
                  <dd className="truncate">{contact.email ? <span className="text-sky-700">{contact.email}</span> : <span className="text-muted-foreground">—</span>}</dd>
                  <dt className="flex items-center gap-2 text-muted-foreground"><Building2 className="size-4" />{t('company')}</dt>
                  <dd className="truncate">{contact.company || <span className="text-muted-foreground">—</span>}</dd>
                  <dt className="flex items-center gap-2 text-muted-foreground"><CalendarBlankIcon className="size-4" />{t('knownSince')}</dt>
                  <dd>{new Date(contact.created_at).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })}</dd>
                </dl>

                {deals.length > 0 && (
                  <div>
                    <p className="mb-2 text-base font-medium">{t('linkedDeals')}</p>
                    <ul className="divide-y divide-border overflow-hidden rounded-lg ring-1 ring-border">
                      {deals.slice(0, 4).map((d) => (
                        <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                          <DollarSign className="size-4 text-muted-foreground" />
                          <span className="flex-1 truncate">{d.title}</span>
                          {d.stage && <span className="rounded-full border border-border px-2 py-0.5 text-xs">{d.stage.name}</span>}
                          <span className="tabular-nums">{formatCurrency(Number(d.value || 0), d.currency || defaultCurrency)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </TabsContent>

              {/* Details Tab */}
              <TabsContent value="details" className="flex-1 overflow-y-auto px-4 py-3">
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('name')}</Label>
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">
                      {t('phone')} <span className="text-status-critical">*</span>
                    </Label>
                    <Input
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('email')}</Label>
                    <Input
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('company')}</Label>
                    <Input
                      value={editCompany}
                      onChange={(e) => setEditCompany(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <Button
                    onClick={saveDetails}
                    disabled={savingDetails}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground w-full"
                    size="sm"
                  >
                    {savingDetails ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    {t('saveChangesBtn')}
                  </Button>
                </div>
              </TabsContent>

              {/* Tags Tab */}
              <TabsContent value="tags" className="flex-1 overflow-y-auto px-4 py-3">
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    {t('tagsTab.clickTagDesc')}
                  </p>
                  {allTags.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {t('tagsTab.noTagsAvailable')}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {allTags.map((tag) => {
                        const selected = contactTagIds.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            onClick={() => toggleTag(tag.id)}
                            disabled={savingTags}
                            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium transition-all cursor-pointer ${
                              selected
                                ? 'ring-2 ring-primary ring-offset-1 ring-offset-border'
                                : 'opacity-50 hover:opacity-80'
                            }`}
                            style={{
                              backgroundColor: tag.color + '20',
                              color: tag.color,
                            }}
                          >
                            {selected && <Check className="size-3 mr-1" />}
                            {tag.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </TabsContent>

              {/* Notes Tab */}
              <TabsContent value="notes" className="flex-1 flex flex-col min-h-0 px-4 py-3">
                <div className="space-y-2 mb-3">
                  <Textarea
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder={t('notesTab.placeholder')}
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground min-h-[60px] text-sm resize-none"
                  />
                  <Button
                    onClick={addNote}
                    disabled={!newNote.trim() || savingNote}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground"
                    size="sm"
                  >
                    {savingNote ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Plus className="size-3.5" />
                    )}
                    {t('notesTab.save')}
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2">
                  {loadingNotes ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="size-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : notes.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-8">
                      {t('notesTab.noNotes')}
                    </p>
                  ) : (
                    notes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-lg bg-muted/50 border border-border/50 p-3 group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm text-muted-foreground whitespace-pre-wrap flex-1">
                            {note.note_text}
                          </p>
                          <button
                            onClick={() => deleteNote(note.id)}
                            className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-status-critical transition-all cursor-pointer shrink-0"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1.5">
                          {new Date(note.created_at).toLocaleDateString(locale, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </TabsContent>

              {/* Custom Fields Tab */}
              <TabsContent value="custom" className="flex-1 overflow-y-auto px-4 py-3">
                {loadingCustom ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  </div>
                ) : customFields.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    {t('noCustomFields')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {customFields.map((field) => (
                      <div key={field.id} className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs capitalize">
                          {field.field_name}
                        </Label>
                        <Input
                          value={customValues[field.id] ?? ''}
                          onChange={(e) =>
                            setCustomValues((prev) => ({
                              ...prev,
                              [field.id]: e.target.value,
                            }))
                          }
                          placeholder={t('enterCustomField', { name: field.field_name })}
                          className="bg-muted border-border text-foreground h-8 text-sm placeholder:text-muted-foreground"
                        />
                      </div>
                    ))}
                    <Button
                      onClick={saveCustomFields}
                      disabled={savingCustom}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground w-full"
                      size="sm"
                    >
                      {savingCustom ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Save className="size-3.5" />
                      )}
                      {t('saveCustomFieldsBtn')}
                    </Button>
                  </div>
                )}
              </TabsContent>

              {/* Deals Tab */}
              <TabsContent value="deals" className="flex-1 overflow-y-auto px-4 py-3">
                {loadingDeals ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="size-5 animate-spin text-primary" />
                  </div>
                ) : deals.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t('dealsTab.noDeals')}</p>
                ) : (
                  <div className="space-y-2">
                    {deals.map((deal) => (
                      <div
                        key={deal.id}
                        className="rounded-lg border border-border bg-muted/50 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-foreground">
                            {deal.title}
                          </p>
                          {deal.stage && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: `${deal.stage.color}20`,
                                color: deal.stage.color,
                              }}
                            >
                              {deal.stage.name}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <DollarSign className="size-3" />
                            {formatCurrency(
                              deal.value ?? 0,
                              deal.currency || defaultCurrency,
                            )}
                          </span>
                          {deal.status && deal.status !== 'open' && (
                            <span
                              className={
                                deal.status === 'won'
                                  ? 'text-primary'
                                  : 'text-status-critical'
                              }
                            >
                              {deal.status}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>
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
