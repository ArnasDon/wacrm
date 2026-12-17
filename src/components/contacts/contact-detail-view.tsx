'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import { useAuth } from '@/hooks/use-auth';
import { useAiSummaryNote } from '@/hooks/use-ai-summary-note';
import { CommercialMemory } from './commercial-memory';
import { AiSummaryNoteCard } from './ai-summary-note';
import { tagStyle } from './tag-style';
import { cleanPhone, isUniqueViolation, phoneProblem } from '@/lib/contacts/dedupe';
import { sendTarget } from '@/lib/whatsapp/recipient';
import { formatCurrency } from '@/lib/currency';
import { useContactConversations } from '@/hooks/use-contact-conversations';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { LoadError } from '@/components/dashboard/load-error';
import {
  AUTO_DETECTED_SOURCES,
  SOURCE_PICKER_ORDER,
  toContactSource,
} from '@/lib/attribution/sources';
import { toast } from 'sonner';
import type { Contact, Tag, ContactNote, CustomField, Deal, MessageTemplate } from '@/types';
import {
  TemplatePicker,
  type TemplateSendValues,
} from '@/components/inbox/template-picker';
import { ContactOptOut } from '@/components/broadcasts/contact-opt-out';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  Phone,
  Mail,
  Building2,
  Copy,
  Check,
  Loader2,
  Plus,
  Trash2,
  Save,
  MessageSquare,
  LayoutTemplate,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useFailureText } from '@/components/inbox/use-failure-text';
import { sendRefusal } from '@/lib/inbox/failure-reason';
import { refusalCode } from '@/lib/inbox/outgoing';

const FIELD_LABEL = 'text-xs text-muted-foreground';
const TAB = 'shrink-0 text-muted-foreground data-active:bg-muted data-active:text-primary';

/** Each part loads on its own, so each one can fail on its own. */
type Part = 'contact' | 'tags' | 'notes' | 'custom' | 'deals';

interface ContactDetailViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId: string | null;
  onUpdated: () => void;
}

export function ContactDetailView({
  open,
  onOpenChange,
  contactId,
  onUpdated,
}: ContactDetailViewProps) {
  const t = useTranslations('Contacts.detailView');
  const tErrors = useTranslations('Ui.errors');
  const failureText = useFailureText();
  const format = useFormatter();
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [failed, setFailed] = useState<Partial<Record<Part, boolean>>>({});
  const mark = useCallback((part: Part, error: unknown) => {
    if (error) console.error(`Failed to load the contact's ${part}:`, error);
    setFailed((prev) => ({ ...prev, [part]: Boolean(error) }));
  }, []);

  const { can } = useWorkspacePermissions();
  const conversationId = useContactConversations(
    open && contactId ? [contactId] : [],
    can('conversations.read'),
  ).get(contactId ?? '');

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
  const [editSource, setEditSource] = useState('unknown');
  const [savingDetails, setSavingDetails] = useState(false);
  const phoneInput = useRef<HTMLInputElement>(null);
  const [phoneError, setPhoneError] = useState<'phoneRequired' | 'phoneInvalid' | 'phoneTaken' | null>(null);

  // Tags tab
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [contactTagIds, setContactTagIds] = useState<string[]>([]);
  const [savingTags, setSavingTags] = useState(false);

  // Notes tab
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const { note: aiSummary, loading: loadingAiSummary } = useAiSummaryNote(open ? contactId : null);

  // Custom fields tab
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [savingCustom, setSavingCustom] = useState(false);
  const [loadingCustom, setLoadingCustom] = useState(false);

  // Deals tab
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loadingDeals, setLoadingDeals] = useState(false);

  const fetchContact = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', contactId)
      .single();

    mark('contact', error);
    if (data) {
      setContact(data);
      setPhoneError(null);
      setEditName(data.name ?? '');
      setEditPhone(data.phone);
      setEditEmail(data.email ?? '');
      setEditCompany(data.company ?? '');
      setEditSource(toContactSource(data.source));
    }
    setLoading(false);
  }, [contactId, supabase, mark]);

  const fetchTags = useCallback(async () => {
    if (!contactId) return;

    const [tagsRes, contactTagsRes] = await Promise.all([
      supabase.from('tags').select('*').order('name'),
      supabase.from('contact_tags').select('tag_id').eq('contact_id', contactId),
    ]);

    mark('tags', tagsRes.error ?? contactTagsRes.error);
    if (tagsRes.data) setAllTags(tagsRes.data);
    if (contactTagsRes.data) {
      setContactTagIds(contactTagsRes.data.map((ct) => ct.tag_id));
    }
  }, [contactId, supabase, mark]);

  const fetchNotes = useCallback(async () => {
    if (!contactId) return;
    setLoadingNotes(true);

    const { data, error } = await supabase
      .from('contact_notes')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });

    mark('notes', error);
    if (data) setNotes(data);
    setLoadingNotes(false);
  }, [contactId, supabase, mark]);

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

    mark('custom', fieldsRes.error ?? valuesRes.error);
    if (fieldsRes.data) setCustomFields(fieldsRes.data);
    if (valuesRes.data) {
      const map: Record<string, string> = {};
      valuesRes.data.forEach((v) => {
        map[v.custom_field_id] = v.value ?? '';
      });
      setCustomValues(map);
    }
    setLoadingCustom(false);
  }, [contactId, supabase, mark]);

  const fetchDeals = useCallback(async () => {
    if (!contactId) return;
    setLoadingDeals(true);
    const { data, error } = await supabase
      .from('deals')
      .select('*, stage:pipeline_stages(*)')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });
    mark('deals', error);
    setDeals((data ?? []) as Deal[]);
    setLoadingDeals(false);
  }, [contactId, supabase, mark]);

  useEffect(() => {
    if (open && contactId) {
      fetchContact();
      fetchTags();
      fetchNotes();
      fetchCustomFields();
      fetchDeals();
    }
  }, [open, contactId, fetchContact, fetchTags, fetchNotes, fetchCustomFields, fetchDeals]);

  async function copyPhone() {
    if (!contact?.phone) return;
    await navigator.clipboard.writeText(contact.phone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  }

  async function saveDetails() {
    if (!contactId || !contact) return;
    const problem = phoneProblem(editPhone, contact.phone);
    setPhoneError(problem);
    if (problem) {
      phoneInput.current?.focus();
      return;
    }

    setSavingDetails(true);
    const phone = cleanPhone(editPhone);
    const { error } = await supabase
      .from('contacts')
      .update({
        name: editName.trim() || null,
        ...(phone === cleanPhone(contact.phone) ? {} : { phone }),
        email: editEmail.trim() || null,
        company: editCompany.trim() || null,
        source: editSource,
        updated_at: new Date().toISOString(),
      })
      .eq('id', contactId);

    if (isUniqueViolation(error)) {
      setPhoneError('phoneTaken');
      phoneInput.current?.focus();
    } else if (error) {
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
      console.error('Failed to change the contact tags:', error);
      toast.error(t('toastUpdateFailed'));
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
      const entries = Object.entries(customValues);
      const rows = entries
        .filter(([, val]) => val.trim())
        .map(([fieldId, val]) => ({
          contact_id: contactId,
          custom_field_id: fieldId,
          value: val.trim(),
        }));
      const emptied = entries.filter(([, val]) => !val.trim()).map(([fieldId]) => fieldId);

      // Saved before anything is removed: a failure never loses a value.
      if (rows.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .upsert(rows, { onConflict: 'contact_id,custom_field_id' });
        if (error) throw error;
      }
      if (emptied.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .delete()
          .eq('contact_id', contactId)
          .in('custom_field_id', emptied);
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
        const reason = failureText(sendRefusal(refusalCode(res.status, payload), payload?.error)) ?? tErrors('unknown');
        toast.error(t('toastTemplateFailed', { reason }));
        return;
      }

      toast.success(t('toastTemplateSent', { name: template.name }));
    } catch (err) {
      console.error('Failed to send the template:', err);
      toast.error(t('toastTemplateFailed', { reason: t('networkError') }));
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
        className="bg-popover border-border text-popover-foreground w-full p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        {failed.contact && !loading ? (
          <div className="flex h-full flex-col justify-center p-4">
            <SheetTitle className="sr-only">{t('contactDetailsDesc')}</SheetTitle>
            <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={fetchContact} />
          </div>
        ) : loading || !contact ? (
          <div className="flex items-center justify-center h-full">
            <SheetTitle className="sr-only">{t('contactDetailsDesc')}</SheetTitle>
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="flex flex-col h-full">
            {/* Header */}
            <SheetHeader className="p-4 border-b border-border/50">
              <div className="flex items-center gap-3">
                <Avatar className="size-12 bg-muted border border-border">
                  <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
                    {getInitials(contact.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <SheetTitle className="text-popover-foreground truncate">
                    {contact.name || t('unnamed')}
                  </SheetTitle>
                  <SheetDescription className="text-muted-foreground text-xs mt-0.5">
                    {t('contactDetailsDesc')}
                  </SheetDescription>
                  <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                    {contact.phone ? (
                      <button
                        type="button"
                        onClick={copyPhone}
                        aria-label={t('copyPhone', { phone: contact.phone })}
                        className="flex min-h-6 items-center gap-1 hover:text-primary transition-colors cursor-pointer pointer-coarse:min-h-11"
                      >
                        <Phone className="size-3" />
                        {contact.phone}
                        {copiedPhone ? (
                          <Check className="size-3 text-primary" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                      </button>
                    ) : (
                      <span className="flex items-center gap-1">
                        <Phone className="size-3" />
                        {t('noPhone')}
                      </span>
                    )}
                    {contact.email && (
                      <span className="flex min-w-0 items-center gap-1">
                        <Mail className="size-3 shrink-0" />
                        <span className="min-w-0 wrap-anywhere">{contact.email}</span>
                      </span>
                    )}
                    {contact.company && (
                      <span className="flex min-w-0 items-center gap-1">
                        <Building2 className="size-3 shrink-0" />
                        <span className="min-w-0 wrap-anywhere">{contact.company}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {conversationId && (
                  <Link href={`/inbox/${conversationId}`} className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                    <MessageSquare className="size-4" />
                    {t('openChat')}
                  </Link>
                )}
                <Button
                  size="sm"
                  onClick={() => setTemplatePickerOpen(true)}
                  disabled={sendingTemplate || !sendTarget(contact)}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  {sendingTemplate ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <LayoutTemplate className="size-4" />
                  )}
                  {t('sendTemplateBtn')}
                </Button>
              </div>
            </SheetHeader>

            {/* Tabs */}
            <Tabs defaultValue="details" className="flex-1 flex flex-col min-h-0">
              {/* Scrolls when the names do not fit, so none is out of reach. */}
              <div className="mx-4 mt-3 shrink-0 overflow-x-auto rounded-lg">
              <TabsList className="min-w-full justify-start bg-muted/50">
                <TabsTrigger
                  value="details"
                  className={TAB}
                >
                  {t('tabs.details')}
                </TabsTrigger>
                <TabsTrigger
                  value="tags"
                  className={TAB}
                >
                  {t('tabs.tags')}
                </TabsTrigger>
                <TabsTrigger
                  value="notes"
                  className={TAB}
                >
                  {t('tabs.notes')}
                </TabsTrigger>
                <TabsTrigger
                  value="custom"
                  className={TAB}
                >
                  {t('tabs.custom')}
                </TabsTrigger>
                <TabsTrigger
                  value="deals"
                  className={TAB}
                >
                  {t('tabs.deals')}
                </TabsTrigger>
              </TabsList>
              </div>

              {/* Details Tab */}
              <TabsContent value="details" className="flex-1 overflow-y-auto px-4 py-3">
                <div className="space-y-3">
                  <ContactOptOut key={contact.id} contactId={contact.id} canEdit={can('contacts.write')} />
                  <Field label={t('name')} labelClassName={FIELD_LABEL}>
                    {(control) => (
                      <Input
                        {...control}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="bg-muted text-sm text-foreground"
                      />
                    )}
                  </Field>
                  <Field
                    label={<>{t('phone')} {contact.phone && <span aria-hidden className="text-destructive">*</span>}</>}
                    labelClassName={FIELD_LABEL}
                    hint={contact.phone ? undefined : t('phoneMissingHint')}
                    error={phoneError ? t(phoneError) : undefined}
                    required={Boolean(contact.phone)}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        ref={phoneInput}
                        type="tel"
                        value={editPhone}
                        onChange={(e) => {
                          setEditPhone(e.target.value);
                          setPhoneError(null);
                        }}
                        className="bg-muted text-sm text-foreground"
                      />
                    )}
                  </Field>
                  <Field label={t('email')} labelClassName={FIELD_LABEL}>
                    {(control) => (
                      <Input
                        {...control}
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        className="bg-muted text-sm text-foreground"
                      />
                    )}
                  </Field>
                  <Field label={t('company')} labelClassName={FIELD_LABEL}>
                    {(control) => (
                      <Input
                        {...control}
                        value={editCompany}
                        onChange={(e) => setEditCompany(e.target.value)}
                        className="bg-muted text-sm text-foreground"
                      />
                    )}
                  </Field>
                  <div className="space-y-1.5">
                    <Field label={t('source.label')} labelClassName={FIELD_LABEL}>
                      {(control) => (
                        <select
                          {...control}
                          value={editSource}
                          onChange={(e) => setEditSource(e.target.value)}
                          className="h-8 w-full rounded-lg border border-input bg-muted px-2.5 text-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 pointer-coarse:min-h-11"
                        >
                          {SOURCE_PICKER_ORDER.map((s) => (
                            <option key={s} value={s}>
                              {t(`source.options.${s}`)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    {/* Make it obvious the value came from the ad click and
                        wasn't picked by a teammate — otherwise an agent may
                        "correct" a correct attribution. */}
                    {AUTO_DETECTED_SOURCES.has(toContactSource(contact.source)) && (
                      <p className="text-xs text-muted-foreground">
                        {contact.source_meta?.headline
                          ? t('source.detectedFrom', {
                              headline: contact.source_meta.headline,
                            })
                          : t('source.detected')}
                      </p>
                    )}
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
                  {failed.tags ? (
                    <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={fetchTags} />
                  ) : allTags.length === 0 ? (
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
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleTag(tag.id)}
                            disabled={savingTags}
                            className={`inline-flex min-h-6 pointer-coarse:min-h-11 items-center rounded-full px-3 py-1 text-xs font-medium transition-all cursor-pointer ${
                              selected
                                ? 'ring-2 ring-primary ring-offset-1 ring-offset-border'
                                : 'hover:ring-1 hover:ring-border'
                            }`}
                            style={tagStyle(tag.color)}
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
                    aria-label={t('notesTab.placeholder')}
                    className="bg-muted text-foreground placeholder:text-muted-foreground min-h-[60px] text-sm resize-none"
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
                  {aiSummary && <AiSummaryNoteCard note={aiSummary} />}
                  {contactId && <CommercialMemory key={contactId} contactId={contactId} />}
                  {failed.notes && !loadingNotes ? (
                    <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={fetchNotes} />
                  ) : loadingNotes || (notes.length === 0 && loadingAiSummary) ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="size-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : notes.length === 0 && !aiSummary ? (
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
                          <p className="text-sm text-muted-foreground min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">
                            {note.note_text}
                          </p>
                          <IconButton
                            label={t('deleteNote', { note: note.note_text.slice(0, 40) })}
                            size="icon-xs"
                            onClick={() => deleteNote(note.id)}
                            className="text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100 pointer-coarse:opacity-100"
                          >
                            <Trash2 className="size-3.5" />
                          </IconButton>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1.5">
                          {format.dateTime(new Date(note.created_at), { dateStyle: 'medium', timeStyle: 'short' })}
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
                ) : failed.custom ? (
                  // Saving replaces every value, so never from an empty form.
                  <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={fetchCustomFields} />
                ) : customFields.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    {t('noCustomFields')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {customFields.map((field) => (
                      <Field
                        key={field.id}
                        label={field.field_name}
                        labelClassName="text-xs text-muted-foreground capitalize wrap-anywhere"
                      >
                        {(control) => (
                          <Input
                            {...control}
                            value={customValues[field.id] ?? ''}
                            onChange={(e) =>
                              setCustomValues((prev) => ({
                                ...prev,
                                [field.id]: e.target.value,
                              }))
                            }
                            placeholder={t('enterCustomField', { name: field.field_name })}
                            className="bg-muted text-sm text-foreground"
                          />
                        )}
                      </Field>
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
                ) : failed.deals ? (
                  <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={fetchDeals} />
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
                          <p className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">
                            {deal.title}
                          </p>
                          {deal.stage && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                              style={tagStyle(deal.stage.color)}
                            >
                              {deal.stage.name}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                          <span>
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
                                  : 'text-destructive'
                              }
                            >
                              {deal.status === 'won' ? t('dealsTab.won') : t('dealsTab.lost')}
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
