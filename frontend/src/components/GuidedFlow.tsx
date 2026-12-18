import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Layout } from '@/components/Layout';
import { DuskBackdrop } from '@/components/DuskBackdrop';
import '@/pages/register.css';

export const flowPrimary = 'h-11 rounded-[var(--radius-pill)] bg-[var(--color-accent)] px-5 font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hi)]';
export const flowSecondary = 'h-11 rounded-[var(--radius-pill)] border-[var(--color-rule)] bg-transparent px-5 text-[var(--color-ink)] hover:bg-[var(--color-paper-3)] hover:text-[var(--color-ink)]';
export const flowOption = 'flex cursor-pointer items-start gap-3 rounded-[var(--radius-inner)] border border-[var(--color-rule)] bg-[var(--color-paper)]/65 p-3 text-sm text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-paper-3)] has-[:checked]:border-[var(--color-accent)] has-[:checked]:bg-[var(--color-paper-3)]';

export function GuidedFlow({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <Layout>
      <div className="relative isolate min-h-[calc(100dvh-4rem)] bg-[var(--color-paper)] px-4 py-6 text-[var(--color-ink)] sm:py-10">
        <DuskBackdrop fullScreen />
        <div className={cn('glass relative mx-auto w-full border border-[var(--color-rule)] p-5 sm:p-8', wide ? 'max-w-3xl' : 'max-w-xl')}>
          {children}
        </div>
      </div>
    </Layout>
  );
}

export function FlowProgress({ value, label, detail }: { value: number; label: string; detail: string }) {
  return (
    <div className="mb-6">
      <div className="mb-2 flex flex-wrap justify-between gap-x-3 text-sm text-[var(--color-muted)]">
        <span>{detail}</span>
        <span>{value}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-paper-3)]"
        role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={`${detail}, ${value}%`}>
        <div className="register-progress h-full origin-left rounded-full bg-[var(--color-accent)]"
          style={{ transform: `scaleX(${value / 100})` }} />
      </div>
    </div>
  );
}
