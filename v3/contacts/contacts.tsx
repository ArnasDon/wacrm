"use client";

// src/v3/contacts/contacts.tsx — Contacts page, v3 look (design/perfchat-ui-v3/contacts.html).
// ALL logic below (queries, search, opt-out filter, tag filter, selection, bulk delete,
// opt-out toggle, CSV export, modals) is copied unchanged from the old
// src/app/(dashboard)/contacts/page.tsx. Only the markup/CSS (bottom part) is new.

import { useState, useEffect, useCallback, useMemo, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag } from '@/types';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Search, Plus, Upload, MoreHorizontal, Pencil, Trash2, Loader2,
  ChevronLeft, ChevronRight, ChevronDown, Mail, MessageSquare, Filter,
  ShieldOff, ShieldCheck, Send, Bot, UserPlus, Radio, Download,
  X, Users,
} from 'lucide-react';
import { ContactForm } from '@/components/contacts/contact-form';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { ImportModal } from '@/components/contacts/import-modal';
import { buildOptInFields, CONSENT_ATTESTATION_LABEL } from '@/lib/optin/consent';
import { syncConsentTag } from '@/lib/optin/consent-tags';
import { useBusiness } from '@/hooks/use-business';
import { PageHead } from '@/components/ui/page-head';
import '@/v3/shared/shared-v3.css';
import './contacts.css';

interface ContactWithTags extends Contact {
  tags?: Tag[];
  opted_out_at?: string | null;
  opt_out_keyword?: string | null;
}
type OptOutFilter = 'all' | 'active' | 'opted_out';

/** Compact shortcut chips shown under the tiles. */
const NEXT_ACTIONS = [
  { href: '/broadcasts/new', icon: Send, label: 'Broadcast campaign' },
  { href: '/agents', icon: Bot, label: 'AI Agent' },
  { href: '/ads', icon: Radio, label: 'WhatsApp Ads' },
  { href: '/leads', icon: UserPlus, label: 'Capture leads' },
] as const;

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function ContactsV3() {
  const supabase = createClient();
  const { businessId, loading: businessLoading } = useBusiness();

  const [contacts, setContacts] = useState<ContactWithTags[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [optedOutCount, setOptedOutCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(25);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [optOutFilter, setOptOutFilter] = useState<OptOutFilter>('active');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [tagsMap, setTagsMap] = useState<Record<string, Tag>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editContact, setEditContact] = useState<ContactWithTags | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ContactWithTags | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [optInOpen, setOptInOpen] = useState(false);
  const [optInTick, setOptInTick] = useState(false);
  const [optInBusy, setOptInBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [togglingOptOut, setTogglingOptOut] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Debounce search so typing doesn't fire a query per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*').order('name');
    const tags = (data ?? []) as Tag[];
    setAllTags(tags);
    const map: Record<string, Tag> = {};
    tags.forEach((t) => { map[t.id] = t; });
    setTagsMap(map);
  }, [supabase]);

  const fetchContacts = useCallback(async () => {
    setLoading(true);

    // Wait for the business rather than listing the account's contacts
    // and correcting a moment later. On a paginated list the correction
    // also resets the page count under the reader.
    if (businessLoading) return;
    if (!businessId) { setContacts([]); setTotalCount(0); setLoading(false); return; }

    let query = supabase
      .from('contacts')
      .select('*, contact_tags(tag_id)', { count: 'exact' })
      .eq('business_id', businessId)
      // Website widget visitors are stored as contacts too (there's
      // nowhere else to attach their conversation to), with a phone
      // starting "web_" because there is no real number yet. They
      // already have a home — Website Leads and the inbox thread —
      // so they don't belong in the real, message-able contact list.
      .not('phone', 'ilike', 'web%')
      .order('created_at', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1);

    if (debouncedSearch.trim()) {
      const term = debouncedSearch.replace(/[%,]/g, '');
      query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%,email.ilike.%${term}%`);
    }

    if (optOutFilter === 'active') query = query.is('opted_out_at', null);
    else if (optOutFilter === 'opted_out') query = query.not('opted_out_at', 'is', null);

    const { data, count, error } = await query;
    if (error) { toast.error(error.message); setLoading(false); return; }

    const { count: ooCount } = await supabase
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .not('phone', 'ilike', 'web%')
      .not('opted_out_at', 'is', null);
    setOptedOutCount(ooCount ?? 0);

    setContacts((data ?? []).map((c) => ({
      ...c,
      tags: ((c.contact_tags as { tag_id: string }[]) ?? [])
        .map((ct) => tagsMap[ct.tag_id])
        .filter(Boolean),
    })));
    setTotalCount(count ?? 0);
    setLoading(false);
  }, [supabase, page, pageSize, debouncedSearch, optOutFilter, tagsMap, businessId, businessLoading]);

  useEffect(() => { fetchTags(); }, [fetchTags]);
  useEffect(() => { fetchContacts(); }, [fetchContacts]);

  const displayContacts = useMemo(
    () => (tagFilter ? contacts.filter((c) => c.tags?.some((t) => t.id === tagFilter)) : contacts),
    [contacts, tagFilter],
  );

  const allOnPageSelected =
    displayContacts.length > 0 && displayContacts.every((c) => selectedIds.has(c.id));

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) displayContacts.forEach((c) => next.delete(c.id));
      else displayContacts.forEach((c) => next.add(c.id));
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function toggleOptOut(contact: ContactWithTags) {
    const action = contact.opted_out_at ? 'opt_in' : 'opt_out';
    setTogglingOptOut(contact.id);
    try {
      const res = await fetch('/api/contacts/opt-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contact.id, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(
        action === 'opt_out'
          ? `${contact.name ?? contact.phone} opted out`
          : `${contact.name ?? contact.phone} re-subscribed`,
      );
      fetchContacts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update opt-out status');
    } finally {
      setTogglingOptOut(null);
    }
  }

  function openAddForm() {
    setEditContact(null); setEditContactTags([]); setFormOpen(true);
  }

  async function openEditForm(contact: ContactWithTags) {
    const { data: ct } = await supabase
      .from('contact_tags').select('*').eq('contact_id', contact.id);
    setEditContact(contact); setEditContactTags(ct ?? []); setFormOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from('contacts').delete().eq('id', deleteTarget.id);
    setDeleting(false);
    if (error) { toast.error('Failed to delete contact'); return; }
    toast.success('Contact deleted');
    setDeleteTarget(null);
    fetchContacts();
  }

  async function handleBulkDelete() {
    setDeleting(true);
    const ids = [...selectedIds];
    const { error } = await supabase.from('contacts').delete().in('id', ids);
    setDeleting(false);
    if (error) { toast.error('Failed to delete contacts'); return; }
    toast.success(`${ids.length} contact${ids.length !== 1 ? 's' : ''} deleted`);
    setSelectedIds(new Set());
    setBulkDeleteOpen(false);
    fetchContacts();
  }

  /** Record opt-in for selected contacts. Never overrides an opt-out (STOP). */
  async function handleBulkOptIn() {
    if (!optInTick) return;
    setOptInBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (!uid) throw new Error('Not signed in');
      const ids = [...selectedIds];
      const { data: rows } = await supabase
        .from('contacts').select('id, opt_in_status, opted_out_at, opt_out_at').in('id', ids);
      const eligible = (rows ?? [])
        .filter((r) => r.opt_in_status !== 'opted_out' && !r.opted_out_at && !r.opt_out_at)
        .map((r) => r.id as string);
      const skipped = ids.length - eligible.length;
      for (let i = 0; i < eligible.length; i += 200) {
        const { error } = await supabase.from('contacts')
          .update(buildOptInFields('manual_bulk')).in('id', eligible.slice(i, i + 200));
        if (error) throw new Error(error.message);
      }
      try { await syncConsentTag(supabase, uid, eligible, 'opted_in'); } catch { /* cosmetic */ }
      toast.success(`${eligible.length} marked as opted in${skipped ? ` · ${skipped} skipped (they opted out)` : ''}`);
      setSelectedIds(new Set());
      setOptInOpen(false);
      setOptInTick(false);
      fetchContacts();
    } catch (e) {
      toast.error(`Could not update: ${e instanceof Error ? e.message : 'unknown error'}`);
    } finally {
      setOptInBusy(false);
    }
  }

  /** Export every contact matching the current filters, not just this page. */
  async function handleExport() {
    setExporting(true);
    try {
      if (!businessId) { toast.error('Still loading your business — try again in a moment'); return; }

      let query = supabase
        .from('contacts')
        .select('phone, name, email, company, opted_out_at, created_at')
        .eq('business_id', businessId)
        .not('phone', 'ilike', 'web%')
        .order('created_at', { ascending: false });

      if (optOutFilter === 'active') query = query.is('opted_out_at', null);
      else if (optOutFilter === 'opted_out') query = query.not('opted_out_at', 'is', null);

      const { data, error } = await query;
      if (error) throw new Error(error.message);
      if (!data?.length) { toast.error('Nothing to export'); return; }

      const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [
        ['phone', 'name', 'email', 'company', 'status', 'created_at'].map(escape).join(','),
        ...data.map((c) => [
          c.phone, c.name, c.email, c.company,
          c.opted_out_at ? 'Opted out' : 'Active',
          c.created_at,
        ].map(escape).join(',')),
      ].join('\r\n');

      const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `contacts-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`${data.length} contacts exported`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const rangeStart = totalCount === 0 ? 0 : page * pageSize + 1;
  const rangeEnd = Math.min((page + 1) * pageSize, totalCount);
  const activeFilterCount = (tagFilter ? 1 : 0) + (optOutFilter !== 'active' ? 1 : 0);

  // ──────────────────────────────────────────────────────────────────────
  // Design System v2: PageHead + StatCard row (replaces the old gradient
  // hero banner). Business logic unchanged — only the top chrome moved
  // to shared components so the whole app reads as one system.
  // ──────────────────────────────────────────────────────────────────────
  const activeCount = Math.max(0, totalCount - optedOutCount);
  const optOutPct = totalCount > 0 ? Math.round((optedOutCount / totalCount) * 100) : 0;

  const tabs: { value: OptOutFilter; label: string; icon: typeof Filter }[] = [
    { value: 'active', label: 'Active', icon: ShieldCheck },
    { value: 'all', label: 'All', icon: Users },
    { value: 'opted_out', label: 'Opted out', icon: ShieldOff },
  ];

  // slide the white pill under the active tab
  const tabBar = useRef<HTMLDivElement>(null);
  const slide = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const on = tabBar.current?.querySelector<HTMLElement>('[aria-selected=true]');
    if (on && slide.current) {
      slide.current.style.left = on.offsetLeft + 'px';
      slide.current.style.width = on.offsetWidth + 'px';
    }
  }, [optOutFilter, optedOutCount]);

  // light tag colours, made from each tag's own colour
  const tagStyle = (color: string | null | undefined) => {
    const c = color || '#64748b';
    return { background: `color-mix(in srgb, ${c} 14%, white)`, color: c, borderColor: `color-mix(in srgb, ${c} 30%, white)` };
  };
  const pageButtons = Array.from({ length: Math.min(totalPages, 5) }, (_, i) => Math.max(0, Math.min(page - 2, totalPages - 5)) + i);

  return (
    <div className="w-full px-5 pb-20 pt-5 sm:px-7 lg:px-10 lg:pb-10">
      <PageHead
        title="Contacts"
        subtitle={`${totalCount.toLocaleString("en-IN")} total · ${activeCount.toLocaleString("en-IN")} active · manage your WhatsApp audience`}
        actions={
          <>
            <Button variant="outline" onClick={() => setImportOpen(true)}><Upload size={14} /> Import</Button>
            <Button onClick={openAddForm}><Plus size={14} /> Add contact</Button>
          </>
        }
      />

      <div className="v3-tiles">
        <div className="v3-t green"><div className="k"><Users size={13} aria-hidden />Total contacts</div><div className="v">{totalCount.toLocaleString("en-IN")}</div></div>
        <div className="v3-t blue"><div className="k"><ShieldCheck size={13} aria-hidden />Active</div><div className="v">{activeCount.toLocaleString("en-IN")}</div></div>
        <div className="v3-t rose"><div className="k"><ShieldOff size={13} aria-hidden />Opted out</div><div className="v">{optedOutCount.toLocaleString("en-IN")}</div>{optedOutCount > 0 && <div className="s">{optOutPct}% of contacts</div>}</div>
        <div className="v3-t violet"><div className="k"><Filter size={13} aria-hidden />Tags</div><div className="v">{allTags.length.toLocaleString("en-IN")}</div></div>
      </div>

      <div className="ct3-short">
        {NEXT_ACTIONS.map((a) => (
          <Link key={a.label} href={a.href}><a.icon size={14} />{a.label}</Link>
        ))}
      </div>

      <div className="v3-tabs" role="tablist" ref={tabBar}>
        <span className="v3-slide" ref={slide} />
        {tabs.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={optOutFilter === t.value}
            className="ct3-tab" data-s={t.value}
            onClick={() => { setOptOutFilter(t.value); setPage(0); }}>
            <t.icon size={14} aria-hidden /> {t.label}
            {t.value === 'opted_out' && optedOutCount > 0 && <span className="c">{optedOutCount}</span>}
          </button>
        ))}
      </div>

      {/* ── Toolbar ── */}
      <div className="ct3-bar">
        <label className="v3-search">
          <Search size={15} aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or mobile number" aria-label="Search contacts" />
        </label>
        <button type="button" className="ct3-btn" onClick={() => setShowFilters((v) => !v)}>
          <Filter size={14} /> Filter
          {activeFilterCount > 0 && <b className="ct3-n">{activeFilterCount}</b>}
        </button>
        <span className="sp" />
        <button type="button" className="ct3-btn ct3-bc" disabled={selectedIds.size === 0}
          onClick={() => toast.info('Select a template on the broadcast screen to message these contacts.')}>
          BROADCAST {selectedIds.size > 0 && `(${selectedIds.size})`}
        </button>
        <button type="button" className="ct3-btn ct3-add" onClick={openAddForm}><Plus size={14} /> Add contact</button>
        <DropdownMenu>
          <DropdownMenuTrigger className="ct3-btn ct3-add">Import <ChevronDown size={14} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setImportOpen(true)}><Upload className="size-4" /> Import Contacts</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger className="ct3-btn ct3-add">Actions <ChevronDown size={14} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={handleExport} disabled={exporting}>
              {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Export
            </DropdownMenuItem>
            <DropdownMenuItem disabled={selectedIds.size === 0} onClick={() => setOptInOpen(true)}>
              <ShieldCheck className="size-4" /> Mark as opted in
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={selectedIds.size === 0} onClick={() => setBulkDeleteOpen(true)} className="text-red-600 focus:bg-red-50 focus:text-red-700">
              <Trash2 className="size-4" /> Delete selected
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {showFilters && (
        <div className="ct3-panel">
          {allTags.length > 0 ? (
            <div className="ct3-tagf">
              {allTags.slice(0, 8).map((t) => (
                <button key={t.id} type="button" className={`ct3-tag${tagFilter === t.id ? ' on' : tagFilter ? ' off' : ''}`}
                  style={tagStyle(t.color)} onClick={() => setTagFilter(tagFilter === t.id ? null : t.id)}>
                  {t.name}
                </button>
              ))}
            </div>
          ) : <span className="v3-sub" style={{ fontSize: 13 }}>No tags yet.</span>}
          {activeFilterCount > 0 && (
            <button type="button" className="ct3-clear" onClick={() => { setTagFilter(null); setOptOutFilter('active'); setPage(0); }}>
              <X size={13} /> Clear
            </button>
          )}
        </div>
      )}

      {selectedIds.size > 0 && (
        <div className="ct3-selb">
          <b>{selectedIds.size} selected</b>
          <button type="button" onClick={() => setSelectedIds(new Set())}>Clear selection</button>
        </div>
      )}

      {/* ── Table ── */}
      <div className="ct3-box">
        <table>
          <thead>
            <tr>
              <th style={{ width: 40 }}>
                <input type="checkbox" checked={allOnPageSelected} onChange={toggleSelectAll} aria-label="Select all contacts on this page" className="ct3-chk" />
              </th>
              <th>Name</th><th>Mobile Number</th><th>Tags</th><th>Email</th><th>Company</th><th>Status</th><th>Created</th>
              <th style={{ textAlign: 'center' }}>Opt-out</th><th style={{ width: 36 }} />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10} className="ct3-empty"><Loader2 className="mx-auto size-6 animate-spin" style={{ color: 'var(--brand)' }} /></td></tr>
            ) : displayContacts.length === 0 ? (
              <tr><td colSpan={10} className="ct3-empty">
                <b style={{ display: 'block', color: 'var(--ink)' }}>{optOutFilter === 'opted_out' ? 'No opted-out contacts' : 'No contacts found'}</b>
                {optOutFilter !== 'opted_out' && 'Add a contact or import an Excel/CSV file to get started.'}
              </td></tr>
            ) : (
              displayContacts.map((contact) => {
                const isOptedOut = !!contact.opted_out_at;
                const isToggling = togglingOptOut === contact.id;
                return (
                  <tr key={contact.id} className={selectedIds.has(contact.id) ? 'sel' : ''}>
                    <td>
                      <input type="checkbox" className="ct3-chk" checked={selectedIds.has(contact.id)} onChange={() => toggleSelect(contact.id)} aria-label={`Select ${contact.name ?? contact.phone}`} />
                    </td>
                    <td>
                      <button type="button" className="v3-who ct3-name" onClick={() => { setDetailContactId(contact.id); setDetailOpen(true); }}>
                        <span className={`v3-ava p${(contact.id.charCodeAt(0) % 6) + 1}`} style={isOptedOut ? { background: 'var(--soft)', color: 'var(--ink-3)' } : undefined}>
                          {(contact.name ?? contact.phone)?.[0]?.toUpperCase() ?? '?'}
                        </span>
                        <b style={isOptedOut ? { color: 'var(--ink-3)' } : undefined}>{contact.name ?? '—'}</b>
                      </button>
                    </td>
                    <td className="ct3-ph">{contact.phone}</td>
                    <td>
                      <div className="ct3-tags">
                        {contact.tags?.slice(0, 2).map((tag) => (
                          <span key={tag.id} className="ct3-tag" style={tagStyle(tag.color)}>{tag.name}</span>
                        ))}
                        {(contact.tags?.length ?? 0) > 2 && <span className="ct3-tag" style={tagStyle('#64748b')}>+{(contact.tags?.length ?? 0) - 2}</span>}
                        {!contact.tags?.length && <span className="v3-sub">—</span>}
                      </div>
                    </td>
                    <td className="v3-sub ct3-cut" title={contact.email ?? undefined}>{contact.email ?? '—'}</td>
                    <td className="v3-sub ct3-cut" title={contact.company ?? undefined}>{contact.company ?? '—'}</td>
                    <td>{isOptedOut ? <span className="v3-chip bad">Opted out</span> : <span className="v3-chip ok">Active</span>}</td>
                    <td className="v3-sub" style={{ whiteSpace: 'nowrap' }}>{contact.created_at ? new Date(contact.created_at).toLocaleDateString() : '—'}</td>
                    <td style={{ textAlign: 'center' }}>
                      <button type="button" className={`ct3-ib${isOptedOut ? ' ok' : ' bad'}`} onClick={() => toggleOptOut(contact)} disabled={isToggling}
                        title={isOptedOut ? 'Re-subscribe this contact' : 'Opt this contact out'}
                        aria-label={isOptedOut ? 'Re-subscribe this contact' : 'Opt this contact out'}>
                        {isToggling ? <Loader2 className="size-4 animate-spin" /> : isOptedOut ? <ShieldCheck className="size-4" /> : <ShieldOff className="size-4" />}
                      </button>
                    </td>
                    <td>
                      <DropdownMenu>
                        <DropdownMenuTrigger className="ct3-ib" aria-label="More actions"><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => { setDetailContactId(contact.id); setDetailOpen(true); }}><MessageSquare className="size-4" /> View Chat</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openEditForm(contact)}><Pencil className="size-4" /> Edit</DropdownMenuItem>
                          {contact.email && (
                            <DropdownMenuItem onClick={() => { window.location.href = `mailto:${contact.email}`; }}><Mail className="size-4" /> Send Email</DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-red-600 focus:bg-red-50 focus:text-red-700" onClick={() => setDeleteTarget(contact)}><Trash2 className="size-4" /> Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        <div className="ct3-foot">
          <span>{rangeStart}-{rangeEnd} of {totalCount.toLocaleString()}</span>
          <div className="v3-pager" style={{ padding: 0 }}>
            <div className="pn">
              <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} aria-label="Previous page"><ChevronLeft className="size-4" /></button>
              {pageButtons.map((n) => (
                <button key={n} type="button" aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n + 1}</button>
              ))}
              <button type="button" onClick={() => setPage((p) => p + 1)} disabled={page + 1 >= totalPages} aria-label="Next page"><ChevronRight className="size-4" /></button>
            </div>
          </div>
          <select className="v3-select" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }} aria-label="Rows per page" style={{ height: 32 }}>
            {PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size} per page</option>)}
          </select>
        </div>
      </div>

      {/* ── Modals (unchanged) ── */}
      {formOpen && (
        <ContactForm open={formOpen} onOpenChange={setFormOpen} contact={editContact} contactTags={editContactTags}
          onSaved={() => { setFormOpen(false); fetchContacts(); }} />
      )}
      {detailOpen && detailContactId && (
        <ContactDetailView open={detailOpen} onOpenChange={setDetailOpen} contactId={detailContactId} onUpdated={fetchContacts} />
      )}
      {importOpen && (
        <ImportModal open={importOpen} onOpenChange={setImportOpen} onImported={() => { setImportOpen(false); fetchContacts(); }} />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title="Delete contact?"
          body={<><strong>{deleteTarget.name ?? deleteTarget.phone}</strong> and all associated data will be permanently deleted. This cannot be undone.</>}
          confirmLabel="Delete" busy={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={handleDelete}
        />
      )}
      {optInOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-xl border bg-white p-6 shadow-xl" style={{ borderColor: 'var(--line)' }}>
            <h3 className="text-base font-bold" style={{ color: 'var(--ink)' }}>Mark {selectedIds.size} as opted in?</h3>
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm" style={{ color: 'var(--ink-2)' }}>
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={optInTick} onChange={(e) => setOptInTick(e.target.checked)} />
              <span>{CONSENT_ATTESTATION_LABEL}</span>
            </label>
            <p className="mt-2 text-xs" style={{ color: 'var(--ink-3)' }}>Contacts who replied STOP are skipped and stay opted out.</p>
            <div className="mt-5 flex gap-3">
              <Button variant="outline" onClick={() => { setOptInOpen(false); setOptInTick(false); }} className="flex-1">Cancel</Button>
              <Button onClick={handleBulkOptIn} disabled={!optInTick || optInBusy} className="flex-1">
                {optInBusy ? <Loader2 className="size-4 animate-spin" /> : 'Mark opted in'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {bulkDeleteOpen && (
        <ConfirmDialog
          title={`Delete ${selectedIds.size} contacts?`}
          body="These contacts and all their associated data will be permanently deleted. This cannot be undone."
          confirmLabel={`Delete ${selectedIds.size}`} busy={deleting} onCancel={() => setBulkDeleteOpen(false)} onConfirm={handleBulkDelete}
        />
      )}
    </div>
  );
}

function ConfirmDialog({
  title, body, confirmLabel, busy, onCancel, onConfirm,
}: {
  title: string; body: React.ReactNode; confirmLabel: string; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-xl border bg-white p-6 shadow-xl" style={{ borderColor: 'var(--line)' }}>
        <h3 className="text-base font-bold" style={{ color: 'var(--ink)' }}>{title}</h3>
        <p className="mt-2 text-sm" style={{ color: 'var(--ink-3)' }}>{body}</p>
        <div className="mt-5 flex gap-3">
          <Button variant="outline" onClick={onCancel} className="flex-1">Cancel</Button>
          <Button onClick={onConfirm} disabled={busy} className="flex-1 bg-red-600 text-white hover:bg-red-700">
            {busy ? <Loader2 className="size-4 animate-spin" /> : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
