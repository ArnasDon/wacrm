'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Building2, LayoutDashboard, LogOut, Package, ShieldCheck, TicketPercent } from 'lucide-react';

import { AuthProvider, useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { ModeToggle } from '@/components/layout/mode-toggle';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/admin', labelKey: 'navDashboard', icon: LayoutDashboard, exact: true },
  { href: '/admin/clients', labelKey: 'navClients', icon: Building2, exact: false },
  { href: '/admin/plans', labelKey: 'navPlans', icon: Package, exact: false },
  { href: '/admin/promos', labelKey: 'navPromos', icon: TicketPercent, exact: false },
] as const;

function AdminNav({ className }: { className?: string }) {
  const t = useTranslations('Platform');
  const pathname = usePathname();
  return (
    <nav className={className} aria-label={t('console')}>
      {NAV.map((item) => {
        const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              active
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <item.icon className="h-4 w-4 shrink-0" />
            {t(item.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}

function AdminShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const router = useRouter();
  const t = useTranslations('Platform');

  useEffect(() => {
    if (!loading && !user) router.push('/login');
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }
  if (!user) return null;

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-card lg:flex">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold text-foreground">{t('console')}</span>
        </div>
        <AdminNav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4" />
        <div className="shrink-0 border-t border-border p-3">
          <p className="truncate px-3 pb-2 text-xs text-muted-foreground" title={user.email ?? ''}>
            {user.email}
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void signOut()}
            className="w-full justify-start gap-3 text-muted-foreground hover:text-foreground"
          >
            <LogOut className="h-4 w-4" />
            {t('signOut')}
          </Button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-6">
          <div className="flex items-center gap-2 lg:hidden">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <span className="text-sm font-semibold text-foreground">{t('console')}</span>
          </div>
          <div className="hidden lg:block" />
          <div className="flex items-center gap-2">
            <ModeToggle />
            <Button
              variant="outline"
              size="sm"
              onClick={() => void signOut()}
              className="lg:hidden"
              aria-label={t('signOut')}
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>
        {/* Mobile nav: a row of links under the header */}
        <AdminNav className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-card px-3 py-2 lg:hidden" />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <AdminShellInner>{children}</AdminShellInner>
    </AuthProvider>
  );
}
