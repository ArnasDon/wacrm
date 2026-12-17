'use client';

import { useCallback, useState } from 'react';
import { EmojiPicker, type EmojiData, type EmojiDataResolver } from 'frimousse';
import { useLocale, useTranslations } from 'next-intl';

const catalogs = {
  en: () =>
    Promise.all([
      import('emojibase-data/en/data.json'),
      import('emojibase-data/en/messages.json'),
    ]),
  es: () =>
    Promise.all([
      import('emojibase-data/es/data.json'),
      import('emojibase-data/es/messages.json'),
    ]),
  ko: () =>
    Promise.all([
      import('emojibase-data/ko/data.json'),
      import('emojibase-data/ko/messages.json'),
    ]),
};

const skinTones = [
  'light',
  'medium-light',
  'medium',
  'medium-dark',
  'dark',
] as const;

async function loadEmojiData(locale: string): Promise<EmojiData> {
  const language = locale === 'es' ? 'es' : locale === 'ko' ? 'ko' : 'en';
  const [{ default: entries }, { default: messages }] =
    await catalogs[language]();
  const groups = messages.groups.filter((group) => group.key !== 'component');
  const categoryIds = new Set(groups.map((group) => group.order));
  const emojis = entries.flatMap((entry) => {
    const category = entry.group;
    if (category === undefined || !categoryIds.has(category)) return [];

    const skins = entry.skins?.map((skin) => skin.emoji);
    const singleToneVariants = entry.skins?.filter(
      (skin) => typeof skin.tone === 'number'
    );
    const variants =
      entry.skins?.filter((skin) => Array.isArray(skin.tone)) ?? [];
    return [
      {
        emoji: entry.emoji,
        category,
        label: entry.label,
        version: entry.version,
        tags: [...(entry.tags ?? []), entry.emoji, ...(skins ?? [])],
        skins:
          singleToneVariants &&
          (Object.fromEntries(
            singleToneVariants.map((skin) => [
              skinTones[Number(skin.tone) - 1],
              skin.emoji,
            ])
          ) as EmojiData['emojis'][number]['skins']),
      },
      ...variants.map((skin) => ({
        emoji: skin.emoji,
        category,
        label: skin.label,
        version: skin.version,
        tags: [...(entry.tags ?? []), skin.emoji],
      })),
    ];
  });

  return {
    locale: language,
    emojis,
    categories: groups.map((group) => ({
      index: group.order,
      label: group.message,
    })),
    skinTones: Object.fromEntries(
      messages.skinTones.map(({ key, message }) => [key, message])
    ) as EmojiData['skinTones'],
  };
}

export default function ComposerEmojiPicker({
  onSelect,
}: {
  onSelect: (emoji: string) => void;
}) {
  const t = useTranslations('Inbox.composer.emojiPicker');
  const locale = useLocale().split('-')[0] ?? 'en';
  const [loadFailed, setLoadFailed] = useState(false);
  const resolveEmojiData = useCallback<EmojiDataResolver>(
    async (language, options) => {
      try {
        return await loadEmojiData(language);
      } catch (error) {
        if (!options.signal?.aborted) setLoadFailed(true);
        throw error;
      }
    },
    []
  );

  return (
    <EmojiPicker.Root
      columns={8}
      locale={locale}
      resolveEmojiData={resolveEmojiData}
      onEmojiSelect={({ emoji }) => onSelect(emoji)}
    >
      <div className="flex gap-2 border-b p-2">
        <EmojiPicker.Search
          autoFocus
          aria-label={t('search')}
          placeholder={t('search')}
          className="border-input focus-visible:ring-ring h-9 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-2"
        />
        <EmojiPicker.SkinToneSelector
          type="button"
          aria-label={t('skinTone')}
          title={t('skinTone')}
          className="hover:bg-muted focus-visible:ring-ring size-9 shrink-0 rounded-md text-lg outline-none focus-visible:ring-2"
        />
      </div>
      {loadFailed ? (
        <p className="text-muted-foreground p-4" role="status">
          {t('loadError')}
        </p>
      ) : (
        <EmojiPicker.Viewport className="relative h-64 max-h-[40dvh] overflow-y-auto overscroll-contain">
          <EmojiPicker.Loading
            className="text-muted-foreground block p-4"
            role="status"
          >
            {t('loading')}
          </EmojiPicker.Loading>
          <EmojiPicker.Empty>
            <p className="text-muted-foreground p-4" role="status">
              {t('empty')}
            </p>
          </EmojiPicker.Empty>
          <EmojiPicker.List className="[&_[frimousse-category-header]]:bg-popover [&_[frimousse-category-header]]:text-muted-foreground [&_[frimousse-emoji][data-active]]:bg-accent px-2 pb-2 [&_[frimousse-category-header]]:px-1 [&_[frimousse-category-header]]:py-1.5 [&_[frimousse-category-header]]:text-xs [&_[frimousse-category-header]]:font-medium [&_[frimousse-category-header]]:first-letter:uppercase [&_[frimousse-emoji]]:aspect-square [&_[frimousse-emoji]]:w-1/8 [&_[frimousse-emoji]]:shrink-0 [&_[frimousse-emoji]]:rounded-md [&_[frimousse-emoji]]:text-xl" />
        </EmojiPicker.Viewport>
      )}
    </EmojiPicker.Root>
  );
}
