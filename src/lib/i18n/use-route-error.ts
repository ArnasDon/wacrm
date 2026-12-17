'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { routeErrorKey } from './errors';

/** La frase para lo que respondió una de nuestras rutas, en el idioma de la persona. */
export function useRouteError() {
  const errors = useTranslations('Ui.errors');
  const ai = useTranslations('AiCommercial.status.errors');
  return useCallback(
    (response: { status: number }, payload?: { code?: unknown } | null): string => {
      const found = routeErrorKey(response.status, payload?.code);
      return 'ai' in found ? ai(found.ai) : errors(found.key);
    },
    [errors, ai],
  );
}
