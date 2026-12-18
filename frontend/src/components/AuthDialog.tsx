import type { ReactNode, RefObject } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { DuskBackdrop } from '@/components/DuskBackdrop';
import './auth-dialog.css';

export const authFieldStyle = 'auth-field h-11 rounded-[var(--radius-inner)] border-[var(--color-rule)] focus-visible:ring-[var(--color-focus)]';
export const authLinkStyle = 'rounded-sm font-medium text-[var(--color-accent)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus)]';

export function AuthDialog({ children, heading, busy, width = 'standard', closeLabel = 'Close sign-up' }: {
  children: ReactNode;
  heading: RefObject<HTMLHeadingElement>;
  busy: boolean;
  width?: 'standard' | 'wide';
  closeLabel?: string;
}) {
  const navigate = useNavigate();

  return (
    <main className="min-h-dvh bg-[var(--color-paper)] text-[var(--color-ink)]">
      <DuskBackdrop fullScreen />
      <Dialog.Root open onOpenChange={(open) => {
        if (!open && !busy) navigate('/', { replace: true });
      }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-paper)]/20" />
          <Dialog.Content
            onPointerDownOutside={(event) => event.preventDefault()}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              heading.current?.focus();
            }}
            className={`glass fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] ${width === 'wide' ? 'max-w-[34rem]' : 'max-w-md'} -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain border border-[var(--color-rule)] px-5 py-6 text-[var(--color-ink)] sm:px-8 sm:py-7`}
          >
            <div className="mb-6 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img src="/meditation-white.png" alt="" className="h-6 w-6 object-contain" />
                <span className="font-display text-lg">Calmify</span>
              </div>
              <Dialog.Close asChild>
                <Button type="button" variant="ghost" size="icon" disabled={busy}
                  className="rounded-full text-[var(--color-muted)]" aria-label={closeLabel}>
                  <X aria-hidden="true" />
                </Button>
              </Dialog.Close>
            </div>
            {children}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}
