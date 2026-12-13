'use client';

import { useEffect, useState, useCallback } from 'react';
import { readBroadcastAudience } from '@/lib/contacts/broadcast-audience';
import { createClient } from '@/lib/supabase/client';
import { CustomField, Tag, MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import {
  Users,
  Tags,
  Filter,
  Upload,
  Loader2,
  ArrowRight,
  ArrowLeft,
  X,
} from 'lucide-react';
import { useBusiness } from '@/hooks/use-business';
import { isOptedIn, isOptedOut, CONSENT_ATTESTATION_LABEL, type ConsentFields } from '@/lib/optin/consent';

type AudienceType = 'all' | 'tags' | 'custom_field' | 'csv';
type CustomFieldOperator = 'is' | 'is_not' | 'contains';

interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

/** A date-range refinement — either a quick preset or an explicit from/to. */
export interface RecencyFilter {
  preset?: '24h' | '7d' | '30d';
  from?: string;
  to?: string;
}

interface AudienceConfig {
  type: AudienceType;
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: { phone: string; name?: string }[];
  csvConsent?: boolean;
  excludeTagIds?: string[];
  /** Only contacts created within this window. */
  createdWithin?: RecencyFilter;
  /** Only contacts with a conversation active within this window. */
  lastSeenWithin?: RecencyFilter;
}

/** Turn a RecencyFilter into concrete from/to ISO bounds, or null if empty. */
export function recencyBounds(f?: RecencyFilter): { from?: string; to?: string } | null {
  if (!f) return null;
  if (f.preset) {
    const now = new Date();
    const from = new Date(now);
    if (f.preset === '24h') from.setDate(from.getDate() - 1);
    else if (f.preset === '7d') from.setDate(from.getDate() - 7);
    else from.setDate(from.getDate() - 30);
    return { from: from.toISOString() };
  }
  if (f.from || f.to) {
    return {
      from: f.from ? new Date(f.from).toISOString() : undefined,
      to: f.to ? new Date(new Date(f.to).getTime() + 24 * 60 * 60 * 1000 - 1).toISOString() : undefined,
    };
  }
  return null;
}

interface Step2Props {
  /** Selected template. Utility templates may reach contacts who have not opted out. */
  template?: MessageTemplate | null;
  audience: AudienceConfig;
  onUpdate: (audience: AudienceConfig) => void;
  onNext: () => void;
  onBack: () => void;
}

const audienceOptions: {
  type: AudienceType;
  label: string;
  description: string;
  icon: typeof Users;
}[] = [
  {
    type: 'all',
    label: 'All contacts',
    description: 'Send to every contact in your database',
    icon: Users,
  },
  {
    type: 'tags',
    label: 'Filter by tags',
    description: 'Target contacts with specific tags',
    icon: Tags,
  },
  {
    type: 'custom_field',
    label: 'Custom field',
    description: 'Filter by a custom field value',
    icon: Filter,
  },
  {
    type: 'csv',
    label: 'Upload a file',
    description: 'Excel or CSV list of phone numbers',
    icon: Upload,
  },
];

const OPERATOR_OPTIONS: { value: CustomFieldOperator; label: string }[] = [
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
  { value: 'contains', label: 'contains' },
];

export function Step2SelectAudience({
  template,
  audience,
  onUpdate,
  onNext,
  onBack,
}: Step2Props) {
  const [tags, setTags] = useState<Tag[]>([]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);
  const [loadingFields, setLoadingFields] = useState(false);
  const { businessId } = useBusiness();
  const [estimatedCount, setEstimatedCount] = useState<number | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);
  // Contacts in the audience left out because they have no recorded opt-in or opted out.
  const [excludedCount, setExcludedCount] = useState(0);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvSkipped, setCsvSkipped] = useState(0);
  const [csvInfo, setCsvInfo] = useState<{
    phoneColumn: string;
    nameColumn: string | null;
    duplicates: number;
    skippedRows: { rowNumber: number; reason: string }[];
  } | null>(null);

  // Read an uploaded CSV / TSV / Excel (.xlsx) file into { phone, name } rows.
  // The phone column is found from the data itself (so "name, number" sheets
  // work), 10-digit Indian numbers get +91, and every skipped row is explained.
  async function handleCsvFile(file: File) {
    setCsvError(null);
    setCsvSkipped(0);
    setCsvInfo(null);
    setCsvFileName(file.name);

    try {
      const result = await readBroadcastAudience(file);
      setCsvSkipped(result.skipped.length);
      setCsvInfo({
        phoneColumn: result.phoneColumn,
        nameColumn: result.nameColumn,
        duplicates: result.duplicates,
        skippedRows: result.skipped.slice(0, 5),
      });
      if (result.contacts.length === 0) {
        setCsvError('No valid phone numbers found in this file. Check that one column has mobile numbers.');
      }
      onUpdate({ ...audience, type: 'csv', csvConsent: false, csvContacts: result.contacts });
    } catch (err) {
      setCsvError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not read that file. Try saving it as .xlsx or CSV.',
      );
      onUpdate({ ...audience, csvContacts: [] });
    }
  }

  // Tags are used both by the primary "Filter by Tags" audience type
  // AND by the exclude-list below — so always load once on mount.
  useEffect(() => {
    async function fetchTags() {
      setLoadingTags(true);
      try {
        const supabase = createClient();
        const { data } = await supabase.from('tags').select('*').order('name');
        setTags(data ?? []);
      } finally {
        setLoadingTags(false);
      }
    }
    fetchTags();
  }, []);

  // Lazy-load custom fields only when that audience type is active.
  useEffect(() => {
    if (audience.type !== 'custom_field') return;
    async function fetchFields() {
      setLoadingFields(true);
      try {
        const supabase = createClient();
        const { data } = await supabase
          .from('custom_fields')
          .select('*')
          .order('field_name');
        setCustomFields(data ?? []);
      } finally {
        setLoadingFields(false);
      }
    }
    fetchFields();
  }, [audience.type]);

  const fetchEstimatedCount = useCallback(async () => {
    setLoadingCount(true);
    setExcludedCount(0);
    try {
      const supabase = createClient();

      // Base query — produces the superset before exclude is applied.
      let baseIds: Set<string> | null = null; // null means "all contacts"

      if (audience.type === 'all') {
        // Handled below — full-table count adjusted by excludes.
      } else if (
        audience.type === 'tags' &&
        audience.tagIds &&
        audience.tagIds.length > 0
      ) {
        const { data } = await supabase
          .from('contact_tags')
          .select('contact_id')
          .in('tag_id', audience.tagIds);
        baseIds = new Set((data ?? []).map((r) => r.contact_id));
      } else if (
        audience.type === 'custom_field' &&
        audience.customField?.fieldId &&
        audience.customField.value
      ) {
        const { fieldId, operator, value } = audience.customField;
        let q = supabase
          .from('contact_custom_values')
          .select('contact_id')
          .eq('custom_field_id', fieldId);
        if (operator === 'is') q = q.eq('value', value);
        else if (operator === 'is_not') q = q.neq('value', value);
        else q = q.ilike('value', `%${value}%`);
        const { data } = await q;
        baseIds = new Set((data ?? []).map((r) => r.contact_id));
      } else if (
        audience.type === 'csv' &&
        audience.csvContacts &&
        audience.csvContacts.length > 0
      ) {
        setEstimatedCount(audience.csvContacts.length);
        return;
      } else {
        // Partially-configured audience — wait for the user to finish.
        setEstimatedCount(null);
        return;
      }

      // Apply exclude tags
      let excludeSet: Set<string> | null = null;
      if (audience.excludeTagIds && audience.excludeTagIds.length > 0) {
        const { data: excludeRows } = await supabase
          .from('contact_tags')
          .select('contact_id')
          .in('tag_id', audience.excludeTagIds);
        excludeSet = new Set((excludeRows ?? []).map((r) => r.contact_id));
      }

      // Opted-out contacts are never sent to (enforced again, unconditionally,
      // at actual send time) — subtracting them here too keeps this estimate
      // honest instead of promising a reach the send won't deliver.
      //
      // A-04: marketing messages ALSO require a recorded opt-in, so the
      // estimate counts only opted-in contacts and reports how many were
      // excluded. (Utility templates can still reach non-opted-out contacts;
      // the server decides per template category at send time.)
      const consentById = new Map<string, ConsentFields>();
      for (let from = 0; from < 100_000; from += 1000) {
        const { data: consentRows } = await supabase
          .from('contacts')
          .select('id, opt_in_status, opted_out_at, opt_out_at')
          .range(from, from + 999);
        if (!consentRows || consentRows.length === 0) break;
        for (const r of consentRows) consentById.set(r.id, r as ConsentFields);
        if (consentRows.length < 1000) break;
      }
      const isUtility = template?.category === 'Utility';
      const consentOk = (id: string) =>
        isUtility ? !isOptedOut(consentById.get(id)) : isOptedIn(consentById.get(id));

      // "Created At" — contacts.created_at within the chosen window.
      let createdSet: Set<string> | null = null;
      const createdBounds = recencyBounds(audience.createdWithin);
      if (createdBounds) {
        let q = supabase.from('contacts').select('id');
        if (createdBounds.from) q = q.gte('created_at', createdBounds.from);
        if (createdBounds.to) q = q.lte('created_at', createdBounds.to);
        const { data } = await q;
        createdSet = new Set((data ?? []).map((r) => r.id));
      }

      // "Last Seen" — via conversations.last_message_at, the closest
      // thing this schema has to "when did we last hear from them".
      let lastSeenSet: Set<string> | null = null;
      const lastSeenBounds = recencyBounds(audience.lastSeenWithin);
      if (lastSeenBounds) {
        let q = supabase.from('conversations').select('contact_id');
        if (lastSeenBounds.from) q = q.gte('last_message_at', lastSeenBounds.from);
        if (lastSeenBounds.to) q = q.lte('last_message_at', lastSeenBounds.to);
        const { data } = await q;
        lastSeenSet = new Set((data ?? []).map((r) => r.contact_id));
      }

      const passesFilters = (id: string) =>
        !excludeSet?.has(id) &&
        (!createdSet || createdSet.has(id)) &&
        (!lastSeenSet || lastSeenSet.has(id));

      if (baseIds) {
        const candidates = [...baseIds].filter(passesFilters);
        const effective = candidates.filter(consentOk);
        setEstimatedCount(effective.length);
        setExcludedCount(candidates.length - effective.length);
      } else {
        // "All" — fetch every contact id for this business, then apply
        // the same filters client-side. A broadcast goes out from one
        // business, so scoping to it (not the whole account) is what
        // keeps this estimate honest.
        if (!businessId) { setEstimatedCount(null); return; }
        const { data } = await supabase
          .from('contacts')
          .select('id')
          .eq('business_id', businessId)
          // Website widget visitors have no real WhatsApp number
          // ("web_..." placeholder) — a broadcast can't reach them.
          .not('phone', 'ilike', 'web%');
        const ids = (data ?? []).map((r) => r.id);
        const candidates = ids.filter(passesFilters);
        const effective = candidates.filter(consentOk);
        setEstimatedCount(effective.length);
        setExcludedCount(candidates.length - effective.length);
      }
    } finally {
      setLoadingCount(false);
    }
  }, [
    businessId,
    template?.category,
    audience.type,
    audience.tagIds,
    audience.customField,
    audience.csvContacts,
    audience.excludeTagIds,
    audience.createdWithin,
    audience.lastSeenWithin,
  ]);

  useEffect(() => {
    fetchEstimatedCount();
  }, [fetchEstimatedCount]);

  function toggleTag(tagId: string) {
    const current = audience.tagIds ?? [];
    const updated = current.includes(tagId)
      ? current.filter((id) => id !== tagId)
      : [...current, tagId];
    onUpdate({ ...audience, tagIds: updated });
  }

  function toggleExcludeTag(tagId: string) {
    const current = audience.excludeTagIds ?? [];
    const updated = current.includes(tagId)
      ? current.filter((id) => id !== tagId)
      : [...current, tagId];
    onUpdate({ ...audience, excludeTagIds: updated });
  }

  function updateCustomField(patch: Partial<CustomFieldFilter>) {
    const prev = audience.customField ?? {
      fieldId: '',
      operator: 'is' as CustomFieldOperator,
      value: '',
    };
    onUpdate({ ...audience, customField: { ...prev, ...patch } });
  }

  function updateRecency(key: 'createdWithin' | 'lastSeenWithin', patch: Partial<RecencyFilter>) {
    const prev = audience[key] ?? {};
    onUpdate({ ...audience, [key]: { ...prev, ...patch } });
  }

  function clearRecency(key: 'createdWithin' | 'lastSeenWithin') {
    onUpdate({ ...audience, [key]: undefined });
  }

  const isValid =
    audience.type === 'all' ||
    (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) ||
    (audience.type === 'custom_field' &&
      !!audience.customField?.fieldId &&
      audience.customField.value.length > 0) ||
    (audience.type === 'csv' &&
      audience.csvContacts &&
      audience.csvContacts.length > 0);

  const card = 'rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-sm';
  const fieldCls =
    'h-9 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-sm text-[color:var(--ink)] outline-none placeholder:text-[var(--ink-4)] focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand-100)]';
  const chip = (active: boolean, danger = false) =>
    `inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
      active
        ? danger
          ? 'border-red-300 bg-red-50 text-red-700'
          : 'border-[var(--brand)] bg-[var(--brand-50)] text-[color:var(--brand-deep)]'
        : 'border-[var(--line-strong)] bg-[var(--surface)] text-[color:var(--ink-2)] hover:bg-[var(--surface-2)]'
    }`;
  const presetBtn = (active: boolean) =>
    `rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
      active
        ? 'border-[var(--brand)] bg-[var(--brand-50)] text-[color:var(--brand-deep)]'
        : 'border-[var(--line-strong)] bg-[var(--surface)] text-[color:var(--ink-2)] hover:bg-[var(--surface-2)]'
    }`;
  const sectionTitle = 'text-sm font-semibold text-[color:var(--ink)]';
  const hint = 'text-xs leading-relaxed text-[color:var(--ink-3)]';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[color:var(--ink)]">Select audience</h2>
        <p className="mt-1 text-sm text-[color:var(--ink-2)]">Choose who will receive this broadcast.</p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {/* Audience type */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {audienceOptions.map((option) => {
              const isSelected = audience.type === option.type;
              const Icon = option.icon;
              return (
                <button
                  key={option.type}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    onUpdate({
                      ...audience,
                      type: option.type,
                      // Wipe shape fields from other types to avoid stale
                      // config leaking across selections.
                      tagIds: option.type === 'tags' ? audience.tagIds : undefined,
                      customField:
                        option.type === 'custom_field' ? audience.customField : undefined,
                      csvContacts: option.type === 'csv' ? audience.csvContacts : undefined,
                    })
                  }
                  className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
                    isSelected
                      ? 'border-[var(--brand)] bg-[var(--brand-50)] shadow-sm ring-2 ring-[var(--brand-100)]'
                      : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--line-strong)] hover:shadow-sm'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      isSelected
                        ? 'bg-[var(--brand)] !text-[#fff]'
                        : 'bg-[var(--surface-2)] text-[color:var(--ink-3)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[color:var(--ink)]">{option.label}</p>
                    <p className="mt-0.5 text-xs text-[color:var(--ink-2)]">{option.description}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {audience.type === 'tags' && (
            <section className={card}>
              <p className={`mb-3 ${sectionTitle}`}>Select tags</p>
              {loadingTags ? (
                <Loader2 className="h-5 w-5 animate-spin text-[var(--brand)]" />
              ) : tags.length === 0 ? (
                <p className={hint}>No tags found. Create tags in Settings.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag) => {
                    const isSelected = !!audience.tagIds?.includes(tag.id);
                    return (
                      <button key={tag.id} type="button" onClick={() => toggleTag(tag.id)} className={chip(isSelected)}>
                        <span className="mr-1.5 h-2 w-2 rounded-full" style={{ backgroundColor: tag.color }} />
                        {tag.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {audience.type === 'custom_field' && (
            <section className={`${card} space-y-3`}>
              <p className={sectionTitle}>Custom field filter</p>
              {loadingFields ? (
                <Loader2 className="h-5 w-5 animate-spin text-[var(--brand)]" />
              ) : customFields.length === 0 ? (
                <p className={hint}>No custom fields defined. Create one in Settings, Custom Fields.</p>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_140px_minmax(0,1fr)]">
                  <select
                    value={audience.customField?.fieldId ?? ''}
                    onChange={(e) => updateCustomField({ fieldId: e.target.value })}
                    className={fieldCls}
                  >
                    <option value="">Select field…</option>
                    {customFields.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.field_name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={audience.customField?.operator ?? 'is'}
                    onChange={(e) => updateCustomField({ operator: e.target.value as CustomFieldOperator })}
                    className={fieldCls}
                  >
                    {OPERATOR_OPTIONS.map((op) => (
                      <option key={op.value} value={op.value}>
                        {op.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={audience.customField?.value ?? ''}
                    onChange={(e) => updateCustomField({ value: e.target.value })}
                    placeholder="Value"
                    className={fieldCls}
                  />
                </div>
              )}
            </section>
          )}

          {audience.type === 'csv' && (
            <section className={`${card} space-y-3`}>
              <div>
                <p className={sectionTitle}>Upload contacts (Excel or CSV)</p>
                <p className={`mt-1 ${hint}`}>
                  Any file with a mobile number column. Numbers without a country code are treated as India
                  (+91). A name column is used for personalization. A header row is optional.
                </p>
              </div>

              <label
                htmlFor="csv-upload"
                className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--line-strong)] bg-[var(--surface-2)] px-4 py-7 text-center transition-colors hover:border-[var(--brand)] hover:bg-[var(--brand-50)]"
              >
                <Upload className="h-5 w-5 text-[var(--ink-3)]" />
                <span className="text-sm font-medium text-[color:var(--ink)]">
                  {csvFileName ? 'Choose a different file' : 'Click to upload an Excel or CSV file'}
                </span>
                <span className="text-xs text-[color:var(--ink-3)]">.xlsx · .csv · .txt</span>
                <input
                  id="csv-upload"
                  type="file"
                  accept=".xlsx,.xlsm,.csv,.txt,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleCsvFile(f);
                    e.target.value = '';
                  }}
                />
              </label>

              {csvFileName && (
                <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-3 text-xs">
                  <p className="font-medium text-[color:var(--ink)]">{csvFileName}</p>
                  {audience.csvContacts && audience.csvContacts.length > 0 && (
                    <p className="mt-1 font-medium text-[color:var(--brand-deep)]">
                      {audience.csvContacts.length.toLocaleString()} valid contact
                      {audience.csvContacts.length === 1 ? '' : 's'} loaded
                      {csvSkipped > 0 && (
                        <span className="font-normal text-[color:var(--ink-3)]">
                          {' '}· {csvSkipped} row{csvSkipped === 1 ? '' : 's'} skipped
                        </span>
                      )}
                      {csvInfo && csvInfo.duplicates > 0 && (
                        <span className="font-normal text-[color:var(--ink-3)]">
                          {' '}· {csvInfo.duplicates} duplicate{csvInfo.duplicates === 1 ? '' : 's'} removed
                        </span>
                      )}
                    </p>
                  )}
                  {csvInfo && (
                    <p className="mt-1 text-[color:var(--ink-3)]">
                      Numbers read from <span className="text-[color:var(--ink-2)]">{csvInfo.phoneColumn}</span>
                      {csvInfo.nameColumn && (
                        <>
                          {' '}· names from <span className="text-[color:var(--ink-2)]">{csvInfo.nameColumn}</span>
                        </>
                      )}
                    </p>
                  )}
                  {csvInfo && csvInfo.skippedRows.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-amber-700">
                      {csvInfo.skippedRows.map((r) => (
                        <li key={r.rowNumber}>
                          Row {r.rowNumber}: {r.reason}
                        </li>
                      ))}
                      {csvSkipped > csvInfo.skippedRows.length && (
                        <li className="text-[color:var(--ink-3)]">
                          …and {csvSkipped - csvInfo.skippedRows.length} more
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}

              {audience.csvContacts && audience.csvContacts.length > 0 && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-3 text-xs">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0"
                    checked={Boolean(audience.csvConsent)}
                    onChange={(e) => onUpdate({ ...audience, csvConsent: e.target.checked })}
                  />
                  <span>
                    <span className="font-medium text-[color:var(--ink)]">{CONSENT_ATTESTATION_LABEL}</span>
                    <span className="mt-1 block text-[color:var(--ink-3)]">
                      Tick only if you really have their permission. Contacts who replied STOP are never re-opted in.
                      Without this tick, marketing messages skip contacts that have no recorded opt-in.
                    </span>
                  </span>
                </label>
              )}

              {csvError && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{csvError}</p>
              )}

              {audience.csvContacts && audience.csvContacts.length > 0 && (
                <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-2">
                  <p className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--ink-3)]">
                    Preview
                  </p>
                  <div className="max-h-36 overflow-y-auto">
                    {audience.csvContacts.slice(0, 5).map((c, i) => (
                      <div
                        key={i}
                        className="flex justify-between gap-3 px-1 py-1 text-xs text-[color:var(--ink)]"
                      >
                        <span className="font-mono">{c.phone}</span>
                        <span className="truncate text-[color:var(--ink-3)]">{c.name || '—'}</span>
                      </div>
                    ))}
                    {audience.csvContacts.length > 5 && (
                      <p className="px-1 pt-1 text-[11px] text-[color:var(--ink-3)]">
                        + {(audience.csvContacts.length - 5).toLocaleString()} more
                      </p>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Recency filters apply on top of whichever audience type is selected. */}
          <section className={`${card} space-y-4`}>
            <div>
              <p className={sectionTitle}>Recency</p>
              <p className={`mt-0.5 ${hint}`}>
                Optional. Narrow to contacts who joined or were last active recently. The two filters can be
                combined.
              </p>
            </div>

            {([
              { key: 'createdWithin' as const, label: 'Created' },
              { key: 'lastSeenWithin' as const, label: 'Last seen' },
            ]).map(({ key, label }) => {
              const value = audience[key];
              return (
                <div key={key} className="space-y-2">
                  <p className="text-xs font-semibold text-[color:var(--ink-2)]">{label}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {([
                      { preset: '24h' as const, label: 'Last 24 hours' },
                      { preset: '7d' as const, label: 'This week' },
                      { preset: '30d' as const, label: 'This month' },
                    ]).map((p) => (
                      <button
                        key={p.preset}
                        type="button"
                        onClick={() => updateRecency(key, { preset: p.preset, from: undefined, to: undefined })}
                        className={presetBtn(value?.preset === p.preset)}
                      >
                        {p.label}
                      </button>
                    ))}
                    <input
                      type="date"
                      value={value?.from ?? ''}
                      onChange={(e) => updateRecency(key, { preset: undefined, from: e.target.value })}
                      aria-label={`${label} from`}
                      className="h-8 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs text-[color:var(--ink)] outline-none focus:border-[var(--brand)]"
                    />
                    <span className="text-xs text-[color:var(--ink-3)]">to</span>
                    <input
                      type="date"
                      value={value?.to ?? ''}
                      onChange={(e) => updateRecency(key, { preset: undefined, to: e.target.value })}
                      aria-label={`${label} to`}
                      className="h-8 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs text-[color:var(--ink)] outline-none focus:border-[var(--brand)]"
                    />
                    {value && (
                      <button
                        type="button"
                        onClick={() => clearRecency(key)}
                        className="text-xs font-medium text-[color:var(--ink-3)] hover:text-red-600"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          {/* Exclude list: applies to every audience type */}
          <section className={card}>
            <div className="mb-3 flex items-center gap-2">
              <X className="h-4 w-4 text-red-500" />
              <p className={sectionTitle}>Exclude contacts with these tags</p>
              <span className="text-xs text-[color:var(--ink-3)]">Optional</span>
            </div>
            {tags.length === 0 ? (
              <p className={hint}>No tags available.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tags.map((tag) => {
                  const isExcluded = !!audience.excludeTagIds?.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => toggleExcludeTag(tag.id)}
                      className={chip(isExcluded, true)}
                    >
                      <span className="mr-1.5 h-2 w-2 rounded-full" style={{ backgroundColor: tag.color }} />
                      {tag.name}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Summary column */}
        <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--ink-3)]">
              Audience summary
            </p>
            {loadingCount ? (
              <div className="mt-4 flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--brand)]" />
                <span className="text-sm text-[color:var(--ink-2)]">Calculating…</span>
              </div>
            ) : estimatedCount !== null ? (
              <div className="mt-3">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
                    {estimatedCount.toLocaleString()}
                  </span>
                  <span className="text-sm text-[color:var(--ink-2)]">estimated recipients</span>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-sm text-[color:var(--ink-2)]">
                Pick an audience to see how many people it reaches.
              </p>
            )}
            {!loadingCount && estimatedCount !== null && excludedCount > 0 && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                {excludedCount.toLocaleString()} contact{excludedCount === 1 ? '' : 's'} left out: no recorded
                opt-in, or opted out. Marketing messages go only to opted-in contacts.
              </p>
            )}
          </div>

          {/* Opted-out contacts are always excluded. It is not a toggle, so it
              cannot be left off by accident. */}
          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--brand-200)] bg-[var(--brand-50)] p-4">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" />
            <p className="text-xs leading-relaxed text-[color:var(--brand-deep)]">
              Contacts who have opted out are excluded from every send automatically. This is not a setting
              you can leave off by mistake.
            </p>
          </div>
        </aside>
      </div>

      <div className="flex items-center justify-between border-t border-[var(--line)] pt-5">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        <Button
          onClick={onNext}
          disabled={!isValid}
          className="bg-[var(--brand)] !text-[#fff] hover:bg-[var(--brand-deep)] disabled:opacity-50"
        >
          Next
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
