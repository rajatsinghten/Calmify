const mongoose = require('mongoose');

const answerSchema = new mongoose.Schema({
  questionNumber: {
    type: Number,
    required: true
  },
  questionId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true
  },
  selectedValue: {
    type: Number,
    required: true,
    min: 0
  },
  selectedText: {
    type: String,
    required: true
  },
  responseTime: {
    type: Number, // in seconds
    default: 0
  }
});

const resultSchema = new mongoose.Schema({
  totalScore: {
    type: Number,
    required: true,
    min: 0
  },
  maxPossibleScore: {
    type: Number,
    required: true
  },
  percentageScore: {
    type: Number,
    required: true,
    min: 0,
    max: 100
  },
  binaryScore: {
    type: Number,
    min: 0
  },
  maxBinaryScore: {
    type: Number,
    min: 0
  },
  severityLevel: {
    level: {
      type: String,
      required: true,
      enum: ['minimal', 'mild', 'moderate', 'moderately_severe', 'severe', 'unknown']
    },
    description: {
      type: String,
      required: true
    },
    recommendations: [{
      type: String
    }]
  },
  categoryScores: [{
    category: {
      type: String,
      enum: ['mood', 'anxiety', 'general_health', 'cognitive', 'behavioral', 'somatic']
    },
    score: Number,
    maxScore: Number,
    averageScore: {
      type: Number,
      min: 0
    }
  }],
  riskFlags: [{
    type: {
      type: String,
      enum: [
        'suicidal_ideation',
        'self_harm',
        'severe_symptoms',
        'crisis_indicators',
        'panic_indicators',
        'psychological_distress'
      ]
    },
    triggered: Boolean,
    questionNumber: Number,
    response: String,
    severity: {
      type: String,
      enum: ['low', 'moderate', 'high', 'critical'],
      default: 'moderate'
    }
  }]
});

const responseSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  questionnaireId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Questionnaire',
    required: true
  },
  questionnaireType: {
    type: String,
    required: true,
    enum: ['PHQ-9', 'GAD-7', 'GHQ-12', 'GHQ-28']
  },
  sessionId: {
    type: String,
    required: true,
    unique: true
  },
  answers: [answerSchema],
  result: resultSchema,
  status: {
    type: String,
    enum: ['in_progress', 'completed', 'abandoned'],
    default: 'in_progress'
  },
  startedAt: {
    type: Date,
    default: Date.now
  },
  completedAt: {
    type: Date
  },
  timeToComplete: {
    type: Number // in seconds
  },
  metadata: {
    userAgent: String,
    ipAddress: String,
    deviceType: {
      type: String,
      enum: ['mobile', 'tablet', 'desktop', 'unknown'],
      default: 'unknown'
    },
    referralSource: String,
    notes: String
  },
  flaggedForReview: {
    type: Boolean,
    default: false
  },
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  reviewedAt: Date,
  reviewNotes: String
}, {
  timestamps: true
});

// Indexes for efficient queries
responseSchema.index({ userId: 1, createdAt: -1 });
responseSchema.index({ questionnaireType: 1, createdAt: -1 });
responseSchema.index({ sessionId: 1 });
responseSchema.index({ 'result.severityLevel.level': 1 });
responseSchema.index({ flaggedForReview: 1 });

// Virtual to calculate completion percentage
responseSchema.virtual('completionPercentage').get(function() {
  if (!this.populated('questionnaireId')) return 0;
  const totalQuestions = this.questionnaireId.questions.length;
  return (this.answers.length / totalQuestions) * 100;
});

// Method to check if response is complete
responseSchema.methods.isComplete = function() {
  if (!this.populated('questionnaireId')) return false;
  return this.answers.length === this.questionnaireId.questions.length;
};

// Method to calculate time to complete
responseSchema.methods.calculateTimeToComplete = function() {
  if (this.startedAt && this.completedAt) {
    return Math.max(0, Math.round((this.completedAt - this.startedAt) / 1000)); // in seconds
  }
  return null;
};

// Method to check for risk flags (preserving ScorerFactory flags and severities)
responseSchema.methods.checkRiskFlags = function() {
  if (!this.result) {
    return [];
  }

  const flagMap = new Map();
  const severityRank = { low: 1, moderate: 2, high: 3, critical: 4 };

  const upsertFlag = (flag) => {
    if (!flag || !flag.type) return;
    const key = `${flag.type}:${flag.questionNumber ?? ''}`;
    const existing = flagMap.get(key);
    const nextSeverity = flag.severity || existing?.severity || 'moderate';

    if (!existing) {
      flagMap.set(key, {
        type: flag.type,
        triggered: flag.triggered !== undefined ? Boolean(flag.triggered) : true,
        questionNumber: flag.questionNumber ?? null,
        response: flag.response,
        severity: nextSeverity
      });
    } else {
      const existingRank = severityRank[existing.severity] || 0;
      const nextRank = severityRank[nextSeverity] || 0;
      flagMap.set(key, {
        type: existing.type,
        triggered: Boolean(existing.triggered || flag.triggered),
        questionNumber: existing.questionNumber ?? flag.questionNumber ?? null,
        response: flag.response || existing.response,
        severity: nextRank >= existingRank ? nextSeverity : existing.severity
      });
    }
  };

  // Preserve any existing risk flags computed by ScorerFactory
  if (Array.isArray(this.result.riskFlags)) {
    for (const existingFlag of this.result.riskFlags) {
      upsertFlag({
        type: existingFlag.type,
        triggered: existingFlag.triggered,
        questionNumber: existingFlag.questionNumber,
        response: existingFlag.response,
        severity: existingFlag.severity
      });
    }
  }

  // Check for suicidal ideation (PHQ-9 question 9)
  if (this.questionnaireType === 'PHQ-9' && Array.isArray(this.answers)) {
    const suicidalIdeationAnswer = this.answers.find(answer => answer.questionNumber === 9);
    if (suicidalIdeationAnswer && suicidalIdeationAnswer.selectedValue > 0) {
      upsertFlag({
        type: 'suicidal_ideation',
        triggered: true,
        questionNumber: 9,
        response: suicidalIdeationAnswer.selectedText,
        severity: suicidalIdeationAnswer.selectedValue >= 2 ? 'critical' : 'high'
      });
    }
  }

  // Check for severe or moderately severe symptoms based on severity level
  const level = this.result.severityLevel?.level;
  if (level === 'severe') {
    upsertFlag({
      type: 'severe_symptoms',
      triggered: true,
      questionNumber: null,
      response: `Total score: ${this.result.totalScore}`,
      severity: 'high'
    });
  } else if (level === 'moderately_severe') {
    upsertFlag({
      type: 'severe_symptoms',
      triggered: true,
      questionNumber: null,
      response: `Moderately severe symptoms (total score: ${this.result.totalScore})`,
      severity: 'moderate'
    });
  }

  const flags = Array.from(flagMap.values());
  this.result.riskFlags = flags;

  // Flag for review if any triggered risk flags are present
  this.flaggedForReview = flags.some(flag => flag.triggered);

  return flags;
};

// Static method to get latest response for a user and questionnaire type
responseSchema.statics.getLatestForUser = function(userId, questionnaireType) {
  return this.findOne({ 
    userId, 
    questionnaireType,
    status: 'completed'
  })
  .sort({ completedAt: -1 })
  .populate('questionnaireId');
};

// Static method to get response history for a user
responseSchema.statics.getHistoryForUser = function(userId, questionnaireType = null, limit = 10) {
  const query = { userId, status: 'completed' };
  if (questionnaireType) {
    query.questionnaireType = questionnaireType;
  }
  
  return this.find(query)
    .sort({ completedAt: -1 })
    .limit(limit)
    .populate('questionnaireId');
};

// Pre-save middleware
responseSchema.pre('save', function(next) {
  // Set completion time when status changes to completed (even if completedAt was set prior to save)
  if (this.isModified('status') && this.status === 'completed') {
    if (!this.completedAt) {
      this.completedAt = new Date();
    }
    if (this.timeToComplete === undefined || this.timeToComplete === null) {
      this.timeToComplete = this.calculateTimeToComplete();
    } else if (typeof this.timeToComplete === 'number') {
      this.timeToComplete = Math.max(0, Math.round(this.timeToComplete));
    }
  }
  
  // Check for risk flags when result is calculated
  if (this.isModified('result') && this.result) {
    this.checkRiskFlags();
  }
  
  next();
});

const Response = mongoose.model('Response', responseSchema);

module.exports = Response;