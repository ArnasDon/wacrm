'use client';

import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag } from '@/types';
import {
  cleanPhone,
  findExistingContact,
  isExactMatch,
  isUniqueViolation,
  phoneProblem,
  type ExistingContact,
} from '@/lib/contacts/dedupe';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Loader2, AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface ContactFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact?: Contact | null;
  contactTags?: ContactTag[];
  onSaved: () => void;
  /** Open an existing contact's detail view — used by the duplicate
   *  notice to jump to the contact that already owns this number. */
  onViewExisting?: (contactId: string) => void;
}

export function ContactForm({
  open,
  onOpenChange,
  contact,
  contactTags = [],
  onSaved,
  onViewExisting,
}: ContactFormProps) {
  const t = useTranslations('Contacts.form');
  const supabase = createClient();
  const { accountId } = useAuth();
  const isEdit = !!contact;
  // Someone who wrote without showing their number: it can stay empty.
  const phoneOptional = isEdit && !contact.phone;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{
    phone?: 'phoneRequired' | 'phoneInvalid' | null;
    email?: 'emailInvalid' | null;
  }>({});

  // Duplicate-phone detection for NEW contacts. `exact` (same digits)
  // hard-blocks the save; a fuzzy trunk-variant match only warns. The
  // DB unique index (migration 022) is the real backstop — this is the
  // friendly heads-up before we get there.
  const [dupMatch, setDupMatch] = useState<
    { contact: ExistingContact; exact: boolean } | null
  >(null);

  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);

  useEffect(() => {
    if (open) {
      setName(contact?.name ?? '');
      setPhone(contact?.phone ?? '');
      setEmail(contact?.email ?? '');
      setCompany(contact?.company ?? '');
      setSelectedTagIds(contactTags.map((ct) => ct.tag_id));
      setDupMatch(null);
      setErrors({});
      fetchTags();
    }
  }, [open, contact]);

  // Look up an existing contact with this number (new contacts only).
  // Runs on blur so we don't query on every keystroke.
  async function checkDuplicate() {
    const value = cleanPhone(phone);
    if (!value) {
      setDupMatch(null);
      return;
    }
    const problem = phoneProblem(phone, contact?.phone);
    setErrors((prev) => ({ ...prev, phone: problem }));
    if (problem || isEdit || !accountId) return;
    const existing = await findExistingContact(supabase, accountId, value);
    setDupMatch(
      existing
        ? { contact: existing, exact: isExactMatch(existing, value) }
        : null,
    );
  }

  async function fetchTags() {
    setLoadingTags(true);
    const { data } = await supabase
      .from('tags')
      .select('*')
      .order('name');
    if (data) setTags(data);
    setLoadingTags(false);
  }

  function toggleTag(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const form = e.currentTarget;
    const focusField = (field: 'phone' | 'email') =>
      (form.elements.namedItem(field) as HTMLElement | null)?.focus();
    const phoneError = phoneProblem(phone, contact?.phone);
    const emailError = form.querySelector<HTMLInputElement>('input[type=email]')?.validity.typeMismatch
      ? 'emailInvalid' as const
      : null;
    setErrors({ phone: phoneError, email: emailError });
    // Hard-block an exact duplicate (the DB unique index is the real
    // backstop; this avoids a round-trip).
    if (phoneError || dupMatch?.exact) return focusField('phone');
    if (emailError) return focusField('email');

    setSaving(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user || !accountId) throw new Error('No session or account');

      let contactId = contact?.id;
      const newPhone = cleanPhone(phone);

      if (isEdit && contactId) {
        const { error } = await supabase
          .from('contacts')
          .update({
            name: name.trim() || null,
            ...(newPhone === cleanPhone(contact.phone) ? {} : { phone: newPhone }),
            email: email.trim() || null,
            company: company.trim() || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', contactId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('contacts')
          .insert({
            user_id: user.id,
            account_id: accountId,
            name: name.trim() || null,
            phone: newPhone,
            email: email.trim() || null,
            company: company.trim() || null,
          })
          .select('id')
          .single();
        if (error) throw error;
        contactId = data.id;
      }

      // Sync tags
      if (contactId) {
        const existingTagIds = new Set(contactTags.map((tag) => tag.tag_id));
        const desiredTagIds = new Set(selectedTagIds);
        const toRemove = [...existingTagIds].filter((id) => !desiredTagIds.has(id));
        const toAdd = [...desiredTagIds].filter((id) => !existingTagIds.has(id));

        for (const tagId of toRemove) {
          await deleteContactTag(contactId, tagId);
        }
        for (const tagId of toAdd) {
          await addContactTag(contactId, tagId);
        }
      }

      toast.success(isEdit ? t('toastSuccessEdit') : t('toastSuccessAdd'));
      onOpenChange(false);
      onSaved();
    } catch (err: unknown) {
      // The unique index (migration 022) rejects a duplicate phone that
      // slipped past the on-blur check (race, or a format that
      // normalizes equal). Surface it as the friendly duplicate notice
      // and, for new contacts, point the user at the existing record.
      if (isUniqueViolation(err)) {
        toast.error(t('toastConflict'));
        if (accountId) {
          const existing = await findExistingContact(supabase, accountId, phone);
          if (existing && existing.id !== contact?.id) setDupMatch({ contact: existing, exact: true });
        }
        return;
      }
      console.error('Failed to save the contact:', err);
      toast.error(t('toastError'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-popover-foreground">
            {isEdit ? t('editTitle') : t('addTitle')}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {isEdit
              ? t('editDesc')
              : t('addDesc')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <Field label={t('nameLabel')} labelClassName="text-muted-foreground">
            {(control) => (
              <Input
                {...control}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('namePlaceholder')}
                className="bg-muted text-foreground"
              />
            )}
          </Field>

          <div className="space-y-2">
            <Field
              label={<>{t('phoneLabel')} {!phoneOptional && <span aria-hidden className="text-destructive">*</span>}</>}
              labelClassName="text-muted-foreground"
              hint={phoneOptional ? t('phoneMissingHint') : t('phoneHint')}
              error={errors.phone ? t(errors.phone) : dupMatch?.exact ? t('dupExact') : undefined}
              required={!phoneOptional}
            >
              {(control) => (
                <Input
                  {...control}
                  name="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    if (dupMatch) setDupMatch(null);
                    if (errors.phone) setErrors((prev) => ({ ...prev, phone: null }));
                  }}
                  onBlur={checkDuplicate}
                  placeholder={t('phonePlaceholder')}
                  className="bg-muted text-foreground"
                />
              )}
            </Field>
            {dupMatch && (
              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                {!dupMatch.exact && (
                  <p role="status" className="flex items-center gap-1.5 text-warning">
                    <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
                    {t('dupSimilar')}
                  </p>
                )}
                {onViewExisting && (
                  <button
                    type="button"
                    onClick={() => onViewExisting(dupMatch.contact.id)}
                    className="min-h-6 font-medium wrap-anywhere underline underline-offset-2 hover:no-underline pointer-coarse:min-h-11"
                  >
                    {t('viewExisting', { name: dupMatch.contact.name || dupMatch.contact.phone })}
                  </button>
                )}
              </div>
            )}
          </div>

          <Field
            label={t('emailLabel')}
            labelClassName="text-muted-foreground"
            error={errors.email ? t(errors.email) : undefined}
          >
            {(control) => (
              <Input
                {...control}
                name="email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errors.email) setErrors((prev) => ({ ...prev, email: null }));
                }}
                placeholder={t('emailPlaceholder')}
                className="bg-muted text-foreground"
              />
            )}
          </Field>

          <Field label={t('companyLabel')} labelClassName="text-muted-foreground">
            {(control) => (
              <Input
                {...control}
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder={t('companyPlaceholder')}
                className="bg-muted text-foreground"
              />
            )}
          </Field>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-muted-foreground">{t('tagsLabel')}</legend>
            {loadingTags ? (
              <div className="flex items-center gap-2 text-muted-foreground text-sm">
                <Loader2 className="size-3 animate-spin" />
                {t('loadingTags')}
              </div>
            ) : tags.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t('noTagsAvailable')}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => {
                  const selected = selectedTagIds.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleTag(tag.id)}
                      className={`inline-flex min-h-6 pointer-coarse:min-h-11 items-center rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'ring-2 ring-primary ring-offset-1 ring-offset-border'
                          : 'opacity-60 hover:opacity-100'
                      }`}
                      style={{
                        backgroundColor: tag.color + '20',
                        color: tag.color,
                        borderColor: tag.color,
                      }}
                    >
                      {tag.name}
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>

          <DialogFooter className="bg-popover border-border">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={saving || !!dupMatch?.exact}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {saving && <Loader2 className="size-4 animate-spin" />}
              {isEdit ? t('update') : t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
