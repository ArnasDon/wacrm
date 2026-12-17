'use client';

import { useRememberedState } from '@/hooks/use-remembered-state';
import { RequireWorkspacePermission } from '@/components/auth/require-workspace-permission';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { downloadBlob } from '@/lib/export/csv';
import type { Contact, Tag, ContactTag } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { IconButton } from '@/components/ui/icon-button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Search,
  Plus,
  Upload,
  Download,
  MoreHorizontal,
  Pencil,
  Trash2,
  Loader2,
  Users,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Filter,
  X,
} from 'lucide-react';
import { LoadError } from '@/components/dashboard/load-error';
import { ContactForm } from '@/components/contacts/contact-form';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { ImportModal } from '@/components/contacts/import-modal';
import { CustomFieldsManager } from '@/components/contacts/custom-fields-manager';
import { useCan } from '@/hooks/use-can';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { cn } from '@/lib/utils';
import { GatedButton } from '@/components/ui/gated-button';
import { useLocale, useTranslations } from 'next-intl';
import { contactSearchFilter, escapeLike } from './contact-search';
import { DeleteContactsDialog } from './delete-contacts-dialog';
import { MobileContactList } from './mobile-contact-list';
import { SOURCE_PICKER_ORDER } from '@/lib/attribution/sources';

const PAGE_SIZE = 25;
/** Pause in typing before searching. */
const SEARCH_DELAY_MS = 300;

/** Tags travel as ids: their names load apart and must not repeat this query. */
interface ContactRow extends Contact {
  tagIds: string[];
}

export default function ContactsPage() {
  return (
    <RequireWorkspacePermission permission="contacts.read">
      <ContactsContent />
    </RequireWorkspacePermission>
  );
}

function ContactsContent() {
  const t = useTranslations('Contacts.page');
  // Source labels live under the contact detail namespace so the picker
  // and the filter can't drift apart.
  const locale = useLocale();
  const formatDate = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }), [locale]);
  const tSources = useTranslations('Contacts.detailView.source.options');
  const supabase = createClient();
  const { can } = useWorkspacePermissions();
  const canEdit = can('contacts.write');
  const canEditSettings = useCan('edit-settings') && canEdit;

  const [contacts, setContacts, known] = useRememberedState<ContactRow[]>('contacts.rows', []);
  // Nothing to show yet. Later fetches replace the rows when they arrive.
  const [loading, setLoading] = useState(!known);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useRememberedState('contacts.search', '');
  // What the list is actually searching for: `search`, once typing stops.
  const [term, setTerm] = useState(search.trim());
  const [page, setPage] = useRememberedState('contacts.page', 0);
  const [totalCount, setTotalCount] = useRememberedState('contacts.total', 0);
  // Tag filter — contacts shown must have ANY of these tags (OR).
  const [selectedTagIds, setSelectedTagIds] = useRememberedState<string[]>('contacts.tagFilter', []);
  const [sourceFilter, setSourceFilter] = useRememberedState('contacts.source', '');

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null);

  // Bulk selection (page-scoped — only the loaded rows are selectable)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const deletion = useMemo(() => {
    const ids = deleteTarget ? [deleteTarget.id] : bulkDeleteOpen ? [...selected] : [];
    if (ids.length === 0) return null;
    const first = deleteTarget ?? contacts.find((contact) => contact.id === ids[0]);
    return { ids, name: first?.name || first?.phone || t('unnamed') };
  }, [deleteTarget, bulkDeleteOpen, selected, contacts, t]);

  // All tags for display
  const [tagsMap, setTagsMap] = useRememberedState<Record<string, Tag>>('contacts.tags', {});

  // Each fetchContacts run cancels the one before, so a slower earlier
  // request can neither keep working nor render stale rows.
  const request = useRef<AbortController | null>(null);
  const hasRows = useRef(known);
  useEffect(() => {
    hasRows.current = contacts.length > 0;
  }, [contacts]);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*');
    if (data) {
      const map: Record<string, Tag> = {};
      data.forEach((t) => (map[t.id] = t));
      setTagsMap(map);
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      setSelectedTagIds((prev) => {
        const pruned = prev.filter((id) => map[id]);
        return pruned.length === prev.length ? prev : pruned;
      });
    }
  }, [supabase, setSelectedTagIds, setTagsMap]);

  const fetchContacts = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    if (!hasRows.current) setLoading(true);
    // The visible rows are about to change — drop any selection that
    // referred to the old page/search results so the bulk bar can't
    // act on rows the user can no longer see.
    setSelected(new Set());

    const fail = (error: unknown) => {
      console.error('Failed to load contacts:', error);
      setFailed(true);
      setLoading(false);
    };

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let contactRows: Contact[];
    let count: number;

    if (selectedTagIds.length > 0) {
      // Tag filter active — resolve it server-side (join + distinct +
      // windowed total count + pagination) so a tag covering many
      // contacts can't silently truncate the result or overflow an IN
      // clause. See migration 025_filter_contacts_by_tags.
      const { data, error } = await supabase.rpc('filter_contacts_by_tags', {
        p_tag_ids: selectedTagIds,
        p_search: term ? escapeLike(term) : null,
        p_limit: PAGE_SIZE,
        p_offset: from,
        // Narrowed inside the RPC, not here: filtering the returned
        // page client-side would drop rows from the current page while
        // still reporting the unfiltered total (migration 037).
        p_source: sourceFilter || null,
      }).abortSignal(signal);
      if (signal.aborted) return; // superseded by a newer fetch
      if (error) return fail(error);
      const rows = (data ?? []) as { contact: Contact; total_count: number }[];
      contactRows = rows.map((r) => r.contact);
      count = rows.length > 0 ? Number(rows[0].total_count) : 0;
    } else {
      let query = supabase
        .from('contacts')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to)
        .abortSignal(signal);

      if (term) query = query.or(contactSearchFilter(term));
      if (sourceFilter) query = query.eq('source', sourceFilter);

      const { data, count: exactCount, error } = await query;
      if (signal.aborted) return; // superseded by a newer fetch
      if (error) return fail(error);
      contactRows = data ?? [];
      count = exactCount ?? 0;
    }

    const tagsByContact: Record<string, string[]> = {};
    if (contactRows.length > 0) {
      const { data: contactTags, error } = await supabase
        .from('contact_tags')
        .select('contact_id, tag_id')
        .in('contact_id', contactRows.map((c) => c.id))
        .abortSignal(signal);
      if (signal.aborted) return; // superseded by a newer fetch
      if (error) return fail(error);
      contactTags?.forEach((ct) => {
        (tagsByContact[ct.contact_id] ??= []).push(ct.tag_id);
      });
    }

    setFailed(false);
    setTotalCount(count);
    // The old rows stayed selectable while this loaded.
    setSelected(new Set());
    setContacts(contactRows.map((c) => ({ ...c, tagIds: tagsByContact[c.id] ?? [] })));
    setLoading(false);
  }, [supabase, page, term, selectedTagIds, sourceFilter, setContacts, setTotalCount]);

  useEffect(() => {
    const next = search.trim();
    if (next === term) return;
    const timer = setTimeout(() => {
      setTerm(next);
      // The result set shrinks/grows, so page N may no longer be valid.
      setPage(0);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, term, setPage]);

  // Load-once-on-mount-ish data fetches. Each setter inside runs
  // inside an async promise completion (Supabase await), not
  // synchronously in the effect body, so the cascade the lint rule
  // warns about doesn't apply here.
  useEffect(() => {
    fetchTags();
  }, [fetchTags]);

  useEffect(() => {
    fetchContacts();
    return () => request.current?.abort();
  }, [fetchContacts]);

  function openAddForm() {
    setEditContact(null);
    setEditContactTags([]);
    setFormOpen(true);
  }

  async function openEditForm(contact: Contact) {
    const { data } = await supabase
      .from('contact_tags')
      .select('*')
      .eq('contact_id', contact.id);
    setEditContact(contact);
    setEditContactTags(data ?? []);
    setFormOpen(true);
  }

  function openDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  const allOnPageSelected =
    contacts.length > 0 && contacts.every((c) => selected.has(c.id));
  const someOnPageSelected = contacts.some((c) => selected.has(c.id));

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        contacts.forEach((c) => next.delete(c.id));
      } else {
        contacts.forEach((c) => next.add(c.id));
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const hasNext = page < totalPages - 1;
  const hasPrev = page > 0;

  // Tag filter helpers. Every change resets to page 0 — the result set
  // shrinks/grows so page N may no longer be valid (mirrors the search box).
  const allTags = Object.values(tagsMap).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const hasActiveFilters =
    term.length > 0 || selectedTagIds.length > 0 || sourceFilter !== '';

  function toggleTagFilter(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
    setPage(0);
  }

  function clearTagFilters() {
    setSelectedTagIds([]);
    setPage(0);
  }

  return (
    <div className="space-y-6 max-lg:space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground max-lg:hidden">{t('title')}</h1>
          <p className="text-sm text-muted-foreground mt-1 max-lg:mt-0 max-lg:text-xs">
            {totalCount > 0 ? t('subtitle', { count: totalCount }) : t('subtitleZero')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-lg:flex-row-reverse max-lg:justify-end">
          {canEditSettings && (
            <Button
              variant="outline"
              onClick={() => setCustomFieldsOpen(true)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              <SlidersHorizontal className="size-4" />
              {t('customFieldsBtn')}
            </Button>
          )}
          <GatedButton
            variant="outline"
            canAct={canEdit}
            gateReason="add or import contacts"
            onClick={() => setImportOpen(true)}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            <Upload className="size-4" />
            {t('importBtn')}
          </GatedButton>
          {can('contacts.export') && (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  const res = await fetch('/api/contacts/export');
                  if (!res.ok) {
                    toast.error(t('exportError'));
                    return;
                  }
                  downloadBlob('contacts-export.csv', await res.blob());
                } catch {
                  toast.error(t('exportError'));
                }
              }}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              <Download className="size-4" />
              {t('exportBtn')}
            </Button>
          )}
          <GatedButton
            canAct={canEdit}
            gateReason="add or import contacts"
            onClick={openAddForm}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Plus className="size-4" />
            {t('addContactBtn')}
          </GatedButton>
        </div>
      </div>

      {/* Search + tag filter */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              className="pl-8 bg-card text-foreground"
            />
          </div>

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className="border-border text-muted-foreground hover:bg-muted shrink-0"
                />
              }
            >
              <Filter className="size-4" />
              {t('filterByTags')}
              {selectedTagIds.length > 0 && (
                <span className="ml-1 inline-flex items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                  {selectedTagIds.length}
                </span>
              )}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              <div className="flex items-center justify-between px-3 py-2 border-b border-border">
                <span className="text-sm font-medium text-popover-foreground">
                  {t('filterByTags')}
                </span>
                {selectedTagIds.length > 0 && (
                  <button
                    type="button"
                    onClick={clearTagFilters}
                    className="min-h-6 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
                  >
                    {t('clearAll')}
                  </button>
                )}
              </div>
              {allTags.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground text-center">
                  {t('noTagsYet')}
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto py-1">
                  {allTags.map((tag) => (
                    <label
                      key={tag.id}
                      className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-muted/50 pointer-coarse:min-h-11"
                    >
                      <Checkbox
                        checked={selectedTagIds.includes(tag.id)}
                        onCheckedChange={() => toggleTagFilter(tag.id)}
                        aria-label={tag.name}
                      />
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span className="text-sm text-popover-foreground truncate">
                        {tag.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>

          {/* Lead source. A plain select rather than a multi-select: the
              useful question is "show me the leads from X", and one
              source per contact makes OR-ing them pointless. */}
          <select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              // The result set changes size, so page N may no longer be
              // valid (mirrors the search box and the tag filter).
              setPage(0);
            }}
            aria-label={t('filterBySource')}
            className="h-8 shrink-0 rounded-lg border border-input bg-card px-2.5 text-sm text-muted-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 pointer-coarse:min-h-11"
          >
            <option value="">{t('allSources')}</option>
            {SOURCE_PICKER_ORDER.map((s) => (
              <option key={s} value={s}>
                {tSources(s)}
              </option>
            ))}
          </select>
        </div>

        {/* Active tag-filter chips */}
        {selectedTagIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTagIds.map((id) => {
              const tag = tagsMap[id];
              if (!tag) return null;
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: tag.color + '20',
                    color: tag.color,
                  }}
                >
                  {tag.name}
                  <button
                    type="button"
                    onClick={() => toggleTagFilter(id)}
                    aria-label={t('removeTagFilter', { name: tag.name })}
                    className="grid size-6 place-items-center hover:opacity-70 pointer-coarse:size-11"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
            <button
              type="button"
              onClick={clearTagFilters}
              className="min-h-6 text-xs text-muted-foreground hover:text-foreground px-1 pointer-coarse:min-h-11"
            >
              {t('clearAll')}
            </button>
          </div>
        )}
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-4 py-2">
          <p className="text-sm text-foreground">
            {t('selectedCount', { count: selected.size })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelected(new Set())}
              className="text-muted-foreground hover:text-foreground"
            >
              {t('clearSelection')}
            </Button>
            <GatedButton
              variant="destructive"
              size="sm"
              canAct={canEdit}
              gateReason="delete contacts"
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              {t('deleteSelected')}
            </GatedButton>
          </div>
        </div>
      )}

      {failed && <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={fetchContacts} />}

      {!loading && contacts.length > 0 && (
        <div className="md:hidden">
          <MobileContactList
            contacts={contacts}
            canEdit={canEdit}
            canOpenChat={can('conversations.read')}
            selected={selected}
            onToggleSelect={toggleSelect}
            onOpenDetail={openDetail}
            onEdit={(contact) => void openEditForm(contact)}
            onDelete={setDeleteTarget}
          />
        </div>
      )}

      {/* Table. Phones use the list above; this still covers their loading
          and empty states. */}
      {(!failed || contacts.length > 0) && <div className={cn('rounded-lg border border-border overflow-hidden', !loading && contacts.length > 0 && 'max-md:hidden')}>
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={allOnPageSelected}
                  indeterminate={!allOnPageSelected && someOnPageSelected}
                  onCheckedChange={toggleSelectAll}
                  disabled={contacts.length === 0}
                  aria-label={t('selectAll')}
                />
              </TableHead>
              <TableHead className="text-muted-foreground">{t('tableColumns.name')}</TableHead>
              <TableHead className="text-muted-foreground">{t('tableColumns.phone')}</TableHead>
              <TableHead className="text-muted-foreground hidden md:table-cell">{t('tableColumns.email')}</TableHead>
              <TableHead className="text-muted-foreground hidden lg:table-cell">{t('tableColumns.company')}</TableHead>
              <TableHead className="text-muted-foreground hidden md:table-cell">{t('tableColumns.tags')}</TableHead>
              <TableHead className="text-muted-foreground hidden lg:table-cell">{t('tableColumns.createdAt')}</TableHead>
              <TableHead className="text-muted-foreground w-12"><span className="sr-only">{t('actionsColumn')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="border-border">
                <TableCell colSpan={8} className="text-center py-12">
                  <div className="motion-late flex flex-col items-center gap-2">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">{t('loading')}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : contacts.length === 0 ? (
              <TableRow className="border-border">
                <TableCell colSpan={8} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Users className="size-8 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">
                      {hasActiveFilters
                        ? t('noContactsMatch')
                        : t('noContactsYet')}
                    </p>
                    {!hasActiveFilters && (
                      <GatedButton
                        canAct={canEdit}
                        gateReason="add or import contacts"
                        variant="outline"
                        size="sm"
                        onClick={openAddForm}
                        className="mt-2 border-border text-muted-foreground hover:bg-muted"
                      >
                        <Plus className="size-3.5" />
                        {t('addFirstContact')}
                      </GatedButton>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              contacts.map((contact) => {
                const name = contact.name || contact.phone || t('unnamed');
                const tags = contact.tagIds.flatMap((id) => tagsMap[id] ?? []);
                return (
                <TableRow
                  key={contact.id}
                  className="border-border hover:bg-muted/50 cursor-pointer"
                  onClick={() => openDetail(contact.id)}
                >
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={selected.has(contact.id)}
                      onCheckedChange={() => toggleSelect(contact.id)}
                      aria-label={t('selectRow', { name })}
                    />
                  </TableCell>
                  <TableCell className="max-w-56 text-foreground font-medium">
                    {/* The row opens the record by mouse; this is the way in
                        for the keyboard, and where the focus comes back. */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetail(contact.id);
                      }}
                      title={contact.name || undefined}
                      className="block min-h-6 max-w-full cursor-pointer truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                    >
                      {contact.name || <span className="text-muted-foreground italic">{t('unnamed')}</span>}
                    </button>
                  </TableCell>
                  <TableCell className="text-muted-foreground font-mono text-xs">
                    {contact.phone || <span className="font-sans italic">{t('noPhone')}</span>}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-48 truncate md:table-cell text-sm" title={contact.email || undefined}>
                    {contact.email || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-40 truncate lg:table-cell text-sm" title={contact.company || undefined}>
                    {contact.company || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {tags.length > 0 ? (
                        tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag.id}
                            className="inline-block max-w-32 truncate rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: tag.color + '20',
                              color: tag.color,
                            }}
                          >
                            {tag.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                      {tags.length > 3 && (
                        <span className="text-[10px] text-muted-foreground">
                          +{tags.length - 3}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs hidden lg:table-cell">
                    {formatDate.format(new Date(contact.created_at))}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <IconButton
                            label={t('rowActions', { name })}
                            size="icon-sm"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(e) => e.stopPropagation()}
                          />
                        }
                      >
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="bg-popover border-border"
                      >
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditForm(contact);
                          }}
                          className="text-popover-foreground focus:bg-muted focus:text-foreground"
                        >
                          <Pencil className="size-4" />
                          {t('editAction')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator className="bg-border" />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(contact);
                          }}
                        >
                          <Trash2 className="size-4" />
                          {t('deleteAction')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            {t('showingPagination', {
              start: page * PAGE_SIZE + 1,
              end: Math.min((page + 1) * PAGE_SIZE, totalCount),
              total: totalCount
            })}
          </p>
          <div className="flex items-center gap-1">
            <IconButton
              label={t('previousPage')}
              variant="outline"
              size="icon-sm"
              disabled={!hasPrev}
              onClick={() => setPage((p) => p - 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </IconButton>
            <span className="text-xs text-muted-foreground px-2">
              {t('pageCount', { page: page + 1, total: totalPages })}
            </span>
            <IconButton
              label={t('nextPage')}
              variant="outline"
              size="icon-sm"
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </IconButton>
          </div>
        </div>
      )}

      {/* Contact Form Dialog */}
      <ContactForm
        open={formOpen}
        onOpenChange={setFormOpen}
        contact={editContact}
        contactTags={editContactTags}
        onSaved={() => {
          fetchContacts();
          fetchTags();
        }}
        onViewExisting={(id) => {
          setFormOpen(false);
          openDetail(id);
        }}
      />

      {/* Contact Detail Sheet */}
      <ContactDetailView
        open={detailOpen}
        onOpenChange={setDetailOpen}
        contactId={detailContactId}
        onUpdated={fetchContacts}
      />

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchContacts}
      />

      {/* Custom Fields Manager (admin+) */}
      {canEditSettings && (
        <CustomFieldsManager
          open={customFieldsOpen}
          onOpenChange={setCustomFieldsOpen}
        />
      )}

      <DeleteContactsDialog
        target={deletion}
        canReadChats={can('conversations.read')}
        onClose={() => {
          setDeleteTarget(null);
          setBulkDeleteOpen(false);
        }}
        onDeleted={fetchContacts}
      />
    </div>
  );
}
