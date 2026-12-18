import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthDialog, authFieldStyle, authLinkStyle } from '@/components/AuthDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '../contexts/AuthContext';

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, createAnonymousSession, isLoading, isAuthenticated } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [action, setAction] = useState<'login' | 'anonymous' | null>(null);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (isAuthenticated && !isLoading) navigate('/', { replace: true });
  }, [isAuthenticated, isLoading, navigate]);

  async function signIn(method: 'login' | 'anonymous') {
    if (isLoading || action) return;
    setError('');
    setAction(method);
    try {
      if (method === 'anonymous') {
        await createAnonymousSession();
        navigate('/chatbot', { replace: true });
      } else {
        await login({ email, password, rememberMe });
        navigate('/', { replace: true });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed. Please try again.');
    } finally {
      setAction(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void signIn('login');
  }

  const busy = isLoading || action !== null;

  return (
    <AuthDialog heading={heading} busy={action !== null} closeLabel="Close sign-in">
      <Dialog.Title ref={heading} tabIndex={-1}
        className="font-display text-3xl font-medium leading-tight tracking-[var(--tracking-display)] outline-none sm:text-4xl">
        Welcome back
      </Dialog.Title>
      <Dialog.Description className="mb-5 mt-2 text-sm text-[var(--color-muted)]">
        Sign in to your Calmify account.
      </Dialog.Description>

      <form onSubmit={handleSubmit} aria-busy={busy} className="space-y-4">
        {error && <p role="alert" className="rounded-[var(--radius-inner)] border border-destructive/40 bg-destructive/15 p-3 text-sm">{error}</p>}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div>
            <Label htmlFor="email" className="mb-2 block text-[var(--color-ink-2)]">Email</Label>
            <Input id="email" type="email" autoComplete="username" value={email} required
              className={authFieldStyle} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <div className="relative">
            <Label htmlFor="password" className="mb-2 block text-[var(--color-ink-2)]">Password</Label>
            <Input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} required
              className={`${authFieldStyle} pr-11`} onChange={(event) => setPassword(event.target.value)} />
            <Button type="button" variant="ghost" size="icon" onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute bottom-0 right-0 h-11 w-11 rounded-[var(--radius-inner)] text-[var(--color-muted)]">
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          </div>
          <label className="flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
            <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)}
              className="h-4 w-4 accent-[var(--color-accent)]" />
            Remember me
          </label>
        </fieldset>

        <Button type="submit" disabled={busy}
          className="h-11 w-full rounded-[var(--radius-pill)] bg-[var(--color-accent)] font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hi)]">
          {action === 'login' ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> Signing in…</>
            : <>Sign in <ArrowRight aria-hidden="true" /></>}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void signIn('anonymous')}
          className="h-11 w-full rounded-[var(--radius-pill)] border-[var(--color-rule)] bg-transparent text-[var(--color-ink)] hover:bg-[var(--color-paper-3)] hover:text-[var(--color-ink)]">
          {action === 'anonymous' ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> Creating session…</>
            : 'Continue anonymously'}
        </Button>
      </form>
      <p className="mt-5 border-t border-[var(--color-rule)] pt-4 text-center text-sm text-[var(--color-muted)]">
        Don’t have an account? <Link to="/register" className={authLinkStyle}>Sign up</Link>
      </p>
    </AuthDialog>
  );
}
