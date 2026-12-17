'use client';

// ============================================================
// Segundo factor — opcional, y se activa aquí.
//
// La versión anterior lo imponía a todo admin y owner, y el día del
// despliegue dejó al owner del proyecto delante de un QR sin más salida
// que escanearlo. Ahora es una decisión de cada persona: quien no lo
// active entra con normalidad.
//
// La inscripción vive en /mfa (QR, clave manual y verificación), así
// que esta tarjeta no la duplica: enseña el estado y lleva allí. Una
// segunda implementación del mismo flujo es una segunda oportunidad de
// que se desincronicen.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { authErrorKey } from '@/lib/i18n/errors';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

export function MfaCard() {
  const t = useTranslations('Settings.security.mfaCard');
  const tErrors = useTranslations('Ui.errors');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await createClient().auth.mfa.listFactors();
    if (error) {
      setEnabled(false);
      return;
    }
    setEnabled((data?.totp ?? []).some((f) => f.status === 'verified'));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const disable = async () => {
    setWorking(true);
    try {
      const supabase = createClient();
      const { data, error: listErr } = await supabase.auth.mfa.listFactors();
      if (listErr) throw listErr;

      for (const factor of data?.totp ?? []) {
        const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
        // Desinscribir un factor verificado exige aal2. Quien está aquí
        // ya lo superó al entrar, así que un fallo es real y se dice.
        if (error) throw error;
      }
      setEnabled(false);
      setConfirming(false);
      toast.success(t('disabledToast'));
    } catch (err) {
      toast.error(tErrors(authErrorKey(err as { message?: string })));
    }
    setWorking(false);
  };

  return (
    <>
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            {enabled ? (
              <ShieldCheck className="h-4 w-4 text-primary" />
            ) : (
              <ShieldOff className="h-4 w-4 text-muted-foreground" />
            )}
            {t('title')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {enabled
              ? t('enabledDesc')
              : t('disabledDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {enabled === null ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : enabled ? (
            <Button
              variant="outline"
              data-testid="mfa-disable"
              onClick={() => setConfirming(true)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {t('disable')}
            </Button>
          ) : (
            <Link href="/mfa?next=%2Fsettings%3Ftab%3Dsecurity">
              <Button
                data-testid="mfa-enable"
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {t('enable')}
              </Button>
            </Link>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              {t('confirmTitle')}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('confirmDesc')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirming(false)}
              disabled={working}
              className="border-border text-muted-foreground"
            >
              {t('cancel')}
            </Button>
            <Button onClick={disable} disabled={working}>
              {working ? t('disabling') : t('disable')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
