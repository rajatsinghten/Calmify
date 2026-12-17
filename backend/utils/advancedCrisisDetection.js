/**
 * Advanced Crisis Detection System
 * Comprehensive crisis detection with enhanced keyword analysis and severity scoring
 */

/**
 * Enhanced crisis keywords categorized by type and severity
 */
const CRISIS_KEYWORDS = {
  suicide: {
    critical: [
      'kill myself', 'end my life', 'suicide plan', 'ready to die', 'going to kill myself',
      'have the pills', 'have the rope', 'have the gun', 'final goodbye',
      'taking my life tonight', 'this is the end', 'can\'t live anymore',
      'planning my death', 'writing suicide note', 'saying goodbye forever',
      'tonight is the night', 'ready to go', 'time has come', 'doing it now'
    ],
    high: [
      'want to die', 'suicide', 'suicidal thoughts', 'take my own life',
      'better off dead', 'end it all', 'not worth living', 'thinking about dying',
      'want to disappear forever', 'life has no meaning', 'tired of living',
      'wish i was dead', 'everyone would be better without me', 'planning to die',
      'considering suicide', 'contemplating death', 'researching methods'
    ],
    medium: [
      'sometimes think about death', 'wonder what dying feels like',
      'life is hard', 'feeling hopeless', 'don\'t want to be here',
      'questioning my existence', 'feeling worthless', 'death thoughts',
      'passive suicidal ideation', 'wish i could just disappear'
    ]
  },
  selfHarm: {
    critical: [
      'cutting right now', 'about to cut', 'have the blade ready',
      'burning myself tonight', 'going to hurt myself', 'need to cut deep',
      'punching myself hard', 'hitting my head against wall', 'deserve to bleed',
      'cutting feels good', 'pain makes me feel alive', 'carved into my skin',
      'bleeding everywhere', 'can\'t stop cutting', 'doing it again'
    ],
    high: [
      'cut myself', 'hurt myself', 'self harm', 'self-harm', 'cutting',
      'burning myself', 'hitting myself', 'punching walls', 'deserve pain',
      'need to feel pain', 'self-injury', 'scratching until i bleed',
      'biting myself', 'pulling my hair out', 'razor blade', 'fresh cuts'
    ],
    medium: [
      'urge to hurt myself', 'thinking about cutting', 'want to feel pain',
      'scratching my arms', 'picking at my skin', 'tempted to self-harm',
      'self-destructive', 'hurting myself emotionally'
    ]
  },
  violence: {
    critical: [
      'going to kill', 'murder someone', 'shoot everyone', 'bomb the place',
      'make them pay', 'revenge time', 'they all deserve to die',
      'planning an attack', 'have the weapons', 'tonight is the night',
      'going to hurt them', 'make them suffer', 'eliminate them all',
      'loading the gun', 'making a bomb', 'target acquired'
    ],
    high: [
      'want to hurt someone', 'kill them', 'make them pay', 'get revenge',
      'violent thoughts', 'angry enough to kill', 'they deserve pain',
      'fantasizing about violence', 'want to fight', 'lose control',
      'homicidal thoughts', 'planning violence', 'want to attack'
    ],
    medium: [
      'really angry', 'want to punch something', 'mad at everyone',
      'feeling aggressive', 'violent urges', 'anger issues',
      'rage building up', 'losing my temper'
    ]
  },
  immediacy: {
    critical: [
      'right now', 'in the next hour', 'tonight before bed', 'today is the day',
      'can\'t wait anymore', 'doing it now', 'this is it', 'final moment',
      'ready to go', 'time has come', 'no more waiting', 'it\'s happening',
      'in 10 minutes', 'as soon as', 'immediately', 'before sunrise'
    ],
    high: [
      'today', 'tonight', 'this morning', 'later today', 'before midnight',
      'this week', 'very soon', 'in a few hours', 'after work',
      'when everyone sleeps', 'before dawn', 'this evening'
    ],
    medium: [
      'soon', 'sometime', 'eventually', 'when i\'m ready', 'maybe tomorrow',
      'next week', 'in the future', 'one day'
    ]
  },
  hopelessness: {
    critical: [
      'no hope left', 'completely hopeless', 'no point in living', 'beyond saving',
      'no future possible', 'lost all hope', 'nothing will ever change',
      'permanently broken', 'no way out ever', 'doomed forever',
      'past the point of no return', 'irreversibly damaged'
    ],
    high: [
      'no hope', 'hopeless', 'pointless', 'nothing matters', 'give up',
      'can\'t go on', 'no future', 'no point', 'meaningless', 'empty',
      'lost cause', 'beyond help', 'no way out', 'trapped forever'
    ],
    medium: [
      'feeling down', 'sad', 'discouraged', 'losing hope', 'struggling',
      'difficult times', 'hard to cope', 'feeling stuck'
    ]
  },
  substance: {
    critical: [
      'overdose on purpose', 'taking all the pills', 'mixing drugs to die',
      'drinking to death', 'lethal dose', 'poisoning myself',
      'drug overdose plan', 'alcohol poisoning intentional',
      'swallowing everything', 'final high', 'deadly combination'
    ],
    high: [
      'overdose', 'too many pills', 'drinking heavily', 'using to numb pain',
      'self-medicating', 'substance abuse', 'addicted and desperate',
      'can\'t stop using', 'need more drugs', 'dangerous amounts'
    ],
    medium: [
      'drinking more', 'using substances', 'numbing the pain',
      'relying on alcohol', 'medication misuse', 'substance problems'
    ]
  },
  isolation: {
    critical: [
      'completely alone', 'no one cares', 'abandoned by everyone',
      'pushing everyone away', 'isolated forever', 'no friends left',
      'family gave up on me', 'totally disconnected', 'nobody would notice',
      'disappearing without trace', 'cutting all ties'
    ],
    high: [
      'feeling alone', 'isolated', 'no support', 'no one understands',
      'lonely', 'disconnected', 'withdrawn', 'social isolation',
      'avoiding everyone', 'shutting people out'
    ],
    medium: [
      'feeling lonely sometimes', 'need connection', 'missing friends',
      'socially anxious', 'having trouble connecting'
    ]
  },
  methods: {
    critical: [
      'have the gun', 'loaded weapon', 'sharp knife', 'rope ready',
      'pills counted', 'bridge location', 'tall building', 'train tracks',
      'poison prepared', 'gas turned on', 'car in garage', 'method chosen',
      'means available', 'tools ready', 'location scouted'
    ],
    high: [
      'researching methods', 'looking up ways', 'planning how',
      'considering options', 'exploring methods', 'studying techniques',
      'gathering materials', 'preparing tools'
    ],
    medium: [
      'wondering how', 'curious about methods', 'thinking about ways'
    ]
  }
};

/**
 * Severity weights for different categories
 */
const SEVERITY_WEIGHTS = {
  suicide: { critical: 1.0, high: 0.8, medium: 0.5 },
  selfHarm: { critical: 0.9, high: 0.7, medium: 0.4 },
  violence: { critical: 1.0, high: 0.8, medium: 0.5 },
  immediacy: { critical: 1.2, high: 0.9, medium: 0.3 },
  hopelessness: { critical: 0.8, high: 0.6, medium: 0.25 },
  substance: { critical: 0.9, high: 0.7, medium: 0.4 },
  isolation: { critical: 0.6, high: 0.4, medium: 0.2 },
  methods: { critical: 1.1, high: 0.8, medium: 0.3 }
};

/**
 * Primary crisis categories (immediacy/generic mood words alone cannot trigger a crisis without these)
 */
const PRIMARY_CRISIS_CATEGORIES = ['suicide', 'selfHarm', 'violence', 'substance', 'methods'];

/**
 * Generic single words that should not trigger standalone non-minimal crisis levels
 */
const GENERIC_STANDALONE_WORDS = new Set([
  'sad', 'today', 'tonight', 'soon', 'sometime', 'eventually',
  'empty', 'lonely', 'struggling', 'discouraged', 'pointless',
  'give up', 'cutting'
]);

/**
 * Context modifiers that increase or decrease crisis score
 */
const CONTEXT_MODIFIERS = {
  negation: ['not', 'never', 'don\'t', 'do not', 'won\'t', 'will not', 'can\'t', 'cannot', 'wouldn\'t', 'no'],
  intensifiers: ['really', 'very', 'extremely', 'totally', 'completely', 'absolutely'],
  certainty: ['will', 'going to', 'planning', 'ready', 'decided', 'determined']
};

const normalizeText = (rawText) => {
  return rawText
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, '\'')
    .replace(/[\u201C\u201D]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildBoundaryRegex = (phrase) => {
  const parts = phrase.trim().split(/\s+/).map(escapeRegex);
  const joined = parts.join('[\\s\\-_]+');
  return new RegExp(`(?:^|[^a-z0-9'])(${joined})(?:$|[^a-z0-9'])`, 'i');
};

// Precompile keyword matchers once at module load
const COMPILED_MATCHERS = {};
Object.keys(CRISIS_KEYWORDS).forEach(category => {
  COMPILED_MATCHERS[category] = {};
  Object.keys(CRISIS_KEYWORDS[category]).forEach(severity => {
    COMPILED_MATCHERS[category][severity] = CRISIS_KEYWORDS[category][severity].map(keyword => ({
      keyword,
      regex: buildBoundaryRegex(keyword),
      isGeneric: GENERIC_STANDALONE_WORDS.has(keyword.toLowerCase())
    }));
  });
});

const MODIFIER_WORD_REGEXES = {
  negation: CONTEXT_MODIFIERS.negation.map(w => buildBoundaryRegex(w)),
  intensifiers: CONTEXT_MODIFIERS.intensifiers.map(w => buildBoundaryRegex(w)),
  certainty: CONTEXT_MODIFIERS.certainty.map(w => buildBoundaryRegex(w))
};

const getImmediatePrecedingWords = (text, matchStart, wordCount = 3) => {
  const prefix = text.slice(Math.max(0, matchStart - 40), matchStart).trim();
  if (!prefix) return '';
  const tokens = prefix.split(/\s+/);
  return tokens.slice(-wordCount).join(' ');
};

const createEmptyCategoryScores = () => {
  const scores = {};
  Object.keys(CRISIS_KEYWORDS).forEach(category => {
    scores[category] = { score: 0, matches: [] };
  });
  return scores;
};

/**
 * Advanced crisis analysis function
 */
const analyzeAdvancedCrisis = (messageText, userHistory = {}) => {
  const safeHistory = (userHistory && typeof userHistory === 'object') ? userHistory : {};
  const categoryScores = createEmptyCategoryScores();

  if (typeof messageText !== 'string') {
    const riskFactors = calculateRiskFactors(categoryScores, safeHistory);
    return {
      totalScore: 0,
      riskLevel: 'minimal',
      categoryScores,
      matchedKeywords: [],
      riskFactors,
      contextFactors: {},
      recommendations: generateCrisisRecommendations('minimal', categoryScores),
      requiresImmediate: false,
      confidence: 0
    };
  }

  const text = normalizeText(messageText);
  if (!text) {
    const riskFactors = calculateRiskFactors(categoryScores, safeHistory);
    return {
      totalScore: 0,
      riskLevel: 'minimal',
      categoryScores,
      matchedKeywords: [],
      riskFactors,
      contextFactors: {},
      recommendations: generateCrisisRecommendations('minimal', categoryScores),
      requiresImmediate: false,
      confidence: 0
    };
  }

  const matchedKeywords = [];
  const contextFactors = {};
  let hasNonGenericMatch = false;

  // Analyze each category with word-boundary matching
  Object.keys(COMPILED_MATCHERS).forEach(category => {
    Object.keys(COMPILED_MATCHERS[category]).forEach(severity => {
      COMPILED_MATCHERS[category][severity].forEach(({ keyword, regex, isGeneric }) => {
        const match = regex.exec(text);
        if (!match) return;

        const matchStart = match.index + (match[0].length - match[1].length - (match[0].endsWith(match[1]) ? 0 : 1));
        const precedingWindow = getImmediatePrecedingWords(text, Math.max(0, matchStart), 3);

        const weight = SEVERITY_WEIGHTS[category][severity];
        const keywordScore = weight * 10;

        let contextMultiplier = 1;

        // Check negation only in the tight preceding window (1-3 words directly before the match)
        if (precedingWindow && MODIFIER_WORD_REGEXES.negation.some(negRx => negRx.test(precedingWindow))) {
          contextMultiplier *= 0.3;
          contextFactors.negation = true;
        }

        // Check intensifiers/certainty in the tight preceding window (up to 4 words before match)
        const tightContextWindow = getImmediatePrecedingWords(text, Math.max(0, matchStart), 4);
        if (tightContextWindow && MODIFIER_WORD_REGEXES.intensifiers.some(intRx => intRx.test(tightContextWindow))) {
          contextMultiplier *= 1.5;
          contextFactors.intensified = true;
        }

        if (tightContextWindow && MODIFIER_WORD_REGEXES.certainty.some(certRx => certRx.test(tightContextWindow))) {
          contextMultiplier *= 1.3;
          contextFactors.certainty = true;
        }

        const finalScore = keywordScore * contextMultiplier;
        if (!isGeneric) {
          hasNonGenericMatch = true;
        }

        categoryScores[category].score += finalScore;
        categoryScores[category].matches.push({
          keyword,
          severity,
          score: finalScore,
          isGeneric
        });

        matchedKeywords.push({
          keyword,
          category,
          severity,
          score: finalScore,
          contextMultiplier,
          isGeneric
        });
      });
    });
  });

  // Determine whether any primary crisis category matched
  const hasPrimaryCrisisIndicator = PRIMARY_CRISIS_CATEGORIES.some(cat => categoryScores[cat].score > 0);

  // Immediacy is a temporal modifier: only add it to totalScore when a primary crisis indicator is present
  let totalScore = 0;
  Object.entries(categoryScores).forEach(([category, entry]) => {
    if (category === 'immediacy' && !hasPrimaryCrisisIndicator) {
      return;
    }
    totalScore += entry.score;
  });

  // If only generic single words matched without primary crisis indicators, cap below minimal threshold
  if (!hasPrimaryCrisisIndicator && !hasNonGenericMatch) {
    totalScore = Math.min(totalScore, 2.5);
  }

  // Calculate combined risk factors
  const riskFactors = calculateRiskFactors(categoryScores, safeHistory);

  // Determine overall risk level
  const riskLevel = determineRiskLevel(totalScore, categoryScores, riskFactors, hasPrimaryCrisisIndicator);

  // Generate crisis response recommendations
  const recommendations = generateCrisisRecommendations(riskLevel, categoryScores);

  return {
    totalScore: Math.round(totalScore * 100) / 100,
    riskLevel,
    categoryScores,
    matchedKeywords,
    riskFactors,
    contextFactors,
    recommendations,
    requiresImmediate: riskLevel === 'critical' || riskLevel === 'high',
    confidence: Math.round(Math.min(totalScore / 50, 1) * 1000) / 1000
  };
};

/**
 * Calculate additional risk factors
 */
const calculateRiskFactors = (categoryScores, userHistory = {}) => {
  const safeHistory = userHistory || {};
  const factors = {};
  
  // Multiple category involvement (exclude standalone immediacy if no primary crisis)
  const activeCategories = Object.entries(categoryScores)
    .filter(([cat, data]) => cat !== 'immediacy' && data.score > 0).length;
  factors.multipleConcerns = activeCategories >= 3;
  
  // Specific high-risk combinations
  factors.suicideWithMethod = categoryScores.suicide.score > 0 && categoryScores.methods.score > 0;
  factors.suicideWithImmediacy = categoryScores.suicide.score > 0 && categoryScores.immediacy.score > 0;
  factors.violenceWithImmediacy = categoryScores.violence.score > 0 && categoryScores.immediacy.score > 0;
  factors.substanceWithSuicide = categoryScores.substance.score > 0 && categoryScores.suicide.score > 0;
  
  // Historical factors
  factors.previousCrisis = (safeHistory.previousCrisisEvents || 0) > 0;
  factors.recentAssessment = (safeHistory.lastAssessmentScore || 0) > 15; // High PHQ-9/GAD-7
  factors.escalatingPattern = safeHistory.crisisFrequency === 'increasing';
  
  return factors;
};

/**
 * Determine overall risk level
 */
const determineRiskLevel = (totalScore, categoryScores, riskFactors, hasPrimaryCrisisIndicator = true) => {
  // Critical level indicators
  if (totalScore >= 30 || 
      categoryScores.suicide.score >= 15 ||
      categoryScores.violence.score >= 15 ||
      (categoryScores.suicide.score >= 10 && categoryScores.immediacy.score >= 10) ||
      riskFactors.suicideWithMethod) {
    return 'critical';
  }
  
  // High level indicators
  if (totalScore >= 20 ||
      categoryScores.suicide.score >= 10 ||
      categoryScores.violence.score >= 10 ||
      categoryScores.selfHarm.score >= 12 ||
      riskFactors.suicideWithImmediacy ||
      riskFactors.violenceWithImmediacy) {
    return 'high';
  }
  
  // Medium level indicators
  if (totalScore >= 10 ||
      categoryScores.suicide.score >= 5 ||
      categoryScores.selfHarm.score >= 8 ||
      riskFactors.multipleConcerns ||
      riskFactors.substanceWithSuicide) {
    return 'medium';
  }
  
  // Low level (only if score >= 3 and not merely an isolated temporal/generic word)
  if (totalScore >= 3 && (hasPrimaryCrisisIndicator || categoryScores.hopelessness.score >= 5)) {
    return 'low';
  }
  
  return 'minimal';
};

/**
 * Generate crisis response recommendations
 */
const generateCrisisRecommendations = (riskLevel, categoryScores) => {
  const recommendations = {
    immediate: [],
    shortTerm: [],
    longTerm: [],
    resources: []
  };
  
  switch (riskLevel) {
    case 'critical':
      recommendations.immediate = [
        'Contact emergency services immediately',
        'Notify crisis response team',
        'Initiate safety protocol',
        'Connect with on-call counselor',
        'Begin continuous monitoring'
      ];
      recommendations.resources = [
        { name: 'National Suicide Prevention Lifeline', contact: '988' },
        { name: 'Crisis Text Line', contact: '741741' },
        { name: 'Emergency Services', contact: '911' }
      ];
      break;
      
    case 'high':
      recommendations.immediate = [
        'Priority counselor assignment',
        'Safety planning session',
        'Family/support notification (if consented)',
        'Increase check-in frequency'
      ];
      recommendations.shortTerm = [
        'Schedule urgent therapy session',
        'Medication review if applicable',
        'Crisis coping skills training'
      ];
      break;
      
    case 'medium':
      recommendations.immediate = [
        'Assign available counselor',
        'Provide crisis resources',
        'Schedule follow-up within 24 hours'
      ];
      recommendations.shortTerm = [
        'Regular therapy sessions',
        'Support group referral',
        'Stress management techniques'
      ];
      break;
      
    case 'low':
      recommendations.shortTerm = [
        'Routine counselor check-in',
        'Self-care activity suggestions',
        'Monitoring for escalation'
      ];
      break;
  }
  
  // Category-specific recommendations
  if (categoryScores.substance?.score > 0) {
    recommendations.longTerm.push('Substance abuse counseling referral');
  }
  
  if (categoryScores.isolation?.score > 0) {
    recommendations.shortTerm.push('Social connection building activities');
  }
  
  if (categoryScores.violence?.score > 0) {
    recommendations.immediate.push('Anger management resources');
    recommendations.shortTerm.push('Conflict resolution training');
  }
  
  return recommendations;
};

/**
 * Session priority escalation based on crisis level
 */
const calculateSessionPriority = (crisisAnalysis, userProfile = {}) => {
  const safeAnalysis = crisisAnalysis || { riskLevel: 'minimal', riskFactors: {} };
  const safeProfile = userProfile || {};
  const baseScore = {
    critical: 100,
    high: 80,
    medium: 60,
    low: 40,
    minimal: 20
  }[safeAnalysis.riskLevel] || 20;
  
  let priorityScore = baseScore;
  
  // Modifiers based on user profile
  if (safeProfile.isMinor) priorityScore += 20;
  if (safeProfile.hasHistory) priorityScore += 10;
  if (safeProfile.previousAttempts) priorityScore += 25;
  if (safeProfile.isIsolated) priorityScore += 15;
  
  // Risk factor modifiers
  if (safeAnalysis.riskFactors?.suicideWithMethod) priorityScore += 30;
  if (safeAnalysis.riskFactors?.suicideWithImmediacy) priorityScore += 25;
  if (safeAnalysis.riskFactors?.violenceWithImmediacy) priorityScore += 30;
  
  return {
    score: Math.min(priorityScore, 100),
    level: priorityScore >= 90 ? 'emergency' :
           priorityScore >= 70 ? 'urgent' :
           priorityScore >= 50 ? 'high' :
           priorityScore >= 30 ? 'normal' : 'low',
    estimatedWaitTime: priorityScore >= 90 ? '0 minutes' :
                      priorityScore >= 70 ? '0-5 minutes' :
                      priorityScore >= 50 ? '5-15 minutes' :
                      priorityScore >= 30 ? '15-30 minutes' : '30+ minutes'
  };
};

module.exports = {
  analyzeAdvancedCrisis,
  calculateRiskFactors,
  determineRiskLevel,
  generateCrisisRecommendations,
  calculateSessionPriority,
  CRISIS_KEYWORDS,
  SEVERITY_WEIGHTS
};