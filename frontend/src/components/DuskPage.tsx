import type { ReactNode } from 'react';
import { DuskBackdrop } from '@/components/DuskBackdrop';
import { Layout } from '@/components/Layout';

export const duskPanel = 'glass border border-[var(--color-rule)]';
export const duskTile = 'rounded-[var(--radius-inner)] border border-[var(--color-rule)] bg-[var(--color-paper)]/75';
export const duskMuted = 'text-sm leading-relaxed text-[var(--color-muted)]';

export function DuskPage({ title, description, children }: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Layout>
      <div className="relative isolate min-h-[calc(100dvh-4rem)] bg-[var(--color-paper)] text-[var(--color-ink)]">
        <DuskBackdrop fullScreen />
        <div className="relative mx-auto max-w-5xl space-y-6 px-4 pb-12 pt-7 sm:px-6 sm:pt-10">
          <header className="space-y-2">
            <h1 className="break-words font-display text-4xl font-medium leading-tight tracking-[var(--tracking-display)] sm:text-5xl">{title}</h1>
            <p className={duskMuted}>{description}</p>
          </header>
          {children}
        </div>
      </div>
    </Layout>
  );
}
