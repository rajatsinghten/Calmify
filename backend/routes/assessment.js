const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const Assessment = require('../models/Assessment');
const { authenticateToken } = require('../middleware/auth');
const { validateRequest } = require('../utils/validation');
const { body, param, query } = require('express-validator');

// Canonical server-side definitions for comprehensive assessment scoring
const ASSESSMENT_DEFINITIONS = {
  'GAD-7': {
    questionCount: 7,
    maxPossibleScore: 21,
    questions: [
      'Feeling nervous, anxious, or on edge',
      'Not being able to stop or control worrying',
      'Worrying too much about different things',
      'Trouble relaxing',
      'Being so restless that it is hard to sit still',
      'Becoming easily annoyed or irritable',
      'Feeling afraid, as if something awful might happen'
    ],
    options: [
      'Not at all',
      'Several days',
      'More than half the days',
      'Nearly every day'
    ],
    thresholds: [
      { min: 0, max: 4, level: 'Minimal', normalized: 'minimal', rank: 0, description: 'Minimal anxiety', color: 'text-green-600' },
      { min: 5, max: 9, level: 'Mild', normalized: 'mild', rank: 1, description: 'Mild anxiety', color: 'text-yellow-600' },
      { min: 10, max: 14, level: 'Moderate', normalized: 'moderate', rank: 2, description: 'Moderate anxiety', color: 'text-orange-600' },
      { min: 15, max: 21, level: 'Severe', normalized: 'severe', rank: 4, description: 'Severe anxiety', color: 'text-red-600' }
    ]
  },
  'PHQ-9': {
    questionCount: 9,
    maxPossibleScore: 27,
    questions: [
      'Little interest or pleasure in doing things',
      'Feeling down, depressed, or hopeless',
      'Trouble falling or staying asleep, or sleeping too much',
      'Feeling tired or having little energy',
      'Poor appetite or overeating',
      'Feeling bad about yourself or that you are a failure or have let yourself or your family down',
      'Trouble concentrating on things, such as reading the newspaper or watching television',
      'Moving or speaking so slowly that other people could have noticed. Or the opposite being so fidgety or restless that you have been moving around a lot more than usual',
      'Thoughts that you would be better off dead, or of hurting yourself'
    ],
    options: [
      'Not at all',
      'Several days',
      'More than half the days',
      'Nearly every day'
    ],
    thresholds: [
      { min: 0, max: 4, level: 'Minimal', normalized: 'minimal', rank: 0, description: 'Minimal depression', color: 'text-green-600' },
      { min: 5, max: 9, level: 'Mild', normalized: 'mild', rank: 1, description: 'Mild depression', color: 'text-yellow-600' },
      { min: 10, max: 14, level: 'Moderate', normalized: 'moderate', rank: 2, description: 'Moderate depression', color: 'text-orange-600' },
      { min: 15, max: 19, level: 'Moderately severe', normalized: 'moderately severe', rank: 3, description: 'Moderately severe depression', color: 'text-red-600' },
      { min: 20, max: 27, level: 'Severe', normalized: 'severe', rank: 4, description: 'Severe depression', color: 'text-red-800' }
    ]
  },
  'GHQ-12': {
    questionCount: 12,
    maxPossibleScore: 36,
    questions: [
      "Been able to concentrate on whatever you're doing?",
      'Lost much sleep over worry?',
      'Felt that you were playing a useful part in things?',
      'Felt capable of making decisions about things?',
      'Felt constantly under strain?',
      "Felt you couldn't overcome your difficulties?",
      'Been able to enjoy your normal day-to-day activities?',
      'Been able to face up to problems?',
      'Been feeling unhappy or depressed?',
      'Been losing confidence in yourself?',
      'Been thinking of yourself as a worthless person?',
      'Been feeling reasonably happy, all things considered?'
    ],
    options: [
      'Better than usual',
      'Same as usual',
      'Less than usual',
      'Much less than usual'
    ],
    thresholds: [
      { min: 0, max: 11, level: 'Good', normalized: 'minimal', rank: 0, description: 'Good mental health', color: 'text-green-600' },
      { min: 12, max: 15, level: 'Mild distress', normalized: 'mild', rank: 1, description: 'Mild psychological distress', color: 'text-yellow-600' },
      { min: 16, max: 20, level: 'Moderate distress', normalized: 'moderate', rank: 2, description: 'Moderate psychological distress', color: 'text-orange-600' },
      { min: 21, max: 36, level: 'Severe distress', normalized: 'severe', rank: 4, description: 'Severe psychological distress', color: 'text-red-600' }
    ]
  }
};

const FUNCTIONAL_IMPACT_DEFINITION = {
  questionText: 'If you checked off any problems, how difficult have these problems made it for you to do your work, take care of things at home, or get along with other people?',
  options: [
    'Not difficult at all',
    'Somewhat difficult',
    'Very difficult',
    'Extremely difficult'
  ]
};

const getSeverityThreshold = (type, score) => {
  const def = ASSESSMENT_DEFINITIONS[type];
  for (const threshold of def.thresholds) {
    if (score >= threshold.min && score <= threshold.max) {
      return threshold;
    }
  }
  return def.thresholds[def.thresholds.length - 1];
};

const validateAndScoreQuestionnaire = (type, payload) => {
  const def = ASSESSMENT_DEFINITIONS[type];
  if (!payload || !Array.isArray(payload.questions) || payload.questions.length !== def.questionCount) {
    return { error: `${type} must contain exactly ${def.questionCount} questions` };
  }

  const seenNumbers = new Set();
  const normalizedQuestions = [];

  for (const item of payload.questions) {
    if (!item || typeof item !== 'object') {
      return { error: `Invalid question entry in ${type}` };
    }
    const qNum = item.questionNumber;
    const val = item.selectedValue;

    if (!Number.isInteger(qNum) || qNum < 1 || qNum > def.questionCount) {
      return { error: `Invalid questionNumber in ${type}: must be integer 1..${def.questionCount}` };
    }
    if (seenNumbers.has(qNum)) {
      return { error: `Duplicate questionNumber ${qNum} in ${type}` };
    }
    if (!Number.isInteger(val) || val < 0 || val > 3) {
      return { error: `Invalid selectedValue for ${type} question ${qNum}: must be integer 0..3` };
    }

    seenNumbers.add(qNum);
    normalizedQuestions.push({
      questionNumber: qNum,
      questionText: def.questions[qNum - 1],
      selectedValue: val,
      selectedText: def.options[val]
    });
  }

  if (seenNumbers.size !== def.questionCount) {
    return { error: `${type} must contain contiguous question numbers 1..${def.questionCount}` };
  }

  normalizedQuestions.sort((a, b) => a.questionNumber - b.questionNumber);
  const totalScore = normalizedQuestions.reduce((sum, q) => sum + q.selectedValue, 0);
  const threshold = getSeverityThreshold(type, totalScore);

  return {
    data: {
      type,
      questions: normalizedQuestions,
      totalScore,
      maxPossibleScore: def.maxPossibleScore,
      severityLevel: {
        level: threshold.level,
        description: threshold.description,
        color: threshold.color
      }
    },
    threshold
  };
};

const computeServerRecommendations = (maxRank, impactValue, hasSuicidalIdeation) => {
  const recommendations = [];

  if (hasSuicidalIdeation) {
    recommendations.push('If you are having thoughts of self-harm or suicide, call or text 988 (Suicide & Crisis Lifeline) or contact 911 immediately.');
    recommendations.push('Please connect with a licensed mental health counselor right away.');
  }

  if (maxRank >= 2) {
    recommendations.push('Consider speaking with a mental health professional');
    recommendations.push('Practice stress management techniques like meditation or deep breathing');
    recommendations.push('Maintain regular sleep schedule and physical activity');
  }

  if (maxRank >= 3) {
    recommendations.push('Seek professional counseling or therapy');
    recommendations.push('Consider contacting a crisis helpline if needed');
  }

  if (impactValue >= 2) {
    recommendations.push('Focus on functional improvement and daily activity management');
  }

  if (recommendations.length === 0) {
    recommendations.push('Continue maintaining healthy lifestyle habits and check in regularly with your wellbeing');
  }

  return recommendations;
};

// Validation middleware for assessment submission
const assessmentValidation = {
  submit: [
    body('questionnaires').isObject().withMessage('Questionnaires data is required'),
    body('questionnaires.GAD-7').isObject().withMessage('GAD-7 results are required'),
    body('questionnaires.GAD-7.questions').isArray({ min: 7, max: 7 }).withMessage('GAD-7 must have 7 questions'),
    body('questionnaires.PHQ-9').isObject().withMessage('PHQ-9 results are required'),
    body('questionnaires.PHQ-9.questions').isArray({ min: 9, max: 9 }).withMessage('PHQ-9 must have 9 questions'),
    body('questionnaires.GHQ-12').isObject().withMessage('GHQ-12 results are required'),
    body('questionnaires.GHQ-12.questions').isArray({ min: 12, max: 12 }).withMessage('GHQ-12 must have 12 questions'),
    body('functionalImpact').isObject().withMessage('Functional impact data is required'),
    body('functionalImpact.selectedValue').isInt({ min: 0, max: 3 }).withMessage('Functional impact selectedValue must be an integer between 0 and 3'),
    body('overallResults').optional().isObject(),
    body('timeToComplete').optional().isNumeric().withMessage('Time to complete must be a number'),
    body('startedAt').optional().isISO8601().withMessage('Started at must be a valid date'),
    body('deviceType').optional().isIn(['mobile', 'tablet', 'desktop', 'unknown']).withMessage('Invalid device type'),
    body('notes').optional().isString().isLength({ max: 1000 }).withMessage('Notes must be at most 1000 characters')
  ],
  sessionIdParam: [
    param('sessionId')
      .isString()
      .trim()
      .isLength({ min: 1, max: 100 })
      .matches(/^[a-zA-Z0-9_-]+$/)
      .withMessage('Invalid sessionId parameter')
  ]
};

/**
 * @route   POST /api/assessment/submit
 * @desc    Submit a completed comprehensive mental health assessment
 * @access  Authenticated users (patients only)
 */
router.post('/submit',
  authenticateToken,
  assessmentValidation.submit,
  validateRequest,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const userRole = req.user.role;

      if (userRole !== 'patient') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Assessments are only available to patients.'
        });
      }

      const {
        questionnaires,
        functionalImpact,
        timeToComplete,
        startedAt,
        deviceType,
        notes
      } = req.body;

      // Server-side validation and scoring of all three questionnaires
      const requiredQuestionnaires = ['GAD-7', 'PHQ-9', 'GHQ-12'];
      const scoredQuestionnaires = {};
      const thresholds = {};

      for (const type of requiredQuestionnaires) {
        const result = validateAndScoreQuestionnaire(type, questionnaires[type]);
        if (result.error) {
          return res.status(400).json({
            success: false,
            message: result.error
          });
        }
        scoredQuestionnaires[type] = result.data;
        thresholds[type] = result.threshold;
      }

      const impactVal = functionalImpact.selectedValue;
      const normalizedFunctionalImpact = {
        questionText: FUNCTIONAL_IMPACT_DEFINITION.questionText,
        selectedValue: impactVal,
        selectedText: FUNCTIONAL_IMPACT_DEFINITION.options[impactVal]
      };

      // Compute overallSeverity and maxSeverityQuestionnaire strictly on server
      let maxRank = -1;
      let maxPct = -1;
      let overallSeverity = 'minimal';
      let maxSeverityQuestionnaire = 'GAD-7';

      for (const type of requiredQuestionnaires) {
        const t = thresholds[type];
        const q = scoredQuestionnaires[type];
        const pct = q.totalScore / q.maxPossibleScore;
        if (t.rank > maxRank || (t.rank === maxRank && pct > maxPct)) {
          maxRank = t.rank;
          maxPct = pct;
          overallSeverity = t.normalized;
          maxSeverityQuestionnaire = type;
        }
      }

      const phq9Q9 = scoredQuestionnaires['PHQ-9'].questions.find(q => q.questionNumber === 9);
      const hasSuicidalIdeation = Boolean(phq9Q9 && phq9Q9.selectedValue > 0);
      const recommendations = computeServerRecommendations(maxRank, impactVal, hasSuicidalIdeation);

      // Compute non-negative timestamps and duration without trusting forged values
      const completedAt = new Date();
      let startTime;
      let completionTime;

      if (startedAt) {
        const parsedStart = new Date(startedAt);
        startTime = parsedStart > completedAt ? completedAt : parsedStart;
        completionTime = Math.max(0, Math.round((completedAt.getTime() - startTime.getTime()) / 1000));
      } else if (timeToComplete !== undefined) {
        completionTime = Math.max(0, Math.round(Number(timeToComplete) || 0));
        startTime = new Date(completedAt.getTime() - completionTime * 1000);
      } else {
        completionTime = 0;
        startTime = completedAt;
      }

      const sessionId = uuidv4();

      const assessment = new Assessment({
        userId,
        sessionId,
        questionnaires: scoredQuestionnaires,
        functionalImpact: normalizedFunctionalImpact,
        overallResults: {
          overallSeverity,
          maxSeverityQuestionnaire,
          recommendations,
          riskFlags: []
        },
        status: 'completed',
        startedAt: startTime,
        completedAt,
        timeToComplete: completionTime,
        metadata: {
          userAgent: req.headers['user-agent'],
          ipAddress: req.ip,
          deviceType: deviceType || 'unknown',
          version: '1.0',
          notes: typeof notes === 'string' ? notes.trim() : undefined
        }
      });

      // pre('save') computes checkCrisisFlags() and clamps timeToComplete
      await assessment.save();

      const riskFlags = assessment.overallResults.riskFlags || [];
      const criticalFlags = riskFlags.filter(flag => flag.severity === 'critical');
      if (criticalFlags.length > 0) {
        console.warn(`CRITICAL ASSESSMENT ALERT: User ${userId}, Session ${sessionId}`, {
          flagTypes: criticalFlags.map(f => f.type),
          timestamp: new Date(),
          userId,
          sessionId
        });
      }

      const responseData = {
        id: assessment._id,
        sessionId: assessment.sessionId,
        completedAt: assessment.completedAt,
        timeToComplete: assessment.timeToComplete,
        overallResults: {
          overallSeverity: assessment.overallResults.overallSeverity,
          maxSeverityQuestionnaire: assessment.overallResults.maxSeverityQuestionnaire,
          recommendations: assessment.overallResults.recommendations,
          riskFlags: riskFlags.map(flag => ({
            type: flag.type,
            triggered: flag.triggered,
            severity: flag.severity
          }))
        },
        questionnaires: requiredQuestionnaires.reduce((acc, type) => {
          const q = assessment.questionnaires[type];
          acc[type] = {
            totalScore: q.totalScore,
            maxPossibleScore: q.maxPossibleScore,
            severityLevel: q.severityLevel
          };
          return acc;
        }, {}),
        functionalImpact: {
          selectedValue: assessment.functionalImpact.selectedValue,
          selectedText: assessment.functionalImpact.selectedText
        },
        flaggedForReview: assessment.flaggedForReview
      };

      res.status(201).json({
        success: true,
        message: 'Assessment submitted successfully',
        data: { assessment: responseData }
      });
    } catch (error) {
      console.error('Error submitting assessment:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to submit assessment',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   GET /api/assessment/latest
 * @desc    Get user's latest assessment results
 * @access  Authenticated users (patients only)
 */
router.get('/latest', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;

    if (userRole !== 'patient') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Assessments are only available to patients.'
      });
    }

    const assessment = await Assessment.getLatestForUser(userId);

    if (!assessment) {
      return res.status(200).json({
        success: true,
        message: 'No assessment found',
        data: { hasAssessment: false }
      });
    }

    const responseData = {
      id: assessment._id,
      sessionId: assessment.sessionId,
      completedAt: assessment.completedAt,
      timeToComplete: assessment.timeToComplete,
      overallResults: assessment.overallResults,
      questionnaires: assessment.questionnaires,
      functionalImpact: assessment.functionalImpact,
      flaggedForReview: assessment.flaggedForReview,
      hasAssessment: true
    };

    res.status(200).json({
      success: true,
      message: 'Latest assessment retrieved successfully',
      data: { assessment: responseData }
    });
  } catch (error) {
    console.error('Error retrieving latest assessment:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve assessment',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

/**
 * @route   GET /api/assessment/history
 * @desc    Get user's assessment history
 * @access  Authenticated users (patients only)
 */
router.get('/history',
  authenticateToken,
  [query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('Limit must be between 1 and 50')],
  validateRequest,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const userRole = req.user.role;
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));

      if (userRole !== 'patient') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Assessments are only available to patients.'
        });
      }

      const assessments = await Assessment.getHistoryForUser(userId, limit);

      const historyData = assessments.map(assessment => ({
        id: assessment._id,
        sessionId: assessment.sessionId,
        completedAt: assessment.completedAt,
        timeToComplete: assessment.timeToComplete,
        overallSeverity: assessment.overallResults.overallSeverity,
        maxSeverityQuestionnaire: assessment.overallResults.maxSeverityQuestionnaire,
        flaggedForReview: assessment.flaggedForReview
      }));

      res.status(200).json({
        success: true,
        message: 'Assessment history retrieved successfully',
        data: {
          assessments: historyData,
          count: historyData.length,
          hasHistory: historyData.length > 0
        }
      });
    } catch (error) {
      console.error('Error retrieving assessment history:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve assessment history',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   GET /api/assessment/:sessionId
 * @desc    Get specific assessment by session ID
 * @access  Authenticated users (patients only)
 */
router.get('/:sessionId',
  authenticateToken,
  assessmentValidation.sessionIdParam,
  validateRequest,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const userRole = req.user.role;
      const { sessionId } = req.params;

      if (userRole !== 'patient') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Assessments are only available to patients.'
        });
      }

      const assessment = await Assessment.findOne({
        sessionId,
        userId,
        status: 'completed'
      });

      if (!assessment) {
        return res.status(404).json({
          success: false,
          message: 'Assessment not found'
        });
      }

      const responseData = {
        id: assessment._id,
        sessionId: assessment.sessionId,
        completedAt: assessment.completedAt,
        timeToComplete: assessment.timeToComplete,
        overallResults: assessment.overallResults,
        questionnaires: assessment.questionnaires,
        functionalImpact: assessment.functionalImpact,
        flaggedForReview: assessment.flaggedForReview
      };

      res.status(200).json({
        success: true,
        message: 'Assessment retrieved successfully',
        data: { assessment: responseData }
      });
    } catch (error) {
      console.error('Error retrieving assessment:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve assessment',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   DELETE /api/assessment/:sessionId
 * @desc    Abandon an in-progress unflagged assessment (completed/flagged clinical assessments cannot be hidden or abandoned)
 * @access  Authenticated users (patients only)
 */
router.delete('/:sessionId',
  authenticateToken,
  assessmentValidation.sessionIdParam,
  validateRequest,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const userRole = req.user.role;
      const { sessionId } = req.params;

      if (userRole !== 'patient') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Assessments are only available to patients.'
        });
      }

      const assessment = await Assessment.findOne({ sessionId, userId });

      if (!assessment) {
        return res.status(404).json({
          success: false,
          message: 'Assessment not found'
        });
      }

      if (assessment.flaggedForReview || assessment.status === 'completed') {
        return res.status(403).json({
          success: false,
          message: 'Completed or clinically flagged assessments cannot be deleted or abandoned'
        });
      }

      assessment.status = 'abandoned';
      assessment.metadata = assessment.metadata || {};
      assessment.metadata.notes = 'Abandoned by user';
      await assessment.save();

      res.status(200).json({
        success: true,
        message: 'Assessment abandoned successfully',
        data: { sessionId: assessment.sessionId }
      });
    } catch (error) {
      console.error('Error deleting assessment:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to delete assessment',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

module.exports = router;
