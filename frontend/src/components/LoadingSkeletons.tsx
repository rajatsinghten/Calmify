import React from 'react';
import { Skeleton } from './ui/skeleton';
import { Card, CardContent, CardHeader } from './ui/card';

/**
 * Full-page shell skeleton used while authentication resolves in route guards.
 */
export const AppShellSkeleton: React.FC = () => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading Calmify"
    className="min-h-screen bg-background flex flex-col"
  >
    <span className="sr-only">Loading…</span>
    {/* Top nav skeleton */}
    <div className="h-16 border-b border-border/70 px-4 sm:px-6 flex items-center justify-between">
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-8 rounded-full" />
        <Skeleton className="h-5 w-24 rounded-md" />
      </div>
      <div className="hidden sm:flex items-center gap-4">
        <Skeleton className="h-4 w-16 rounded-md" />
        <Skeleton className="h-4 w-20 rounded-md" />
        <Skeleton className="h-4 w-16 rounded-md" />
      </div>
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-20 rounded-full" />
        <Skeleton className="h-8 w-8 rounded-full" />
      </div>
    </div>

    {/* Main content skeleton */}
    <div className="flex-1 container mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      <div className="space-y-3 max-w-2xl">
        <Skeleton className="h-8 w-2/3 rounded-lg" />
        <Skeleton className="h-4 w-full rounded-md" />
        <Skeleton className="h-4 w-4/5 rounded-md" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i} className="border-border/60 bg-card/70">
            <CardHeader className="space-y-2 pb-3">
              <Skeleton className="h-5 w-1/2 rounded-md" />
              <Skeleton className="h-3.5 w-3/4 rounded-md" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-20 w-full rounded-lg" />
              <Skeleton className="h-9 w-28 rounded-md" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  </div>
);

/**
 * Compact session card list skeleton used in sidebars, session lists, and queues.
 */
export const SessionListSkeleton: React.FC<{ count?: number; label?: string }> = ({
  count = 3,
  label = 'Loading sessions…',
}) => (
  <div role="status" aria-busy="true" aria-label={label} className="space-y-3">
    <span className="sr-only">{label}</span>
    {Array.from({ length: count }).map((_, i) => (
      <Card key={i} className="border-border/60 bg-card/70">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1 min-w-0">
              <Skeleton className="h-4 w-2/3 rounded-md" />
              <Skeleton className="h-3 w-1/2 rounded-md" />
            </div>
            <Skeleton className="h-5 w-16 rounded-full shrink-0" />
          </div>
          <div className="flex items-center justify-between pt-1">
            <Skeleton className="h-3 w-24 rounded-md" />
            <Skeleton className="h-8 w-24 rounded-md" />
          </div>
        </CardContent>
      </Card>
    ))}
  </div>
);

/**
 * Sidebar chat history skeleton for ChatbotPage.
 */
export const ChatHistorySkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div role="status" aria-busy="true" aria-label="Loading chat history…" className="space-y-2 px-1">
    <span className="sr-only">Loading chat history…</span>
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="rounded-lg border border-border/50 bg-card/50 p-3 space-y-2">
        <Skeleton className="h-3.5 w-4/5 rounded-md" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-2.5 w-16 rounded-md" />
          <Skeleton className="h-2.5 w-12 rounded-md" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * Dusk-styled session skeleton for GuidedFlow pages (MySessionsPage, SupportRequestFlow).
 */
export const DuskSessionsSkeleton: React.FC<{ count?: number; label?: string }> = ({
  count = 3,
  label = 'Loading sessions…',
}) => (
  <div role="status" aria-busy="true" aria-label={label} className="space-y-3 py-1">
    <span className="sr-only">{label}</span>
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={i}
        className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-3"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2 flex-1">
            <Skeleton className="h-5 w-48 rounded-md" />
            <Skeleton className="h-3.5 w-32 rounded-md" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full shrink-0" />
        </div>
        <div className="flex items-center justify-between pt-1">
          <Skeleton className="h-3.5 w-28 rounded-md" />
          <Skeleton className="h-9 w-28 rounded-full" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * Questionnaire / Assessment loading skeleton.
 */
export const QuestionnaireSkeleton: React.FC<{ label?: string }> = ({
  label = 'Loading assessment…',
}) => (
  <div
    role="status"
    aria-busy="true"
    aria-label={label}
    className="max-w-3xl mx-auto px-4 py-8 space-y-6"
  >
    <span className="sr-only">{label}</span>
    <div className="space-y-2">
      <Skeleton className="h-7 w-56 rounded-lg" />
      <Skeleton className="h-4 w-80 max-w-full rounded-md" />
    </div>

    <div className="space-y-2">
      <div className="flex justify-between">
        <Skeleton className="h-3 w-24 rounded-md" />
        <Skeleton className="h-3 w-12 rounded-md" />
      </div>
      <Skeleton className="h-2 w-full rounded-full" />
    </div>

    <Card className="border-border/60 bg-card/70">
      <CardHeader className="space-y-3">
        <Skeleton className="h-5 w-3/4 rounded-md" />
        <Skeleton className="h-4 w-1/2 rounded-md" />
      </CardHeader>
      <CardContent className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
        <div className="flex justify-between pt-4">
          <Skeleton className="h-10 w-24 rounded-md" />
          <Skeleton className="h-10 w-28 rounded-md" />
        </div>
      </CardContent>
    </Card>
  </div>
);

/**
 * Peer / Counselor dashboard loading skeleton.
 */
export const DashboardSkeleton: React.FC = () => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading dashboard…"
    className="container mx-auto px-4 py-6 max-w-7xl space-y-6"
  >
    <span className="sr-only">Loading dashboard…</span>
    <div className="space-y-2">
      <Skeleton className="h-8 w-64 rounded-lg" />
      <Skeleton className="h-4 w-80 max-w-full rounded-md" />
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Card key={i} className="border-border/60 bg-card/70">
          <CardContent className="p-5 flex items-center justify-between">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-24 rounded-md" />
              <Skeleton className="h-7 w-12 rounded-md" />
            </div>
            <Skeleton className="h-10 w-10 rounded-full" />
          </CardContent>
        </Card>
      ))}
    </div>

    <div className="flex gap-2">
      <Skeleton className="h-9 w-28 rounded-md" />
      <Skeleton className="h-9 w-36 rounded-md" />
      <Skeleton className="h-9 w-28 rounded-md" />
    </div>

    <SessionListSkeleton count={3} label="Loading dashboard sessions…" />
  </div>
);

/**
 * Session details + chat thread loading skeleton.
 */
export const SessionDetailsSkeleton: React.FC = () => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading session…"
    className="max-w-5xl mx-auto px-4 py-6 space-y-6"
  >
    <span className="sr-only">Loading session…</span>
    <div className="flex items-center justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-7 w-56 rounded-lg" />
        <Skeleton className="h-4 w-40 rounded-md" />
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-7 w-20 rounded-full" />
        <Skeleton className="h-9 w-28 rounded-md" />
      </div>
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <Card className="lg:col-span-2 border-border/60 bg-card/70">
        <CardHeader className="border-b border-border/50 pb-3">
          <Skeleton className="h-5 w-36 rounded-md" />
        </CardHeader>
        <CardContent className="p-4 space-y-4">
          <div className="flex justify-start">
            <Skeleton className="h-14 w-3/5 rounded-2xl rounded-tl-sm" />
          </div>
          <div className="flex justify-end">
            <Skeleton className="h-12 w-1/2 rounded-2xl rounded-tr-sm" />
          </div>
          <div className="flex justify-start">
            <Skeleton className="h-16 w-2/3 rounded-2xl rounded-tl-sm" />
          </div>
          <div className="pt-4 flex gap-2">
            <Skeleton className="h-10 flex-1 rounded-md" />
            <Skeleton className="h-10 w-20 rounded-md" />
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/60 bg-card/70">
        <CardHeader className="pb-3">
          <Skeleton className="h-5 w-32 rounded-md" />
        </CardHeader>
        <CardContent className="space-y-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-4 w-36 rounded-md" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  </div>
);

/**
 * Admin analytics page loading skeleton.
 */
export const AnalyticsSkeleton: React.FC = () => (
  <div role="status" aria-busy="true" aria-label="Loading analytics…" className="space-y-6">
    <span className="sr-only">Loading analytics…</span>
    <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
      {Array.from({ length: 4 }).map((_, i) => (
        <Card key={i} className="border-border/60 bg-card/70">
          <CardContent className="p-6 flex items-center justify-between">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-24 rounded-md" />
              <Skeleton className="h-8 w-16 rounded-md" />
              <Skeleton className="h-3 w-20 rounded-md" />
            </div>
            <Skeleton className="h-10 w-10 rounded-full" />
          </CardContent>
        </Card>
      ))}
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {Array.from({ length: 2 }).map((_, i) => (
        <Card key={i} className="border-border/60 bg-card/70">
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-44 rounded-md" />
            <Skeleton className="h-3.5 w-64 rounded-md" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64 w-full rounded-lg" />
          </CardContent>
        </Card>
      ))}
    </div>
  </div>
);

/**
 * Dark-theme-matched skeleton grid for CounselorNotesPage.
 */
export const NotesGridSkeleton: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <>
    {Array.from({ length: count }).map((_, index) => (
      <Card key={index} className="border-border/60 bg-card/70" aria-hidden="true">
        <CardContent className="p-5 space-y-3">
          <Skeleton className="h-5 w-3/4 rounded-md" />
          <Skeleton className="h-3.5 w-1/2 rounded-md" />
          <Skeleton className="h-16 w-full rounded-lg" />
          <div className="flex gap-2 pt-1">
            <Skeleton className="h-6 w-16 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
        </CardContent>
      </Card>
    ))}
  </>
);
