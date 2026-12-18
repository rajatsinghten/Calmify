import { useEffect } from 'react';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DuskBackdrop } from '@/components/DuskBackdrop';

const projectUrl = 'https://github.com/rajatsinghten/Calmify';
const linkStyle = 'text-[var(--color-accent)] underline underline-offset-4 hover:text-[var(--color-accent-hi)]';

function ProjectContact() {
  return (
    <p>
      For general questions or bug reports, use the{' '}
      <a className={linkStyle} href={`${projectUrl}/issues`} target="_blank" rel="noopener noreferrer">
        Calmify project issue tracker <ArrowUpRight className="inline h-3.5 w-3.5" aria-hidden="true" />
      </a>
      . Issues are public. For a privacy request about a hosted copy, contact the person who provided access to that copy through a private channel. Keep account information, screenshots, and chat contents out of public issues.
    </p>
  );
}

const policies = {
  terms: {
    title: 'Terms of Service',
    summary: 'What Calmify is for and what to expect when using it.',
    sections: [
      {
        title: 'About Calmify',
        content: <p>Calmify is a software project for exploring mental wellbeing tools. It offers guided exercises, AI conversations, and peer or counselor workflows when enabled. Calmify is for education and general support. It does not provide medical diagnosis, treatment, or a professional care relationship.</p>
      },
      {
        title: 'AI, support, and urgent situations',
        content: <p>AI replies can be inaccurate, incomplete, or unsuitable for your situation, even when they include sources. Human support and automated alerts depend on the deployment and who is available. In immediate danger, contact local emergency services directly. The <Link to="/crisis" className={linkStyle}>crisis resources page</Link> offers additional support information.</p>
      },
      {
        title: 'Your account',
        content: <p>Keep your sign-in details private and use the project only with accounts you are authorized to access. Where sign-up offers optional profile information, share only what you are comfortable providing. Use sample information when testing the project.</p>
      },
      {
        title: 'Acceptable use',
        content: <p>Respect other participants. Do not harass or impersonate people, post someone else’s private information without permission, or interfere with the application or other accounts. Project operators may restrict access to protect participants or the service.</p>
      },
      {
        title: 'Availability and changes',
        content: <p>Features may change, be interrupted, or be removed as the project develops. These terms may also change as features and hosting change. The current version is available on this page. See the <Link to="/privacy" className={linkStyle}>Privacy Policy</Link> for how the project handles information.</p>
      },
      { title: 'Project questions', content: <ProjectContact /> }
    ]
  },
  privacy: {
    title: 'Privacy Policy',
    summary: 'What Calmify handles when you sign in, use support tools, or talk to the AI Assistant.',
    sections: [
      {
        title: 'Information the project handles',
        content: <p>Calmify handles account information such as email, sign-in credentials, and profile details you submit. It can also store chats, session history, questionnaire responses, support notes, and safety alerts created through the features you use. The browser stores sign-in tokens and account data to keep you signed in. The backend may record operational details such as request paths and status codes to investigate faults.</p>
      },
      {
        title: 'Anonymous sessions',
        content: <p>You can start a session without supplying a personal email address. Calmify creates a generated account and session credentials to run that session. Messages and related records can still be stored. Anything identifying that you type into a message can reveal your identity.</p>
      },
      {
        title: 'AI processing and sources',
        content: <p>When model generation is enabled, Calmify may send your message, relevant recent conversation, and excerpts from its knowledge library to Groq for processing. The app removes some directly identifying patterns before sending chat text, but that filtering can miss personal details. Avoid sharing passwords, identity numbers, or private information about other people. See <a className={linkStyle} href="https://console.groq.com/docs/your-data" target="_blank" rel="noopener noreferrer">Groq’s data handling documentation</a> for how the provider processes and retains information.</p>
      },
      {
        title: 'Hosting and who can see information',
        content: <p>The hosted backend uses Render and stores application records in MongoDB Atlas. Depending on the feature and role permissions, people participating in a support session, authorized responders, or project operators may access records needed to provide support, review alerts, or maintain the service. Calmify generates animal profile pictures in your browser using your account ID.</p>
      },
      {
        title: 'Retention and your choices',
        content: <p>Records can remain in the project database after you close a tab, sign out, or end an anonymous session. Retention depends on the deployment and the type of record. Use the available controls to manage your profile or conversations. To ask about accessing, correcting, or removing stored information, contact the operator of the copy you use.</p>
      },
      { title: 'Privacy questions', content: <ProjectContact /> }
    ]
  }
};

export default function ProjectPolicyPage({ policy }: { policy: keyof typeof policies }) {
  const { title, summary, sections } = policies[policy];

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | Calmify`;
    window.scrollTo({ top: 0, behavior: 'instant' });
    return () => { document.title = previousTitle; };
  }, [title]);

  return (
    <main className="relative min-h-dvh bg-[var(--color-paper)] text-[var(--color-ink)]">
      <DuskBackdrop fullScreen />
      <div className="relative mx-auto max-w-3xl px-5 pb-16 pt-8 sm:px-8 sm:pt-12">
        <nav aria-label="Project policies" className="mb-6 flex flex-wrap items-center justify-between gap-3 text-sm">
          <Link to="/" className="inline-flex items-center gap-2 rounded-full border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-4 py-2 hover:bg-[var(--color-paper-3)]">
            <ArrowLeft size={16} aria-hidden="true" /> Back to Calmify
          </Link>
          <Link to={policy === 'terms' ? '/privacy' : '/terms'} className={linkStyle}>
            {policy === 'terms' ? 'Privacy Policy' : 'Terms of Service'}
          </Link>
        </nav>
        <article className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-rule)] bg-[var(--color-paper)] shadow-[var(--shadow-card)]">
          <header className="border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] px-5 py-8 sm:px-10 sm:py-10">
            <h1 className="break-words font-display text-4xl font-medium leading-tight tracking-[var(--tracking-display)] sm:text-5xl">{title}</h1>
            <p className="mt-3 text-base text-[var(--color-ink-2)]">{summary}</p>
          </header>
          <div className="divide-y divide-[var(--color-rule)] px-5 sm:px-10">
            {sections.map(({ title: sectionTitle, content }) => (
              <section className="py-5 sm:py-6" key={sectionTitle}>
                <h2 className="mb-2 font-display text-xl font-medium">{sectionTitle}</h2>
                <div className="text-sm leading-relaxed text-[var(--color-ink-2)] sm:text-base">{content}</div>
              </section>
            ))}
          </div>
        </article>
      </div>
    </main>
  );
}
