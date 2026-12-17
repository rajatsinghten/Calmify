const mongoose = require('mongoose');

const questionSchema = new mongoose.Schema({
  questionText: {
    type: String,
    required: true,
    trim: true
  },
  questionNumber: {
    type: Number,
    required: true
  },
  options: [{
    text: {
      type: String,
      required: true
    },
    value: {
      type: Number,
      required: true
    }
  }],
  category: {
    type: String,
    enum: ['mood', 'anxiety', 'general_health', 'cognitive', 'behavioral', 'somatic'],
    default: 'general_health'
  }
});

const scoringRuleSchema = new mongoose.Schema({
  minScore: {
    type: Number,
    required: true
  },
  maxScore: {
    type: Number,
    required: true
  },
  level: {
    type: String,
    required: true,
    enum: ['minimal', 'mild', 'moderate', 'moderately_severe', 'severe']
  },
  description: {
    type: String,
    required: true
  },
  recommendations: [{
    type: String
  }]
});

const questionnaireSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  type: {
    type: String,
    required: true,
    enum: ['PHQ-9', 'GAD-7', 'GHQ-12', 'GHQ-28'],
    unique: true
  },
  description: {
    type: String,
    required: true,
    trim: true
  },
  instructions: {
    type: String,
    required: true
  },
  questions: [questionSchema],
  scoringRules: [scoringRuleSchema],
  maxScore: {
    type: Number,
    required: true
  },
  version: {
    type: String,
    default: '1.0'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  metadata: {
    timeToComplete: {
      type: Number, // in minutes
      default: 5
    },
    validatedPopulation: [String],
    psychometricProperties: {
      reliability: String,
      validity: String,
      sensitivity: Number,
      specificity: Number
    }
  }
}, {
  timestamps: true
});

// Index for faster queries
questionnaireSchema.index({ type: 1, isActive: 1 });

// Virtual for calculating total questions
questionnaireSchema.virtual('totalQuestions').get(function() {
  return this.questions.length;
});

// Method to get severity level based on score
questionnaireSchema.methods.getSeverityLevel = function(totalScore) {
  for (const rule of this.scoringRules) {
    if (totalScore >= rule.minScore && totalScore <= rule.maxScore) {
      return {
        level: rule.level,
        description: rule.description,
        recommendations: rule.recommendations,
        score: totalScore,
        maxScore: this.maxScore
      };
    }
  }
  return {
    level: 'unknown',
    description: 'Score out of defined range',
    recommendations: [],
    score: totalScore,
    maxScore: this.maxScore
  };
};

// Static method to get questionnaire by type
questionnaireSchema.statics.findByType = function(type) {
  return this.findOne({ type, isActive: true });
};

// Pre-save validation
questionnaireSchema.pre('save', function(next) {
  if (typeof this.maxScore !== 'number' || !Number.isFinite(this.maxScore) || this.maxScore <= 0) {
    return next(new Error('maxScore must be a positive number'));
  }

  if (!Array.isArray(this.questions) || this.questions.length === 0) {
    return next(new Error('Questionnaire must contain at least one question'));
  }

  const seenQuestionNumbers = new Set();
  for (const question of this.questions) {
    if (!Number.isInteger(question.questionNumber) || question.questionNumber < 1) {
      return next(new Error('Each questionNumber must be a positive integer'));
    }
    if (seenQuestionNumbers.has(question.questionNumber)) {
      return next(new Error(`Duplicate questionNumber: ${question.questionNumber}`));
    }
    seenQuestionNumbers.add(question.questionNumber);

    if (!Array.isArray(question.options) || question.options.length < 2) {
      return next(new Error(`Question ${question.questionNumber} must have at least 2 options`));
    }
    for (const opt of question.options) {
      if (typeof opt.value !== 'number' || !Number.isFinite(opt.value) || opt.value < 0) {
        return next(new Error(`Question ${question.questionNumber} has invalid negative or non-numeric option value`));
      }
    }
  }

  if (!Array.isArray(this.scoringRules) || this.scoringRules.length === 0) {
    return next(new Error('Questionnaire must contain at least one scoring rule'));
  }

  const sortedRules = [...this.scoringRules].sort((a, b) => a.minScore - b.minScore || a.maxScore - b.maxScore);
  for (let i = 0; i < sortedRules.length; i++) {
    const rule = sortedRules[i];
    if (
      !Number.isInteger(rule.minScore) ||
      !Number.isInteger(rule.maxScore) ||
      rule.minScore < 0 ||
      rule.maxScore < rule.minScore
    ) {
      return next(new Error('Each scoring rule must have valid integer minScore <= maxScore >= 0'));
    }
    if (i === 0 && rule.minScore !== 0) {
      return next(new Error('Scoring rules must start at 0'));
    }
    if (i > 0 && rule.minScore !== sortedRules[i - 1].maxScore + 1) {
      return next(new Error('Scoring rules must be contiguous and non-overlapping'));
    }
    if (i === sortedRules.length - 1 && rule.maxScore !== this.maxScore) {
      return next(new Error('Scoring rules must cover the full score range up to maxScore'));
    }
  }

  // Ensure question numbers are sequential
  this.questions.sort((a, b) => a.questionNumber - b.questionNumber);

  next();
});

const Questionnaire = mongoose.model('Questionnaire', questionnaireSchema);

module.exports = Questionnaire;