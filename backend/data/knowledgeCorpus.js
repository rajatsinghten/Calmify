/**
 * Curated, non-diagnostic starter corpus for Calmify RAG.
 * Only approved clinical/psychoeducation content belongs here.
 * User-generated messages, AIChats, and Notes MUST NEVER be added to this corpus.
 */
const STARTER_KNOWLEDGE_CORPUS = [
  {
    documentId: 'grounding-54321',
    tenantId: 'global',
    title: '5-4-3-2-1 Sensory Grounding Technique',
    category: 'grounding',
    source: 'https://www.nhsinform.scot/healthy-living/mental-wellbeing/breathing-and-relaxation-exercises/grounding-exercises',
    version: '1.0.0',
    approved: true,
    tags: ['anxiety', 'panic', 'grounding', 'overwhelmed', 'stress'],
    content:
      'The 5-4-3-2-1 grounding technique helps interrupt racing thoughts and acute anxiety by bringing attention to the present environment. ' +
      'Name 5 things you can see around you. Notice 4 things you can physically feel, such as your feet on the floor or the chair beneath you. ' +
      'Identify 3 things you can hear in the distance or nearby. Acknowledge 2 things you can smell. Notice 1 thing you can taste or take a slow breath and notice the air. ' +
      'Move slowly through each step without judging what you notice.'
  },
  {
    documentId: 'breathing-box',
    tenantId: 'global',
    title: 'Box Breathing for Acute Stress',
    category: 'coping',
    source: 'https://health.clevelandclinic.org/box-breathing-benefits',
    version: '1.0.0',
    approved: true,
    tags: ['breathing', 'anxiety', 'stress', 'panic', 'relaxation'],
    content:
      'Box breathing is a paced breathing exercise that can help calm the nervous system during stress or tension. ' +
      'Inhale gently through your nose for 4 counts. Hold your breath comfortably for 4 counts. Exhale slowly through your mouth for 4 counts. ' +
      'Rest empty for 4 counts before beginning the next cycle. Repeat for 3 to 5 rounds. If holding feels uncomfortable, shorten each side to 3 counts or use a 4-count inhale and 6-count exhale.'
  },
  {
    documentId: 'cbt-thought-record',
    tenantId: 'global',
    title: 'CBT Balanced Thought Check',
    category: 'cbt',
    source: 'https://www.nhs.uk/every-mind-matters/mental-wellbeing-tips/self-help-cbt-techniques/thought-record/',
    version: '1.0.0',
    approved: true,
    tags: ['cbt', 'depression', 'anxiety', 'thinking', 'coping'],
    content:
      'A brief cognitive behavioral thought check helps examine distressing automatic thoughts. ' +
      'Step 1: Write down the situation and the automatic thought that came up. ' +
      'Step 2: Name the emotion and rate its intensity from 0 to 10. ' +
      'Step 3: List objective evidence that supports the thought and evidence that does not support it. ' +
      'Step 4: Form a more balanced, realistic alternative thought that accounts for all the evidence. This is an educational self-reflection tool, not a substitute for therapy.'
  },
  {
    documentId: 'sleep-hygiene-basics',
    tenantId: 'global',
    title: 'Evidence-Based Sleep Hygiene Fundamentals',
    category: 'sleep',
    source: 'https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits',
    version: '1.0.0',
    approved: true,
    tags: ['sleep', 'insomnia', 'tired', 'routine', 'stress'],
    content:
      'Consistent sleep routines support emotional regulation and daytime energy. ' +
      'Keep a steady wake time even after a difficult night. Dim bright screens 30 to 60 minutes before bed and reserve the bed for sleep and rest. ' +
      'Avoid caffeine later in the afternoon. If you lie awake feeling tense for more than about 20 minutes, step into dim light and do a quiet calming activity until you feel sleepy again.'
  },
  {
    documentId: 'crisis-safety-resources',
    tenantId: 'global',
    title: 'Immediate Crisis Support & Safety Planning',
    category: 'crisis',
    source: 'https://988.ca/get-help/help-right-now',
    version: '1.0.0',
    approved: true,
    tags: ['crisis', 'suicide', 'self-harm', 'emergency', '988', 'safety'],
    content:
      'If you are in immediate danger, call 911 or go to the nearest emergency room. ' +
      'In Canada, call or text 988 to reach the Suicide Crisis Helpline at any time. If you are elsewhere, use your local crisis line or emergency number.'
  }
];

module.exports = { STARTER_KNOWLEDGE_CORPUS };
