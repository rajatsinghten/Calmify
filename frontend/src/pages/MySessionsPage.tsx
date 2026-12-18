import { useEffect, useState } from 'react';
import { ArrowRight, Calendar, Loader2, MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DuskPage, duskMuted, duskPanel, duskTile } from '@/components/DuskPage';
import { flowPrimary, flowSecondary } from '@/components/GuidedFlow';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { apiService, type Session } from '@/services/api';

const filters = [
  ['all', 'All sessions'], ['waiting', 'Waiting'], ['active', 'Active'],
  ['closed', 'Closed'], ['escalated', 'Escalated'], ['available', 'Available sessions']
] as const;

type Filter = typeof filters[number][0];
type SessionRow = Session & { durationMinutes?: number; activeDurationMinutes?: number };

const helperNames = { chatbot: 'AI assistant', peer: 'Peer support', counselor: 'Counselor' };
const statusStyles = {
  waiting: 'text-[var(--color-accent-2)]',
  active: 'text-[var(--color-accent)]',
  closed: 'text-[var(--color-muted)]',
  escalated: 'text-destructive'
};

export default function MySessionsPage() {
  const { user } = useAuth();
  const helperRole = user?.role === 'peer' || user?.role === 'counselor' ? user.role : undefined;
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [acceptError, setAcceptError] = useState('');
  const [accepting, setAccepting] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const available = filter === 'available';

  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadError(false);
    const request = available
      ? apiService.getAvailableSessions({ helperType: helperRole, limit: 20 })
      : apiService.getMySessions({ status: filter === 'all' ? undefined : filter, limit: 50 });
    request.then(({ sessions: results }) => {
      if (current) setSessions(results ?? []);
    }).catch(() => {
      if (current) {
        setSessions([]);
        setLoadError(true);
      }
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [available, filter, helperRole, refresh]);

  async function accept(session: SessionRow) {
    if (accepting) return;
    setAccepting(session._id);
    setAcceptError('');
    try {
      await apiService.acceptSession(session._id, "Hi! I'm here to help you. How are you feeling right now?");
      setRefresh((value) => value + 1);
    } catch (cause) {
      setAcceptError(cause instanceof Error ? cause.message : 'Could not accept this session.');
    } finally {
      setAccepting(null);
    }
  }

  return (
    <DuskPage title="My Sessions" description={helperRole ? 'Manage your support sessions and check for new requests.' : 'Find your support requests and pick up an existing session.'}>
      <section aria-label="Session list" className={`${duskPanel} space-y-4 p-4 sm:p-6`}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter sessions">
          {filters.filter(([value]) => value !== 'available' || helperRole).map(([value, label]) => (
            <Button key={value} type="button" aria-pressed={filter === value} variant={filter === value ? 'default' : 'outline'}
              className={filter === value ? flowPrimary : flowSecondary}
              onClick={() => {
                if (value !== filter) {
                  setAcceptError('');
                  setLoading(true);
                  setFilter(value);
                }
              }}>{label}</Button>
          ))}
        </div>
        {acceptError && <p role="alert" className="text-sm text-destructive">{acceptError}</p>}
        {available && (
          <Button variant="outline" className={flowSecondary} onClick={() => setRefresh((value) => value + 1)} disabled={loading}>Refresh available sessions</Button>
        )}
        {loading ? (
          <p role="status" className={`${duskMuted} flex items-center gap-2 py-5`}><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Loading sessions…</p>
        ) : loadError ? (
          <div className={`${duskTile} space-y-3 p-5`}>
            <p role="alert">Couldn’t load sessions.</p>
            <Button variant="outline" className={flowSecondary} onClick={() => setRefresh((value) => value + 1)}>Try again</Button>
          </div>
        ) : sessions.length === 0 ? (
          <div className={`${duskTile} space-y-3 p-6`}>
            <MessageCircle className="h-5 w-5 text-[var(--color-accent)]" aria-hidden="true" />
            <h2 className="font-display text-xl">{available ? 'No sessions available' : 'No sessions found'}</h2>
            <p className={duskMuted}>{filter === 'all' ? 'New support requests will appear here.' : 'There are no sessions in this view.'}</p>
            {filter === 'all' && user?.role === 'patient' && <Button asChild className={flowPrimary}><Link to="/peer/request">Request peer support <ArrowRight aria-hidden="true" /></Link></Button>}
          </div>
        ) : (
          <ul className="space-y-3">
            {sessions.map((session) => (
              <li key={session._id} className={`${duskTile} flex flex-wrap items-center justify-between gap-4 p-4`}>
                <div className="min-w-0 flex-1 basis-40 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className={`${statusStyles[session.status]} capitalize`}>{session.status}</span>
                    <span className="text-[var(--color-muted)]">{helperNames[session.helperType]}</span>
                    <span className="capitalize text-[var(--color-muted)]">{session.severity} priority</span>
                  </div>
                  <h2 className="break-words font-display text-xl">{session.title || 'Support session'}</h2>
                  {session.description && <p className={`${duskMuted} line-clamp-2 break-words`}>{session.description}</p>}
                  <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted)]">
                    <Calendar size={13} aria-hidden="true" />
                    <time dateTime={session.createdAt}>{new Date(session.createdAt).toLocaleDateString()}</time>
                    {session.status === 'waiting' && typeof session.waitingMinutes === 'number' && <span>{session.waitingMinutes} min waiting</span>}
                    {session.status === 'active' && typeof session.activeDurationMinutes === 'number' && <span>{session.activeDurationMinutes} min active</span>}
                    {session.status === 'closed' && typeof session.durationMinutes === 'number' && <span>{session.durationMinutes} min</span>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {available && session.status === 'waiting' && <Button type="button" className={flowPrimary} disabled={accepting !== null}
                    onClick={() => void accept(session)}>{accepting === session._id ? 'Accepting…' : 'Accept'}</Button>}
                  <Button asChild variant="outline" className={flowSecondary}>
                    <Link to={`/sessions/${session._id}`}>View session <ArrowRight aria-hidden="true" /></Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </DuskPage>
  );
}
