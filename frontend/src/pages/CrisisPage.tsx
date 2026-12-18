import { AlertTriangle, ArrowUpRight, MapPin, MessageCircle, Phone, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DuskPage, duskMuted, duskPanel, duskTile } from '@/components/DuskPage';
import { flowPrimary, flowSecondary } from '@/components/GuidedFlow';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';

const supportLinks = [
  { label: 'Talk to the AI assistant', to: '/chatbot', icon: MessageCircle },
  { label: 'Request peer support', to: '/peer/request', icon: Users },
  { label: 'Request a counselor', to: '/counselor/request', icon: MessageCircle }
];

const groundingTools = [
  { title: 'Breathing and grounding', text: 'Browse breathing guides and sensory grounding exercises.', action: 'Open meditation', to: '/meditation' },
  { title: 'Recognize a mental health emergency', text: 'Learn when to seek help with the Tele MANAS guide.', action: 'Read the emergency guide', href: 'https://telemanas.mohfw.gov.in/mental-health/mental-emergency' }
];

export default function CrisisPage() {
  const { user } = useAuth();

  return (
    <DuskPage title="Crisis Help" description="Find urgent help, emotional support, and resources for your next step.">
      <section aria-labelledby="immediate-help" className={`${duskPanel} space-y-4 border-destructive/40 p-5 sm:p-7`}>
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
          <div className="space-y-2">
            <h2 id="immediate-help" className="font-display text-2xl font-medium">In immediate danger?</h2>
            <p className={duskMuted}>In India, call 112 for emergency services. If you’re elsewhere, call your local emergency number.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button asChild className="h-11 rounded-[var(--radius-pill)] bg-destructive px-5 text-destructive-foreground hover:bg-destructive/90">
            <a href="tel:112"><Phone aria-hidden="true" /> Call 112</a>
          </Button>
          <Button variant="outline" asChild className={flowSecondary}>
            <a href="https://www.google.com/maps/search/nearest+hospital+emergency+room" target="_blank" rel="noopener noreferrer">
              <MapPin aria-hidden="true" /> Find an emergency room
            </a>
          </Button>
        </div>
      </section>

      <section aria-labelledby="talk-now" className={`${duskPanel} space-y-4 p-5 sm:p-7`}>
        <h2 id="talk-now" className="font-display text-2xl font-medium">Talk to someone now</h2>
        <div className={`${duskTile} flex flex-wrap items-center justify-between gap-4 p-4`}>
          <div>
            <h3 className="font-medium">Tele MANAS</h3>
            <p className={duskMuted}>Free, 24/7 mental health support in India.</p>
            <a href="https://telemanas.mohfw.gov.in/home?oai_link_source=model_response_hotline" className="text-sm text-[var(--color-accent)] underline underline-offset-4">Visit Tele MANAS</a>
          </div>
          <Button asChild className={flowPrimary}>
            <a href="tel:+9114416?oai_link_source=model_response_hotline"><Phone aria-hidden="true" /> Call 14416</a>
          </Button>
        </div>
      </section>

      <section aria-labelledby="more-support" className={`${duskPanel} space-y-4 p-5 sm:p-7`}>
        <h2 id="more-support" className="font-display text-2xl font-medium">Other ways to get support</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {groundingTools.map((resource) => (
            <article key={resource.title} className={`${duskTile} space-y-2 p-4`}>
              <h3 className="font-medium">{resource.title}</h3>
              <p className={duskMuted}>{resource.text}</p>
              {resource.to ? (
                <Link to={resource.to} className="inline-flex items-center gap-1 text-sm text-[var(--color-accent)] underline underline-offset-4">{resource.action}</Link>
              ) : (
                <a href={resource.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-[var(--color-accent)] underline underline-offset-4">
                  {resource.action} <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              )}
            </article>
          ))}
        </div>
        {(!user || user.role === 'patient') && (
          <div className="flex flex-wrap gap-2 pt-1">
            {supportLinks.map(({ label, to, icon: Icon }) => (
              <Button key={to} asChild variant="outline" className={flowSecondary}>
                <Link to={to}><Icon aria-hidden="true" /> {label}</Link>
              </Button>
            ))}
          </div>
        )}
      </section>
    </DuskPage>
  );
}
