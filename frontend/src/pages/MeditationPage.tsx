import { useState } from 'react';
import { ArrowUpRight, Play, Search } from 'lucide-react';
import { authFieldStyle } from '@/components/AuthDialog';
import { DuskPage, duskMuted, duskPanel, duskTile } from '@/components/DuskPage';
import { flowPrimary, flowSecondary } from '@/components/GuidedFlow';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface CardItem {
  title: string;
  desc?: string;
  provider?: string;
  author?: string;
  url?: string;
  linkLabel?: string;
  link?: string;
  image?: string;
  source?: string;
  youtubeId?: string;
  category?: string;
}

type TabKey = "Techniques" | "Videos" | "Books" | "Articles" | "Audio";

const techniqueImages = [
  "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=400&q=80",
  "https://images.unsplash.com/photo-1464983953574-0892a716854b?auto=format&fit=crop&w=400&q=80",
  "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=400&q=80",
  "https://images.unsplash.com/photo-1504196606672-aef5c9cefc92?auto=format&fit=crop&w=400&q=80",
];

const bookImages = [
  "https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=400&q=80", // Book/library scene
  "https://images.unsplash.com/photo-1465101046530-73398c7f28ca?auto=format&fit=crop&w=400&q=80", // Stack of books
  "https://images.unsplash.com/photo-1457369804613-52c61a468e7d?auto=format&fit=crop&w=400&q=80", // Open book
  "https://images.unsplash.com/photo-1481627834876-b7833e8f5570?auto=format&fit=crop&w=400&q=80", // Book with coffee - alternative for 10% Happier
];

const TECHNIQUES = [
  {
    title: "Box Breathing",
    category: "anxiety",
    desc: "Inhale 4 sec → Hold 4 sec → Exhale 4 sec → Hold 4 sec.",
    linkLabel: "Guide",
    link: "https://www.healthline.com/health/box-breathing",
    image: techniqueImages[0],
  },
  {
    title: "Progressive Muscle Relaxation",
    category: "relaxation",
    desc: "Tense & release muscle groups from toes to head.",
    linkLabel: "Step-by-step",
    link: "https://www.anxietycanada.com/articles/how-to-do-progressive-muscle-relaxation/",
    image: techniqueImages[1],
  },
  {
    title: "5-4-3-2-1 Grounding",
    category: "anxiety",
    desc: "Identify 5 things you see, 4 touch, 3 hear, 2 smell, 1 taste.",
    linkLabel: "Instructions",
    link: "https://www.therapistaid.com/worksheets/grounding-techniques.pdf",
    image: techniqueImages[2],
  },
  {
    title: "Loving-Kindness Meditation",
    category: "relaxation",
    desc: "Cultivate compassion for self & others.",
    linkLabel: "Script",
    link: "https://www.mindful.org/a-loving-kindness-meditation-to-boost-compassion/",
    image: techniqueImages[3],
  },
];

const PLAYLISTS = [
  {
    title: "10-Minute Mindfulness Meditation",
    category: "focus",
    provider: "YouTube – The Mindful Movement",
    url: "https://www.youtube.com/watch?v=ZToicYcHIOU",
    youtubeId: "ZToicYcHIOU",
  },
  {
    title: "5-Minute Meditation You Can Do Anywhere",
    category: "focus",
    provider: "YouTube – Goodful",
    url: "https://www.youtube.com/watch?v=inpok4MKVLM",
    youtubeId: "inpok4MKVLM",
  },
  {
    title: "Body Scan Meditation for Beginners",
    category: "relaxation",
    provider: "YouTube – Jon Kabat-Zinn",
    url: "https://www.youtube.com/watch?v=OS_iqfGjL78",
    youtubeId: "OS_iqfGjL78",
  },
  {
    title: "Guided Loving-Kindness Meditation",
    category: "relaxation",
    provider: "YouTube – Great Meditation",
    url: "https://www.youtube.com/watch?v=sz7cpV7ERsM",
    youtubeId: "sz7cpV7ERsM",
  },
];

const BOOKS = [
  {
    title: "Wherever You Go, There You Are",
    author: "Jon Kabat-Zinn",
    url: "https://www.goodreads.com/book/show/11638.Wherever_You_Go_There_You_Are",
    image: bookImages[0],
  },
  {
    title: "The Miracle of Mindfulness",
    author: "Thich Nhat Hanh",
    url: "https://www.goodreads.com/book/show/4352.The_Miracle_of_Mindfulness",
    image: bookImages[1],
  },
  {
    title: "Radical Acceptance",
    author: "Tara Brach",
    url: "https://www.goodreads.com/book/show/575338.Radical_Acceptance",
    image: bookImages[2],
  },
  {
    title: "10% Happier",
    author: "Dan Harris",
    url: "https://www.goodreads.com/book/show/15828145-10-happier",
    image: bookImages[3],
  },
];

const ARTICLES = [
  {
    title: "How to Meditate",
    source: "Mindful.org",
    url: "https://www.mindful.org/how-to-meditate/",
    image: "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=400&q=80",
  },
  {
    title: "Meditation: A simple, fast way to reduce stress",
    source: "Mayo Clinic",
    url: "https://www.mayoclinic.org/tests-procedures/meditation/in-depth/meditation/art-20045858",
    image: "https://images.unsplash.com/photo-1464983953574-0892a716854b?auto=format&fit=crop&w=400&q=80",
  },
  {
    title: "Mental health and self-care resources",
    source: "WHO",
    url: "https://www.who.int/teams/mental-health-and-substance-use/mental-health-in-emergencies",
    image: "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=400&q=80",
  },
];

const AUDIOS = [
  {
    title: "SoundHelix Track 1",
    category: "relaxation",
    desc: "Instrumental listening track.",
    url: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3",
    image: "https://images.unsplash.com/photo-1502082553048-f009c37129b9?auto=format&fit=crop&w=400&q=80",
  },
  {
    title: "SoundHelix Track 2",
    category: "relaxation",
    desc: "Instrumental listening track.",
    url: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3",
    image: "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=400&q=80", // Forest/nature scene
  },
  {
    title: "SoundHelix Track 3",
    category: "relaxation",
    desc: "Instrumental listening track.",
    url: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3",
    image: "https://images.unsplash.com/photo-1465101046530-73398c7f28ca?auto=format&fit=crop&w=400&q=80",
  },
];

const library: Record<TabKey, readonly CardItem[]> = {
  Techniques: TECHNIQUES,
  Videos: PLAYLISTS,
  Books: BOOKS,
  Articles: ARTICLES,
  Audio: AUDIOS
};

export default function MeditationPage() {
  const [activeTab, setActiveTab] = useState<TabKey>('Techniques');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [playing, setPlaying] = useState<CardItem | null>(null);

  const resources = library[activeTab];
  const categories = [...new Set(resources.flatMap(({ category: itemCategory }) => itemCategory ? [itemCategory] : []))];
  const visible = resources.filter((item) => (
    (category === 'all' || item.category === category) &&
    [item.title, item.author, item.source, item.provider, item.desc].some((text) => text?.toLowerCase().includes(search.trim().toLowerCase()))
  ));

  return (
    <DuskPage title="Meditation" description="Find a practice, listen to a track, or explore a mindfulness resource.">
      <div className={`${duskPanel} space-y-4 p-4 sm:p-5`}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Resource type">
          {(Object.keys(library) as TabKey[]).map((tab) => (
            <Button key={tab} type="button" aria-pressed={activeTab === tab} variant={activeTab === tab ? 'default' : 'outline'}
              className={activeTab === tab ? flowPrimary : flowSecondary}
              onClick={() => { setActiveTab(tab); setCategory('all'); }}>
              {tab}
            </Button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[var(--color-muted)]" aria-hidden="true" />
            <Input type="search" aria-label="Search meditation resources" placeholder="Search resources"
              className={`${authFieldStyle} pl-9`} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          {categories.length > 0 && (
            <select aria-label="Filter by category" className={`${authFieldStyle} border px-3 capitalize`}
              value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="all">All categories</option>
              {categories.map((itemCategory) => <option key={itemCategory} value={itemCategory}>{itemCategory}</option>)}
            </select>
          )}
        </div>
      </div>

      <section aria-labelledby="resource-heading">
        <h2 id="resource-heading" className="mb-3 font-display text-2xl font-medium">{activeTab}</h2>
        {visible.length === 0 ? (
          <div className={`${duskPanel} p-6`} role="status">
            <p>No resources match these filters.</p>
            <Button variant="outline" className={`${flowSecondary} mt-4`} onClick={() => { setSearch(''); setCategory('all'); }}>
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((item) => {
              const isMedia = activeTab === 'Videos' || activeTab === 'Audio';
              const cover = item.youtubeId ? `https://img.youtube.com/vi/${item.youtubeId}/hqdefault.jpg` : item.image;
              const external = item.link ?? item.url;
              return (
                <article key={item.title} className={`${duskTile} flex min-w-0 flex-col overflow-hidden`}>
                  {cover && <img src={cover} alt="" loading="lazy" className="aspect-[2/1] w-full bg-[var(--color-paper-2)] object-cover" />}
                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <div className="flex-1">
                      <h3 className="font-display text-lg font-medium">{item.title}</h3>
                      <p className={duskMuted}>{item.desc || item.provider || item.author || item.source}</p>
                    </div>
                    {isMedia ? (
                      <Button variant="outline" className={`${flowSecondary} self-start`} onClick={() => setPlaying(item)}>
                        <Play aria-hidden="true" /> {activeTab === 'Videos' ? 'Watch video' : 'Play audio'}
                      </Button>
                    ) : external && (
                      <Button asChild variant="outline" className={`${flowSecondary} self-start`}>
                        <a href={external} target="_blank" rel="noopener noreferrer">
                          {item.linkLabel || (activeTab === 'Books' ? 'View book' : 'Read article')} <ArrowUpRight aria-hidden="true" />
                        </a>
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <Dialog open={Boolean(playing)} onOpenChange={(open) => { if (!open) setPlaying(null); }}>
        {playing && (
          <DialogContent className="w-[calc(100%-2rem)] overflow-auto rounded-[var(--radius-card)] border-[var(--color-rule)] bg-[var(--color-paper)] sm:rounded-[var(--radius-card)]">
            <DialogTitle className="pr-6 font-display text-xl">{playing.title}</DialogTitle>
            <DialogDescription>{playing.provider || playing.desc}</DialogDescription>
            {playing.youtubeId ? (
              <>
                <iframe src={`https://www.youtube-nocookie.com/embed/${playing.youtubeId}`} title={playing.title}
                  allowFullScreen className="aspect-video w-full rounded-[var(--radius-inner)]" />
                <a className="text-sm text-[var(--color-accent)] underline underline-offset-4" href={playing.url} target="_blank" rel="noopener noreferrer">Open on YouTube</a>
              </>
            ) : (
              <audio key={playing.url} controls preload="metadata" src={playing.url} className="w-full">
                Your browser does not support audio playback.
              </audio>
            )}
          </DialogContent>
        )}
      </Dialog>
    </DuskPage>
  );
}
