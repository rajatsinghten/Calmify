import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Loader2, MessageCircle } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { authFieldStyle, authLinkStyle } from '@/components/AuthDialog';
import { FlowProgress, GuidedFlow, flowOption, flowPrimary, flowSecondary } from '@/components/GuidedFlow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { apiService, type Session } from '@/services/api';

const priorities = [
  { value: 'mild', label: 'Mild', description: 'I’d like someone to talk to.' },
  { value: 'moderate', label: 'Moderate', description: 'I’m having a tough time.' },
  { value: 'severe', label: 'Severe', description: 'I’m struggling and would like support soon.' },
  { value: 'critical', label: 'Critical', description: 'I need urgent support.' }
] as const;

type HelperType = 'peer' | 'counselor';
type Severity = typeof priorities[number]['value'];
type CrisisRequest = { fromCrisisDetection?: boolean; crisisInfo?: { confidence?: number }; conversationId?: string };

const steps = ['Tell us what you need', 'Set the priority', 'Review your request'];

export default function SupportRequestFlow({ helperType, crisisRequest }: {
  helperType: HelperType;
  crisisRequest?: CrisisRequest;
}) {
  const navigate = useNavigate();
  const { user, isAuthenticated, isLoading } = useAuth();
  const isPeer = helperType === 'peer';
  const flowName = isPeer ? 'Peer Support' : 'Counselor Sessions';
  const responder = isPeer ? 'peer supporter' : 'counselor';
  const fromCrisis = !isPeer && Boolean(crisisRequest?.fromCrisisDetection);
  const [title, setTitle] = useState(fromCrisis ? 'Critical - Crisis Support Needed' : '');
  const [description, setDescription] = useState(() => fromCrisis ? [
    'Crisis indicators were detected in an AI chat.',
    typeof crisisRequest?.crisisInfo?.confidence === 'number' ? `Crisis confidence: ${crisisRequest.crisisInfo.confidence}%` : '',
    crisisRequest?.conversationId ? `Conversation ID: ${crisisRequest.conversationId}` : ''
  ].filter(Boolean).join('\n') : '');
  const [severity, setSeverity] = useState<Severity>(fromCrisis ? 'critical' : 'mild');
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState('forward');
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const requestPending = useRef(false);
  const review = step === steps.length - 1;

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || user?.role !== 'patient') return;
    let current = true;
    apiService.getMySessions().then((response) => {
      if (!current) return;
      setActiveSession(response.sessions?.find((session) =>
        session.helperType === helperType && ['waiting', 'active'].includes(session.status)
      ) ?? null);
    }).catch(() => { if (current) setCheckFailed(true); })
      .finally(() => { if (current) setChecking(false); });
    return () => { current = false; };
  }, [isLoading, isAuthenticated, user?._id, user?.role, helperType, checkAttempt]);

  useEffect(() => {
    heading.current?.focus();
  }, [step, checking, activeSession]);

  function move(next: number) {
    setError('');
    setDirection(next < step ? 'back' : 'forward');
    setStep(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current) return;
    if (!title.trim()) {
      move(0);
      setError('Enter a short title for your request.');
      return;
    }
    if (!review) {
      move(step + 1);
      return;
    }
    requestPending.current = true;
    setLoading(true);
    setError('');
    try {
      const response = await apiService.createSession({
        helperType, severity, title: title.trim(), description: description.trim() || undefined
      });
      setActiveSession(response.session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send your request. Please try again.');
    } finally {
      requestPending.current = false;
      setLoading(false);
    }
  }

  return (
    <GuidedFlow>
      <h1 className="mb-5 font-display text-2xl font-medium sm:text-3xl">{flowName}</h1>
      {checking ? (
        <p role="status" className="flex items-center gap-2 text-[var(--color-muted)]">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Checking your sessions…
        </p>
      ) : checkFailed ? (
        <div className="space-y-4">
          <p role="alert">We couldn’t check your existing sessions.</p>
          <Button className={flowPrimary} onClick={() => {
            setChecking(true);
            setCheckFailed(false);
            setCheckAttempt((attempt) => attempt + 1);
          }}>Try again</Button>
        </div>
      ) : activeSession ? (
        <div className="register-step space-y-4">
          <h2 ref={heading} tabIndex={-1} className="font-display text-xl outline-none">
            {activeSession.title || 'Your support session'}
          </h2>
          <p role="status" className="text-sm text-[var(--color-muted)]">
            {activeSession.status === 'waiting' ? `Waiting for a ${responder}.` : 'Your session is active.'}
          </p>
          {activeSession.description && <p className="whitespace-pre-wrap break-words">{activeSession.description}</p>}
          <Button className={flowPrimary} onClick={() => navigate(`/session/${activeSession._id}`)}>
            <MessageCircle aria-hidden="true" /> {activeSession.status === 'waiting' ? 'Check status' : 'Continue session'}
          </Button>
        </div>
      ) : (
        <>
          <FlowProgress value={Math.round((step + 1) * 100 / steps.length)}
            label={`${flowName} request progress`} detail={`Step ${step + 1} of ${steps.length}`} />
          <form onSubmit={submit} aria-busy={loading}>
            <div key={step} className="register-step space-y-4" data-direction={direction}>
              <h2 ref={heading} tabIndex={-1} className="font-display text-3xl font-medium outline-none">{steps[step]}</h2>
              {error && <p role="alert" className="rounded-[var(--radius-inner)] border border-destructive/40 bg-destructive/15 p-3 text-sm">{error}</p>}
              {step === 0 && (
                <>
                  {fromCrisis && <p className="text-sm text-[var(--color-ink-2)]">Your request has been filled in from the AI chat. If you need immediate help, visit <Link to="/crisis" className={authLinkStyle}>crisis resources</Link>.</p>}
                  <div className="space-y-2">
                    <Label htmlFor="support-title">What would you like support with?</Label>
                    <Input id="support-title" className={authFieldStyle} maxLength={100}
                      placeholder="Give your request a short title" value={title} onChange={(event) => setTitle(event.target.value)} required />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="support-description">Anything else you’d like to share? (Optional)</Label>
                    <Textarea id="support-description" className="auth-field rounded-[var(--radius-inner)] border-[var(--color-rule)]"
                      rows={4} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} />
                  </div>
                </>
              )}
              {step === 1 && (
                <fieldset className="grid gap-2">
                  <legend className="mb-3 text-sm text-[var(--color-muted)]">How soon would you like support?</legend>
                  {priorities.map((priority) => (
                    <label key={priority.value} className={flowOption}>
                      <input className="mt-0.5 accent-[var(--color-accent)]" type="radio" name="severity" value={priority.value}
                        checked={severity === priority.value} onChange={() => setSeverity(priority.value)} />
                      <span><span className="block font-medium text-[var(--color-ink)]">{priority.label}</span>{priority.description}</span>
                    </label>
                  ))}
                  {severity === 'critical' && <p className="mt-2 text-sm">If you need immediate help, use the <Link to="/crisis" className={authLinkStyle}>crisis resources</Link>.</p>}
                </fieldset>
              )}
              {review && (
                <dl className="space-y-3 break-words rounded-[var(--radius-inner)] border border-[var(--color-rule)] bg-[var(--color-paper)]/65 p-4 text-sm">
                  <div><dt className="text-[var(--color-muted)]">Title</dt><dd>{title.trim()}</dd></div>
                  {description.trim() && <div><dt className="text-[var(--color-muted)]">Details</dt><dd className="whitespace-pre-wrap">{description.trim()}</dd></div>}
                  <div><dt className="text-[var(--color-muted)]">Priority</dt><dd className="capitalize">{severity}</dd></div>
                </dl>
              )}
            </div>
            <div className="mt-6 flex gap-3">
              {step > 0 && <Button type="button" variant="outline" className={flowSecondary} onClick={() => move(step - 1)} disabled={loading}>
                <ArrowLeft aria-hidden="true" /> Back
              </Button>}
              <Button type="submit" className={`${flowPrimary} flex-1`} disabled={loading}>
                {loading ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> Sending…</>
                  : <>{review ? 'Send request' : 'Continue'} <ArrowRight aria-hidden="true" /></>}
              </Button>
            </div>
          </form>
        </>
      )}
    </GuidedFlow>
  );
}
