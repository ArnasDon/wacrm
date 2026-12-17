'use client';

import { useState } from 'react';
import { Download, FileJson, FileSpreadsheet, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SettingsPanelHead } from './settings-panel-head';
import { downloadBlob } from '@/lib/export/csv';

/**
 * Owner-only export settings panel — CSV export and full JSONL export for AI.
 */
export function ExportSettings() {
  const { isOwner } = useAuth();
  const t = useTranslations('Settings.export');
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingJsonl, setExportingJsonl] = useState(false);

  const [exportingCalls, setExportingCalls] = useState(false);
  const handleCalls = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const filters = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (String(value).trim()) filters.set(name, String(value).trim());
    }
    setExportingCalls(true);
    try {
      const response = await fetch('/api/export/transcripts?' + filters, {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      const file = await response.blob();
      if (!file.size) toast.info(t('noCalls'));
      else downloadBlob('transcripts.jsonl', file);
    } catch {
      toast.error(t('exportError'));
    } finally {
      setExportingCalls(false);
    }
  };

  const handleDownloadCsv = async () => {
    setExportingCsv(true);
    try {
      const res = await fetch('/api/contacts/export');
      if (!res.ok) {
        toast.error(t('exportError'));
        return;
      }
      downloadBlob('contacts-export.csv', await res.blob());
    } catch {
      toast.error(t('exportError'));
    } finally {
      setExportingCsv(false);
    }
  };

  const handleDownloadJsonl = async () => {
    setExportingJsonl(true);
    try {
      const res = await fetch('/api/export/full');
      if (!res.ok) {
        toast.error(t('exportError'));
        return;
      }
      downloadBlob('full-crm-export.jsonl', await res.blob());
    } catch {
      toast.error(t('exportError'));
    } finally {
      setExportingJsonl(false);
    }
  };

  return (
    <section className="animate-in fade-in-50 max-w-2xl space-y-6 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      {/* CSV Export Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground flex items-center gap-2">
            <FileSpreadsheet className="text-primary size-4" />
            {t('csvTitle')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('csvDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-muted-foreground text-sm">{t('csvNotice')}</p>
          <Button
            onClick={handleDownloadCsv}
            disabled={!isOwner || exportingCsv}
            variant="outline"
            className="border-border text-foreground hover:bg-muted"
          >
            {exportingCsv ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {t('downloadCsv')}
          </Button>
        </CardContent>
      </Card>

      {/* Full AI JSONL Export Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground flex items-center gap-2">
            <FileJson className="text-primary size-4" />
            {t('jsonlTitle')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('jsonlDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-muted-foreground text-sm">{t('jsonlDetails')}</p>
          <Button
            onClick={handleDownloadJsonl}
            disabled={!isOwner || exportingJsonl}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {exportingJsonl ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {t('downloadJsonl')}
          </Button>
        </CardContent>
      </Card>
      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle>{t('callsTitle')}</CardTitle>
            <CardDescription>{t('callsDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCalls} className="space-y-4">
              <div className="flex flex-wrap gap-3">
                {(['from', 'to', 'conversation'] as const).map((name) => (
                  <label key={name} className="text-sm">
                    {t(name)}
                    <input
                      className="border-input bg-background block rounded-md border p-2"
                      name={name}
                      type={name === 'conversation' ? 'text' : 'date'}
                    />
                  </label>
                ))}
              </div>
              <Button type="submit" disabled={exportingCalls}>
                {exportingCalls ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}
                {t('downloadCalls')}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
