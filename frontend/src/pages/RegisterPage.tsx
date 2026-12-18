import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthDialog, authFieldStyle as fieldStyle, authLinkStyle as linkStyle } from '@/components/AuthDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '../contexts/AuthContext';
import './register.css';

const steps = [
  { label: 'About you', title: 'Let’s start with you', description: 'Tell us what you’d like to be called.' },
  { label: 'Account', title: 'Set up your account', description: 'Choose how you’ll sign in to Calmify.' },
  { label: 'Review', title: 'Review and create', description: 'Take a moment to review our terms and privacy policy.' }
];

function Field({ label, id, className, ...props }: ComponentProps<typeof Input> & { label: string; id: string }) {
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-2 block text-[var(--color-ink-2)]">{label}</Label>
      <Input id={id} name={id} className={fieldStyle} {...props} />
    </div>
  );
}

function PasswordField({ id, label, value, onChange }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Label htmlFor={id} className="mb-2 block text-[var(--color-ink-2)]">{label}</Label>
      <Input id={id} name={id} type={visible ? 'text' : 'password'} autoComplete="new-password"
        value={value} onChange={(event) => onChange(event.target.value)} required className={`${fieldStyle} pr-11`} />
      <Button type="button" variant="ghost" size="icon"
        className="absolute bottom-0 right-0 h-11 w-11 rounded-[var(--radius-inner)] text-[var(--color-muted)]"
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  );
}

export default function RegisterPage() {
  const navigate = useNavigate();
  const { register, isLoading, isAuthenticated } = useAuth();
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<'forward' | 'back'>('forward');
  const [error, setError] = useState('');
  const [contactOpen, setContactOpen] = useState(false);
  const [form, setForm] = useState({
    firstName: '', lastName: '', preferredName: '', age: '',
    email: '', password: '', confirmPassword: '',
    contactName: '', contactRelationship: '', contactPhone: '',
    agreedToTerms: false, agreedToPrivacy: false
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const lastStep = step === steps.length - 1;
  const current = steps[step];

  useEffect(() => {
    if (isAuthenticated && !isLoading) navigate('/', { replace: true });
  }, [isAuthenticated, isLoading, navigate]);

  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const textField = (field: keyof typeof form) => ({
    value: String(form[field]),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      setForm((previous) => ({ ...previous, [field]: event.target.value }));
    }
  });

  const goTo = (nextStep: number) => {
    setError('');
    setDirection(nextStep < step ? 'back' : 'forward');
    setStep(nextStep);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading || submitting.current) return;
    setError('');

    if (step === 1) {
      if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(form.password)) {
        setError('Use at least 8 characters, with an uppercase letter, a lowercase letter, and a number.');
        document.getElementById('password')?.focus();
        return;
      }
      if (form.password !== form.confirmPassword) {
        setError('Passwords do not match.');
        document.getElementById('confirmPassword')?.focus();
        return;
      }
    }

    if (!lastStep) {
      goTo(step + 1);
      return;
    }

    submitting.current = true;
    setIsSubmitting(true);
    try {
      await register({
        username: 'member_' + Array.from(crypto.getRandomValues(new Uint8Array(10)), byte => byte.toString(16).padStart(2, '0')).join(''),
        email: form.email.trim(),
        password: form.password,
        role: 'patient',
        profile: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          preferredName: form.preferredName.trim() || undefined,
          age: form.age ? Number(form.age) : undefined,
          emergencyContact: form.contactName.trim() ? {
            name: form.contactName.trim(),
            relationship: form.contactRelationship.trim(),
            phone: form.contactPhone.trim()
          } : undefined
        },
        agreedToTerms: form.agreedToTerms,
        agreedToPrivacy: form.agreedToPrivacy
      });
      navigate('/', { replace: true });
    } catch (cause: unknown) {
      if (cause instanceof Error && /username|email/i.test(cause.message)) goTo(1);
      setError(cause instanceof Error ? cause.message : 'Registration failed. Please try again.');
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AuthDialog width="wide" busy={isSubmitting} heading={heading}>
    <div className="mb-6">
      <div role="progressbar" aria-label="Sign-up progress" aria-valuemin={0} aria-valuemax={steps.length}
        aria-valuenow={step + 1} aria-valuetext={`Step ${step + 1} of ${steps.length}`}
        className="h-1.5 overflow-hidden rounded-full bg-[var(--color-paper-3)]">
        <div className="register-progress h-full origin-left rounded-full bg-[var(--color-accent)]"
          style={{ transform: `scaleX(${(step + 1) / steps.length})` }} />
      </div>
      <ol aria-label="Sign-up steps" className="mt-3 grid grid-cols-3 gap-2 text-xs sm:text-sm">
        {steps.map(({ label }, index) => (
          <li key={label} aria-current={step === index ? 'step' : undefined}
            className={`flex items-center gap-1.5 ${index <= step ? 'text-[var(--color-accent)]' : 'text-[var(--color-muted)]'}`}>
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-current text-[10px]">
              {index < step ? <Check size={12} aria-hidden="true" /> : index + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>
    </div>

    <form onSubmit={handleSubmit} aria-busy={isSubmitting}>
      <div key={step} className="register-step" data-direction={direction}>
        <Dialog.Title ref={heading} tabIndex={-1}
          className="font-display text-3xl font-medium leading-tight tracking-[var(--tracking-display)] outline-none sm:text-4xl">
          {current.title}
        </Dialog.Title>
        <Dialog.Description className="mb-5 mt-2 text-sm text-[var(--color-muted)]">
          {current.description}
        </Dialog.Description>
        {error && <p role="alert" className="mb-4 rounded-[var(--radius-inner)] border border-destructive/40 bg-destructive/15 p-3 text-sm text-[var(--color-ink)]">{error}</p>}

        <fieldset disabled={isLoading || isSubmitting} className="min-w-0">
          <legend className="sr-only">{current.label}</legend>
          {step === 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="firstName" maxLength={60} label="First name" autoComplete="given-name" required pattern=".*\S.*" {...textField('firstName')} />
              <Field id="lastName" maxLength={60} label="Last name" autoComplete="family-name" {...textField('lastName')} />
              <Field id="preferredName" maxLength={60} label="Preferred name" autoComplete="nickname" placeholder="Optional" {...textField('preferredName')} />
              <Field id="age" label="Age" type="number" min={13} max={120} placeholder="Optional" {...textField('age')} />
            </div>
          )}
          {step === 1 && (
            <div className="space-y-4">
              <Field id="email" label="Email" type="email" autoComplete="email" required {...textField('email')} />
              <div className="grid gap-4 sm:grid-cols-2">
                <PasswordField id="password" label="Password" value={form.password}
                  onChange={(password) => setForm((previous) => ({ ...previous, password }))} />
                <PasswordField id="confirmPassword" label="Confirm password" value={form.confirmPassword}
                  onChange={(confirmPassword) => setForm((previous) => ({ ...previous, confirmPassword }))} />
              </div>
              <p className="text-xs leading-relaxed text-[var(--color-muted)]">Use 8 or more characters, with uppercase, lowercase, and a number.</p>
            </div>
          )}
          {lastStep && (
            <div className="space-y-4">
              <details open={contactOpen} onToggle={(event) => setContactOpen(event.currentTarget.open)}
                className="group rounded-[var(--radius-inner)] border border-[var(--color-rule)] bg-[var(--color-paper)]/45">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-[var(--radius-inner)] px-3 py-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-focus)] [&::-webkit-details-marker]:hidden">
                  <span>Emergency contact <span className="ml-1 text-xs text-[var(--color-muted)]">Optional</span></span>
                  <ChevronDown size={16} aria-hidden="true" className="motion-safe:transition-transform group-open:rotate-180" />
                </summary>
                <div className="grid gap-3 px-3 pb-3 sm:grid-cols-2">
                  <Field id="contactName" label="Contact name" {...textField('contactName')} />
                  <Field id="contactRelationship" label="Relationship" {...textField('contactRelationship')} />
                  <Field id="contactPhone" label="Contact phone" type="tel" className="sm:col-span-2" {...textField('contactPhone')} />
                </div>
              </details>
              <div className="space-y-3 text-sm text-[var(--color-ink-2)]">
                {([
                  ['agreedToTerms', '/terms', 'Terms of Service'],
                  ['agreedToPrivacy', '/privacy', 'Privacy Policy']
                ] as const).map(([field, path, label]) => (
                  <div key={field} className="flex items-start gap-2.5">
                    <input id={field} type="checkbox" required checked={form[field]}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                      onChange={(event) => setForm((previous) => ({ ...previous, [field]: event.target.checked }))} />
                    <span>
                      <label htmlFor={field}>I agree to the </label>
                      <Link to={path} target="_blank" rel="noopener noreferrer" className={linkStyle}>{label}</Link>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </fieldset>
      </div>

      <div className="mt-6 flex items-center gap-3">
        {step > 0 && (
          <Button type="button" variant="outline" onClick={() => goTo(step - 1)}
            disabled={isSubmitting} className="h-11 gap-2 rounded-[var(--radius-pill)] border-[var(--color-rule)] bg-transparent px-4 text-[var(--color-ink)] hover:bg-[var(--color-paper-3)]">
            <ArrowLeft size={16} aria-hidden="true" /> Back
          </Button>
        )}
        <Button type="submit" disabled={isLoading || isSubmitting}
          className="h-11 flex-1 gap-2 rounded-[var(--radius-pill)] bg-[var(--color-accent)] px-5 font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hi)]">
          {isSubmitting ? <><Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" /> Creating account…</>
            : <>{lastStep ? 'Create account' : 'Continue'} <ArrowRight size={16} aria-hidden="true" /></>}
        </Button>
      </div>
    </form>
    <p className="mt-5 border-t border-[var(--color-rule)] pt-4 text-center text-sm text-[var(--color-muted)]">
      Already have an account? <Link to="/login" className={linkStyle}>Sign in</Link>
    </p>
    </AuthDialog>
  );
}
