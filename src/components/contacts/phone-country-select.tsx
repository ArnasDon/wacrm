'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Globe } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { phoneCountryOptions } from '@/lib/contacts/phone-country';
import { cn } from '@/lib/utils';

interface PhoneCountrySelectProps {
  value: string | null;
  onChange: (callingCode: string | null) => void;
  className?: string;
}

export function PhoneCountrySelect({
  onChange,
  className,
}: PhoneCountrySelectProps) {
  const t = useTranslations('PhoneCountrySelect');
  const locale = useLocale();
  const options = useMemo(() => phoneCountryOptions(locale), [locale]);
  const selected = options[0];

  return (
    <Select
      value={selected.callingCode}
      onValueChange={() => onChange(selected.callingCode)}
    >
      <SelectTrigger
        aria-label={t('label')}
        className={cn('border-border text-muted-foreground', className)}
      >
        <Globe className="size-4" />
        <SelectValue>{selected.label}</SelectValue>
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {options.map((option) => (
          <SelectItem key={option.callingCode} value={option.callingCode}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
