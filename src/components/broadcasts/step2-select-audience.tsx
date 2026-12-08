'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import { CustomField, Tag } from '@/types';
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
  FileText,
} from 'lucide-react';
import { parseContactCsv } from '@/lib/contacts/parse-contact-csv';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';

type AudienceType = 'all' | 'tags' | 'custom_field' | 'csv';
type CustomFieldOperator = 'is' | 'is_not' | 'contains';

interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

interface AudienceConfig {
  type: AudienceType;
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: {
    phone: string;
    name?: string;
    email?: string;
    company?: string;
    customFields?: Record<string, string>;
  }[];
  excludeTagIds?: string[];
}

interface Step2Props {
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
    label: 'All Contacts',
    description: 'Send to every contact in your database',
    icon: Users,
  },
  {
    type: 'tags',
    label: 'Filter by Tags',
    description: 'Target contacts with specific tags',
    icon: Tags,
  },
  {
    type: 'custom_field',
    label: 'Custom Field',
    description: 'Filter by a custom field value',
    icon: Filter,
  },
  {
    type: 'csv',
    label: 'Upload CSV',
    description: 'Upload a list of phone numbers',
    icon: Upload,
  },
];

const OPERATOR_OPTIONS: { value: CustomFieldOperator; label: string }[] = [
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
  { value: 'contains', label: 'contains' },
];

export function Step2SelectAudience({
  audience,
  onUpdate,
  onNext,
  onBack,
}: Step2Props) {
  const [tags, setTags] = useState<Tag[]>([]);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [uncheckedPhones, setUncheckedPhones] = useState<Set<string>>(new Set());
  const [dbContacts, setDbContacts] = useState<Record<string, {
    name?: string;
    email?: string;
    company?: string;
    tags?: { name: string; color: string }[];
  }>>({});
  const [loadingDb, setLoadingDb] = useState(false);

  // Fetch matched contact info from DB when preview opens
  useEffect(() => {
    if (!isPreviewOpen || !audience.csvContacts || audience.csvContacts.length === 0) return;

    async function loadDbContacts() {
      setLoadingDb(true);
      try {
        const supabase = createClient();
        const phones = audience.csvContacts
          ? Array.from(new Set(audience.csvContacts.map(c => normalizePhone(c.phone)).filter(Boolean)))
          : [];

        if (phones.length === 0) return;

        const { data, error } = await supabase
          .from('contacts')
          .select('phone_normalized, name, email, company, contact_tags(tags(name, color))')
          .in('phone_normalized', phones);

        if (error) {
          console.error('Error fetching DB contacts:', error);
          return;
        }

        interface DbContactRow {
          phone_normalized: string;
          name: string | null;
          email: string | null;
          company: string | null;
          contact_tags: {
            tags: {
              name: string;
              color: string;
            } | null;
          }[] | null;
        }

        const mapping: Record<string, {
          name?: string;
          email?: string;
          company?: string;
          tags?: { name: string; color: string }[];
        }> = {};

        const rows = data as unknown as DbContactRow[];
        rows?.forEach((row) => {
          const tags = (row.contact_tags ?? [])
            .map((ct) => ct.tags)
            .filter((t): t is { name: string; color: string } => !!t);

          mapping[row.phone_normalized] = {
            name: row.name || undefined,
            email: row.email || undefined,
            company: row.company || undefined,
            tags,
          };
        });

        setDbContacts(mapping);
      } catch (err) {
        console.error('Failed to load DB contacts for preview:', err);
      } finally {
        setLoadingDb(false);
      }
    }

    setUncheckedPhones(new Set());
    loadDbContacts();
  }, [isPreviewOpen, audience.csvContacts]);

  const togglePhone = (phone: string) => {
    setUncheckedPhones((prev) => {
      const next = new Set(prev);
      if (next.has(phone)) {
        next.delete(phone);
      } else {
        next.add(phone);
      }
      return next;
    });
  };

  const toggleAll = (checked: boolean) => {
    if (checked) {
      setUncheckedPhones(new Set());
    } else {
      const allPhones = (audience.csvContacts ?? []).map((c) => c.phone);
      setUncheckedPhones(new Set(allPhones));
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      // Exclude unchecked contacts from the CSV list on close
      const remaining = (audience.csvContacts ?? []).filter(
        (c) => !uncheckedPhones.has(c.phone)
      );
      onUpdate({ ...audience, csvContacts: remaining });
    }
    setIsPreviewOpen(open);
  };

  const csvHeaders = useMemo(() => {
    if (!audience.csvContacts || audience.csvContacts.length === 0) return [];
    const cols = new Set<string>();
    cols.add('phone');
    const firstRow = audience.csvContacts[0];
    if (firstRow.name !== undefined) cols.add('name');
    if (firstRow.email !== undefined) cols.add('email');
    if (firstRow.company !== undefined) cols.add('company');
    if (firstRow.customFields) {
      Object.keys(firstRow.customFields).forEach((k) => cols.add(k));
    }
    return Array.from(cols);
  }, [audience.csvContacts]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);
  const [loadingFields, setLoadingFields] = useState(false);
  const [estimatedCount, setEstimatedCount] = useState<number | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);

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

      if (baseIds) {
        const effective = [...baseIds].filter(
          (id) => !excludeSet?.has(id),
        );
        setEstimatedCount(effective.length);
      } else {
        // "All" — fetch the total, then subtract exclude set if any.
        const { count } = await supabase
          .from('contacts')
          .select('*', { count: 'exact', head: true });
        const total = count ?? 0;
        setEstimatedCount(excludeSet ? Math.max(0, total - excludeSet.size) : total);
      }
    } finally {
      setLoadingCount(false);
    }
  }, [
    audience.type,
    audience.tagIds,
    audience.customField,
    audience.csvContacts,
    audience.excludeTagIds,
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

  const isValid =
    audience.type === 'all' ||
    (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) ||
    (audience.type === 'custom_field' &&
      !!audience.customField?.fieldId &&
      audience.customField.value.length > 0) ||
    (audience.type === 'csv' &&
      audience.csvContacts &&
      audience.csvContacts.length > 0);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">Select Audience</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose who will receive this broadcast.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {audienceOptions.map((option) => {
          const isSelected = audience.type === option.type;
          const Icon = option.icon;
          return (
            <button
              key={option.type}
              onClick={() =>
                onUpdate({
                  ...audience,
                  type: option.type,
                  // Wipe shape fields from other types to avoid stale
                  // config leaking across selections.
                  tagIds: option.type === 'tags' ? audience.tagIds : undefined,
                  customField:
                    option.type === 'custom_field'
                      ? audience.customField
                      : undefined,
                  csvContacts:
                    option.type === 'csv' ? audience.csvContacts : undefined,
                })
              }
              className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
                isSelected
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                  : 'border-border bg-card/50 hover:border-border'
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  isSelected
                    ? 'bg-primary/10 text-primary'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-medium text-foreground">{option.label}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {option.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {audience.type === 'tags' && (
        <div className="rounded-xl border border-border bg-card/50 p-4">
          <p className="mb-3 text-sm font-medium text-foreground">Select Tags</p>
          {loadingTags ? (
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          ) : tags.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No tags found. Create tags in Settings.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => {
                const isSelected = audience.tagIds?.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    onClick={() => toggleTag(tag.id)}
                    className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-all ${
                      isSelected
                        ? 'border-primary/30 bg-primary/10 text-primary'
                        : 'border-border bg-muted text-muted-foreground hover:border-border'
                    }`}
                  >
                    <span
                      className="mr-1.5 h-2 w-2 rounded-full"
                      style={{ backgroundColor: tag.color }}
                    />
                    {tag.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {audience.type === 'custom_field' && (
        <div className="space-y-3 rounded-xl border border-border bg-card/50 p-4">
          <p className="text-sm font-medium text-foreground">Custom Field Filter</p>
          {loadingFields ? (
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          ) : customFields.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No custom fields defined. Create one in Settings → Custom Fields.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_140px_minmax(0,1fr)]">
              <select
                value={audience.customField?.fieldId ?? ''}
                onChange={(e) => updateCustomField({ fieldId: e.target.value })}
                className="h-9 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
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
                onChange={(e) =>
                  updateCustomField({
                    operator: e.target.value as CustomFieldOperator,
                  })
                }
                className="h-9 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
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
                className="h-9 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
          )}
        </div>
      )}

      {audience.type === 'csv' && (
        <div className="space-y-4 rounded-xl border border-border bg-card/50 p-4">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" />
            <p className="text-sm font-medium text-foreground">Upload CSV File</p>
          </div>
          
          <div className="space-y-3">
            {audience.csvContacts && audience.csvContacts.length > 0 ? (
              <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 p-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      Loaded CSV Audience
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {audience.csvContacts.length} contacts parsed successfully
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setIsPreviewOpen(true)}
                    className="h-8 text-xs text-primary hover:bg-primary/10"
                  >
                    View Contacts
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onUpdate({ ...audience, csvContacts: undefined })}
                    className="h-8 text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10"
                  >
                    <X className="mr-1 h-3.5 w-3.5" />
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <div
                onClick={() => {
                  const input = document.getElementById('csv-file-upload');
                  if (input) input.click();
                }}
                className="flex flex-col items-center justify-center gap-2 cursor-pointer rounded-lg border border-dashed border-border py-8 text-center hover:border-primary/50 transition-colors"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
                  <Upload className="h-5 w-5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    Click to upload a CSV file
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Required header: &quot;phone&quot;. Optional header: &quot;name&quot;.
                  </p>
                </div>
                <input
                  id="csv-file-upload"
                  type="file"
                  accept=".csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (event) => {
                      const text = event.target?.result as string;
                      if (!text) return;
                      const parsed = parseContactCsv(text);
                      if (parsed.rows.length === 0) {
                        toast.error('Could not find a valid "phone" column or the CSV is empty.');
                        return;
                      }
                      const contacts = parsed.rows.map((r) => ({
                        phone: r.phone,
                        name: r.name,
                        email: r.email,
                        company: r.company,
                        customFields: r.customFields,
                      }));
                      onUpdate({ ...audience, csvContacts: contacts });
                      setIsPreviewOpen(true);
                      toast.success(`Successfully loaded ${contacts.length} contacts.`);
                    };
                    reader.readAsText(file);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Exclude list — applies regardless of audience type */}
      <div className="rounded-xl border border-border bg-card/50 p-4">
        <div className="mb-3 flex items-center gap-2">
          <X className="h-4 w-4 text-red-400" />
          <p className="text-sm font-medium text-foreground">
            Exclude contacts with these tags
          </p>
          <span className="text-xs text-muted-foreground">(optional)</span>
        </div>
        {tags.length === 0 ? (
          <p className="text-xs text-muted-foreground">No tags available.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {tags.map((tag) => {
              const isExcluded = audience.excludeTagIds?.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  onClick={() => toggleExcludeTag(tag.id)}
                  className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-all ${
                    isExcluded
                      ? 'border-red-500/30 bg-red-500/10 text-red-300'
                      : 'border-border bg-muted text-muted-foreground hover:border-border'
                  }`}
                >
                  <span
                    className="mr-1.5 h-2 w-2 rounded-full"
                    style={{ backgroundColor: tag.color }}
                  />
                  {tag.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Audience Summary */}
      <div className="rounded-xl border border-border bg-card/50 p-4">
        <p className="mb-2 text-sm font-medium text-foreground">Audience Summary</p>
        {loadingCount ? (
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span className="text-xs text-muted-foreground">Calculating…</span>
          </div>
        ) : estimatedCount !== null ? (
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <span className="text-sm text-foreground">
              {estimatedCount.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground">estimated recipients</span>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Select an audience type to see the estimate.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        <Button
          onClick={onNext}
          disabled={!isValid}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          Next
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      <Dialog open={isPreviewOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden border-border bg-popover text-popover-foreground sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>CSV Audience Preview</DialogTitle>
            <DialogDescription className="flex items-center justify-between">
              <span>
                A total of {audience.csvContacts?.length ?? 0} contacts parsed from your CSV file.
                {uncheckedPhones.size > 0 && ` (${(audience.csvContacts?.length ?? 0) - uncheckedPhones.size} selected)`}
              </span>
              {loadingDb && (
                <span className="flex items-center gap-1.5 text-xs text-primary animate-pulse">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Matching contacts database…
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {/* Table Container */}
          <div className="min-h-0 flex-1 overflow-auto border border-border rounded-lg mt-4">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-muted sticky top-0 z-10">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 w-12 bg-muted text-center">
                    <input
                      type="checkbox"
                      checked={
                        (audience.csvContacts?.length ?? 0) > 0 &&
                        uncheckedPhones.size === 0
                      }
                      onChange={(e) => toggleAll(e.target.checked)}
                      className="h-4 w-4 rounded border-input bg-background text-primary focus:ring-ring focus:ring-offset-2 accent-primary cursor-pointer align-middle"
                      aria-label="Select all contacts"
                    />
                  </th>
                  {csvHeaders.map((h) => (
                    <th key={h} className="px-3 py-2 font-medium capitalize text-muted-foreground whitespace-nowrap bg-muted">
                      {h}
                    </th>
                  ))}
                  {/* Database fields header */}
                  <th className="px-3 py-2 font-medium capitalize text-primary whitespace-nowrap bg-muted/90 border-l border-border/50">
                    DB Name
                  </th>
                  <th className="px-3 py-2 font-medium capitalize text-primary whitespace-nowrap bg-muted/90">
                    DB Email
                  </th>
                  <th className="px-3 py-2 font-medium capitalize text-primary whitespace-nowrap bg-muted/90">
                    DB Company
                  </th>
                  <th className="px-3 py-2 font-medium capitalize text-primary whitespace-nowrap bg-muted/90">
                    DB Tags
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {audience.csvContacts?.map((row, idx) => {
                  const norm = normalizePhone(row.phone);
                  const isChecked = !uncheckedPhones.has(row.phone);
                  const dbContact = dbContacts[norm];

                  return (
                    <tr
                      key={idx}
                      className={`hover:bg-muted/40 transition-colors ${
                        !isChecked ? 'opacity-40 bg-muted/10' : ''
                      }`}
                    >
                      {/* Checkbox column */}
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => togglePhone(row.phone)}
                          className="h-4 w-4 rounded border-input bg-background text-primary focus:ring-ring focus:ring-offset-2 accent-primary cursor-pointer align-middle"
                          aria-label={`Select contact ${row.phone}`}
                        />
                      </td>

                      {/* CSV fields */}
                      {csvHeaders.map((h) => {
                        let cellVal = '';
                        if (h === 'phone') cellVal = row.phone;
                        else if (h === 'name') cellVal = row.name ?? '—';
                        else if (h === 'email') cellVal = row.email ?? '—';
                        else if (h === 'company') cellVal = row.company ?? '—';
                        else cellVal = row.customFields?.[h] ?? '—';

                        return (
                          <td
                            key={h}
                            className={`px-3 py-2 text-foreground whitespace-nowrap max-w-[12rem] truncate ${
                              !isChecked ? 'line-through text-muted-foreground' : ''
                            }`}
                            title={cellVal}
                          >
                            {cellVal}
                          </td>
                        );
                      })}

                      {/* DB fields */}
                      <td
                        className={`px-3 py-2 text-foreground whitespace-nowrap max-w-[12rem] truncate border-l border-border/50 ${
                          !isChecked ? 'line-through text-muted-foreground' : ''
                        }`}
                        title={dbContact?.name ?? '—'}
                      >
                        {dbContact?.name ?? (
                          <span className="text-muted-foreground/40 italic">not in db</span>
                        )}
                      </td>
                      <td
                        className={`px-3 py-2 text-foreground whitespace-nowrap max-w-[12rem] truncate ${
                          !isChecked ? 'line-through text-muted-foreground' : ''
                        }`}
                        title={dbContact?.email ?? '—'}
                      >
                        {dbContact?.email ?? (
                          <span className="text-muted-foreground/40">—</span>
                        )}
                      </td>
                      <td
                        className={`px-3 py-2 text-foreground whitespace-nowrap max-w-[12rem] truncate ${
                          !isChecked ? 'line-through text-muted-foreground' : ''
                        }`}
                        title={dbContact?.company ?? '—'}
                      >
                        {dbContact?.company ?? (
                          <span className="text-muted-foreground/40">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-foreground whitespace-nowrap max-w-[15rem] truncate">
                        {dbContact?.tags && dbContact.tags.length > 0 ? (
                          <div className={`flex flex-wrap gap-1 ${!isChecked ? 'opacity-50' : ''}`}>
                            {dbContact.tags.map((tag, tagIdx) => (
                              <span
                                key={tagIdx}
                                className="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium border"
                                style={{
                                  backgroundColor: `${tag.color}15`,
                                  borderColor: `${tag.color}30`,
                                  color: tag.color,
                                }}
                              >
                                {tag.name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground/40">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <DialogFooter className="mt-4 pt-2 border-t border-border shrink-0">
            <Button onClick={() => handleOpenChange(false)} className="bg-primary hover:bg-primary/90 text-primary-foreground">
              Close Preview
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
