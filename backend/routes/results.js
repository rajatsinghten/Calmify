const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Response = require('../models/Response');
const { authenticateToken } = require('../middleware/auth');
const { validateRequest, validateObjectIdParam, resultsValidation } = require('../utils/validation');

const ALLOWED_QUESTIONNAIRE_TYPES = ['PHQ-9', 'GAD-7', 'GHQ-12', 'GHQ-28'];
const ALLOWED_REVIEW_STATUSES = ['pending', 'reviewed', 'all'];

const formatUserDisplayName = (userDoc) => {
  if (!userDoc) return null;
  const fullName = [userDoc.profile?.firstName, userDoc.profile?.lastName].filter(Boolean).join(' ').trim();
  return fullName || userDoc.username || null;
};

const formatQuestionnaireSummary = (response) => {
  if (response.questionnaireId && typeof response.questionnaireId === 'object') {
    return {
      id: response.questionnaireId._id,
      name: response.questionnaireId.name,
      type: response.questionnaireId.type,
      description: response.questionnaireId.description
    };
  }
  return {
    id: response.questionnaireId || null,
    name: response.questionnaireType,
    type: response.questionnaireType,
    description: undefined
  };
};

/**
 * @route   GET /api/results/user/:userId/latest
 * @desc    Get latest results for a specific user
 * @access  Authenticated users (own data) or admin
 */
router.get('/user/:userId/latest',
  authenticateToken,
  validateObjectIdParam('userId'),
  async (req, res) => {
    try {
      const { userId } = req.params;
      const { questionnaireType } = req.query;

      // Check authorization - users can only access their own data unless admin
      if (req.user.id !== userId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Can only access your own results.'
        });
      }

      const filter = { userId, status: 'completed' };
      if (questionnaireType !== undefined) {
        if (typeof questionnaireType !== 'string' || !ALLOWED_QUESTIONNAIRE_TYPES.includes(questionnaireType)) {
          return res.status(400).json({
            success: false,
            message: 'Invalid questionnaireType parameter'
          });
        }
        filter.questionnaireType = questionnaireType;
      }

      const latestResponse = await Response.findOne(filter)
        .populate('questionnaireId', 'name type description maxScore')
        .sort({ completedAt: -1 });

      if (!latestResponse) {
        return res.status(404).json({
          success: false,
          message: 'No completed results found'
        });
      }

      const qSummary = formatQuestionnaireSummary(latestResponse);
      const result = {
        id: latestResponse._id,
        sessionId: latestResponse.sessionId,
        questionnaire: {
          id: qSummary.id,
          name: qSummary.name,
          type: qSummary.type,
          description: qSummary.description
        },
        completedAt: latestResponse.completedAt,
        timeToComplete: latestResponse.timeToComplete,
        result: {
          totalScore: latestResponse.result.totalScore,
          maxPossibleScore: latestResponse.result.maxPossibleScore,
          percentageScore: latestResponse.result.percentageScore,
          ...(latestResponse.result.binaryScore !== undefined ? { binaryScore: latestResponse.result.binaryScore } : {}),
          ...(latestResponse.result.maxBinaryScore !== undefined ? { maxBinaryScore: latestResponse.result.maxBinaryScore } : {}),
          severityLevel: latestResponse.result.severityLevel,
          categoryScores: latestResponse.result.categoryScores,
          interpretation: latestResponse.result.severityLevel.description,
          recommendations: latestResponse.result.severityLevel.recommendations
        },
        flaggedForReview: latestResponse.flaggedForReview,
        riskFlags: latestResponse.result.riskFlags?.filter(flag => flag.triggered) || []
      };

      res.status(200).json({
        success: true,
        message: 'Latest results retrieved successfully',
        data: { result }
      });
    } catch (error) {
      console.error('Error fetching latest results:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch latest results',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   GET /api/results/user/:userId/history
 * @desc    Get historical results for a specific user
 * @access  Authenticated users (own data) or admin
 */
router.get('/user/:userId/history',
  authenticateToken,
  validateObjectIdParam('userId'),
  async (req, res) => {
    try {
      const { userId } = req.params;
      const {
        questionnaireType,
        limit = 10,
        page = 1,
        startDate,
        endDate,
        includeRiskFlags = false
      } = req.query;

      // Check authorization
      if (req.user.id !== userId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Can only access your own results.'
        });
      }

      const filter = { userId, status: 'completed' };

      if (questionnaireType !== undefined) {
        if (typeof questionnaireType !== 'string' || !ALLOWED_QUESTIONNAIRE_TYPES.includes(questionnaireType)) {
          return res.status(400).json({
            success: false,
            message: 'Invalid questionnaireType parameter'
          });
        }
        filter.questionnaireType = questionnaireType;
      }

      if (startDate !== undefined || endDate !== undefined) {
        filter.completedAt = {};
        if (startDate !== undefined) {
          if (typeof startDate !== 'string' || Number.isNaN(Date.parse(startDate))) {
            return res.status(400).json({ success: false, message: 'Invalid startDate parameter' });
          }
          filter.completedAt.$gte = new Date(startDate);
        }
        if (endDate !== undefined) {
          if (typeof endDate !== 'string' || Number.isNaN(Date.parse(endDate))) {
            return res.status(400).json({ success: false, message: 'Invalid endDate parameter' });
          }
          filter.completedAt.$lte = new Date(endDate);
        }
      }

      const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
      const parsedPage = Math.max(1, parseInt(page, 10) || 1);
      const skip = (parsedPage - 1) * parsedLimit;

      const responses = await Response.find(filter)
        .populate('questionnaireId', 'name type description maxScore')
        .sort({ completedAt: -1 })
        .limit(parsedLimit)
        .skip(skip);

      const total = await Response.countDocuments(filter);

      const results = responses.map(response => {
        const qSummary = formatQuestionnaireSummary(response);
        const result = {
          id: response._id,
          sessionId: response.sessionId,
          questionnaire: {
            id: qSummary.id,
            name: qSummary.name,
            type: qSummary.type
          },
          completedAt: response.completedAt,
          timeToComplete: response.timeToComplete,
          result: {
            totalScore: response.result.totalScore,
            maxPossibleScore: response.result.maxPossibleScore,
            percentageScore: response.result.percentageScore,
            severityLevel: response.result.severityLevel.level,
            severityDescription: response.result.severityLevel.description
          },
          flaggedForReview: response.flaggedForReview
        };

        if (includeRiskFlags === 'true') {
          result.riskFlags = response.result.riskFlags?.filter(flag => flag.triggered) || [];
        }

        return result;
      });

      // Calculate trends if multiple results
      let trends = null;
      if (results.length > 1) {
        trends = {
          scoreImprovement: results[0].result.totalScore - results[results.length - 1].result.totalScore,
          severityTrend: results[0].result.severityLevel !== results[results.length - 1].result.severityLevel,
          averageScore: results.reduce((sum, r) => sum + r.result.totalScore, 0) / results.length
        };
      }

      res.status(200).json({
        success: true,
        message: 'Results history retrieved successfully',
        data: {
          results,
          trends,
          pagination: {
            current: parsedPage,
            total: Math.ceil(total / parsedLimit),
            count: results.length,
            totalResults: total
          }
        }
      });
    } catch (error) {
      console.error('Error fetching results history:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch results history',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   GET /api/results/response/:responseId
 * @desc    Get detailed results for a specific response
 * @access  Authenticated users (own data) or admin
 */
router.get('/response/:responseId',
  authenticateToken,
  validateObjectIdParam('responseId'),
  async (req, res) => {
    try {
      const { responseId } = req.params;
      const { includeAnswers = false } = req.query;

      const response = await Response.findById(responseId)
        .populate('questionnaireId', 'name type description questions maxScore');

      if (!response) {
        return res.status(404).json({
          success: false,
          message: 'Response not found'
        });
      }

      // Check authorization
      if (response.userId.toString() !== req.user.id && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Can only access your own results.'
        });
      }

      if (response.status !== 'completed') {
        return res.status(400).json({
          success: false,
          message: 'Response is not completed'
        });
      }

      const qSummary = formatQuestionnaireSummary(response);
      const questionsList = Array.isArray(response.questionnaireId?.questions)
        ? response.questionnaireId.questions
        : [];

      const result = {
        id: response._id,
        sessionId: response.sessionId,
        questionnaire: {
          id: qSummary.id,
          name: qSummary.name,
          type: qSummary.type,
          description: qSummary.description
        },
        completedAt: response.completedAt,
        timeToComplete: response.timeToComplete,
        result: {
          totalScore: response.result.totalScore,
          maxPossibleScore: response.result.maxPossibleScore,
          percentageScore: response.result.percentageScore,
          ...(response.result.binaryScore !== undefined ? { binaryScore: response.result.binaryScore } : {}),
          ...(response.result.maxBinaryScore !== undefined ? { maxBinaryScore: response.result.maxBinaryScore } : {}),
          severityLevel: response.result.severityLevel,
          categoryScores: response.result.categoryScores,
          riskFlags: response.result.riskFlags?.filter(flag => flag.triggered) || []
        },
        flaggedForReview: response.flaggedForReview
      };

      // Include answers if requested and user is admin or owns the data
      if (includeAnswers === 'true') {
        result.answers = response.answers.map(answer => {
          const question = questionsList.find(
            q => q.questionNumber === answer.questionNumber
          );
          return {
            questionNumber: answer.questionNumber,
            questionText: question?.questionText,
            selectedValue: answer.selectedValue,
            selectedText: answer.selectedText,
            responseTime: answer.responseTime,
            category: question?.category
          };
        });
      }

      res.status(200).json({
        success: true,
        message: 'Detailed results retrieved successfully',
        data: { result }
      });
    } catch (error) {
      console.error('Error fetching detailed results:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch detailed results',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   GET /api/results/admin/aggregate
 * @desc    Get aggregate results for admin analytics using MongoDB aggregation pipeline
 * @access  Admin only
 */
router.get('/admin/aggregate',
  authenticateToken,
  resultsValidation.adminAggregate,
  validateRequest,
  async (req, res) => {
    try {
      // Check admin privileges
      if (req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Admin privileges required.'
        });
      }

      const {
        questionnaireType,
        startDate,
        endDate,
        groupBy = 'month',
        includeTrends = false
      } = req.query;

      const filter = { status: 'completed' };

      if (questionnaireType) {
        filter.questionnaireType = questionnaireType;
      }

      if (startDate || endDate) {
        filter.completedAt = {};
        if (startDate) filter.completedAt.$gte = new Date(startDate);
        if (endDate) filter.completedAt.$lte = new Date(endDate);
      }

      const facetStages = {
        overview: [
          {
            $group: {
              _id: null,
              totalResponses: { $sum: 1 },
              averageScore: { $avg: '$result.totalScore' },
              minScore: { $min: '$result.totalScore' },
              maxScore: { $max: '$result.totalScore' },
              riskFlagged: { $sum: { $cond: ['$flaggedForReview', 1, 0] } },
              avgCompletionTime: { $avg: { $ifNull: ['$timeToComplete', 0] } }
            }
          }
        ],
        severityCounts: [
          {
            $group: {
              _id: { $ifNull: ['$result.severityLevel.level', 'unknown'] },
              count: { $sum: 1 }
            }
          }
        ],
        byType: [
          {
            $group: {
              _id: '$questionnaireType',
              totalResponses: { $sum: 1 },
              averageScore: { $avg: '$result.totalScore' },
              minScore: { $min: '$result.totalScore' },
              maxScore: { $max: '$result.totalScore' },
              riskFlagged: { $sum: { $cond: ['$flaggedForReview', 1, 0] } }
            }
          }
        ],
        byTypeSeverity: [
          {
            $group: {
              _id: {
                type: '$questionnaireType',
                level: { $ifNull: ['$result.severityLevel.level', 'unknown'] }
              },
              count: { $sum: 1 }
            }
          }
        ]
      };

      if (includeTrends === 'true') {
        const effectiveDateExpr = { $ifNull: ['$completedAt', '$createdAt'] };
        let periodKeyExpr;
        if (groupBy === 'day') {
          periodKeyExpr = { $dateToString: { format: '%Y-%m-%d', date: effectiveDateExpr } };
        } else if (groupBy === 'week') {
          const weekStartExpr = {
            $subtract: [
              effectiveDateExpr,
              { $multiply: [{ $subtract: [{ $dayOfWeek: effectiveDateExpr }, 1] }, 86400000] }
            ]
          };
          periodKeyExpr = { $dateToString: { format: '%Y-%m-%d', date: weekStartExpr } };
        } else {
          periodKeyExpr = { $dateToString: { format: '%Y-%m', date: effectiveDateExpr } };
        }

        facetStages.trendsOverview = [
          { $addFields: { periodKey: periodKeyExpr } },
          {
            $group: {
              _id: '$periodKey',
              totalResponses: { $sum: 1 },
              averageScore: { $avg: '$result.totalScore' },
              minScore: { $min: '$result.totalScore' },
              maxScore: { $max: '$result.totalScore' },
              riskFlagged: { $sum: { $cond: ['$flaggedForReview', 1, 0] } }
            }
          },
          { $sort: { _id: 1 } }
        ];
        facetStages.trendsSeverity = [
          { $addFields: { periodKey: periodKeyExpr } },
          {
            $group: {
              _id: {
                period: '$periodKey',
                level: { $ifNull: ['$result.severityLevel.level', 'unknown'] }
              },
              count: { $sum: 1 }
            }
          }
        ];
      }

      const [aggResult] = await Response.aggregate([
        { $match: filter },
        { $facet: facetStages }
      ]);

      const rawOverview = aggResult?.overview?.[0];
      const severityDistribution = {};
      for (const row of aggResult?.severityCounts || []) {
        severityDistribution[row._id] = row.count;
      }

      const aggregateStats = rawOverview
        ? {
            totalResponses: rawOverview.totalResponses,
            averageScore: Math.round((rawOverview.averageScore || 0) * 100) / 100,
            minScore: rawOverview.minScore ?? 0,
            maxScore: rawOverview.maxScore ?? 0,
            severityDistribution,
            riskFlagged: rawOverview.riskFlagged || 0,
            riskPercentage: rawOverview.totalResponses > 0
              ? Math.round(((rawOverview.riskFlagged || 0) / rawOverview.totalResponses) * 10000) / 100
              : 0
          }
        : {
            totalResponses: 0,
            averageScore: 0,
            minScore: 0,
            maxScore: 0,
            severityDistribution: {},
            riskFlagged: 0,
            riskPercentage: 0
          };

      const typeSeverityMap = {};
      for (const row of aggResult?.byTypeSeverity || []) {
        const type = row._id.type;
        if (!typeSeverityMap[type]) typeSeverityMap[type] = {};
        typeSeverityMap[type][row._id.level] = row.count;
      }

      const typeStats = {};
      for (const row of aggResult?.byType || []) {
        typeStats[row._id] = {
          totalResponses: row.totalResponses,
          averageScore: Math.round((row.averageScore || 0) * 100) / 100,
          minScore: row.minScore ?? 0,
          maxScore: row.maxScore ?? 0,
          severityDistribution: typeSeverityMap[row._id] || {},
          riskFlagged: row.riskFlagged || 0,
          riskPercentage: row.totalResponses > 0
            ? Math.round(((row.riskFlagged || 0) / row.totalResponses) * 10000) / 100
            : 0
        };
      }

      let trends = null;
      if (includeTrends === 'true') {
        const trendSeverityMap = {};
        for (const row of aggResult?.trendsSeverity || []) {
          const period = row._id.period;
          if (!trendSeverityMap[period]) trendSeverityMap[period] = {};
          trendSeverityMap[period][row._id.level] = row.count;
        }
        trends = {};
        for (const row of aggResult?.trendsOverview || []) {
          trends[row._id] = {
            totalResponses: row.totalResponses,
            averageScore: Math.round((row.averageScore || 0) * 100) / 100,
            minScore: row.minScore ?? 0,
            maxScore: row.maxScore ?? 0,
            severityDistribution: trendSeverityMap[row._id] || {},
            riskFlagged: row.riskFlagged || 0,
            riskPercentage: row.totalResponses > 0
              ? Math.round(((row.riskFlagged || 0) / row.totalResponses) * 10000) / 100
              : 0
          };
        }
      }

      const additionalMetrics = {
        averageCompletionTime: rawOverview
          ? Math.round((rawOverview.avgCompletionTime || 0) * 100) / 100
          : 0,
        completionRate: aggregateStats.totalResponses > 0 ? 100 : 0,
        mostCommonSeverity: Object.entries(aggregateStats.severityDistribution)
          .sort(([, a], [, b]) => b - a)[0]?.[0] || 'unknown',
        riskAssessmentNeeded: aggregateStats.riskFlagged
      };

      res.status(200).json({
        success: true,
        message: 'Aggregate results retrieved successfully',
        data: {
          overview: aggregateStats,
          byQuestionnaireType: typeStats,
          additionalMetrics,
          trends,
          period: {
            startDate: startDate || 'all',
            endDate: endDate || 'all',
            groupBy
          }
        }
      });
    } catch (error) {
      console.error('Error fetching aggregate results:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch aggregate results',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

/**
 * @route   GET /api/results/admin/risk-flagged
 * @desc    Get responses flagged for review
 * @access  Admin only
 */
router.get('/admin/risk-flagged', authenticateToken, async (req, res) => {
  try {
    // Check admin privileges
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Admin privileges required.'
      });
    }

    const {
      limit = 20,
      page = 1,
      questionnaireType,
      reviewStatus = 'pending'
    } = req.query;

    if (typeof reviewStatus !== 'string' || !ALLOWED_REVIEW_STATUSES.includes(reviewStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid reviewStatus parameter'
      });
    }

    const filter = {
      flaggedForReview: true,
      status: 'completed'
    };

    if (questionnaireType !== undefined) {
      if (typeof questionnaireType !== 'string' || !ALLOWED_QUESTIONNAIRE_TYPES.includes(questionnaireType)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid questionnaireType parameter'
        });
      }
      filter.questionnaireType = questionnaireType;
    }

    if (reviewStatus === 'reviewed') {
      filter.reviewedBy = { $exists: true, $ne: null };
    } else if (reviewStatus === 'pending') {
      filter.reviewedBy = { $exists: false };
    }

    const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const skip = (parsedPage - 1) * parsedLimit;

    const responses = await Response.find(filter)
      .populate('userId', 'username email profile')
      .populate('questionnaireId', 'name type')
      .populate('reviewedBy', 'username email profile')
      .sort({ completedAt: -1 })
      .limit(parsedLimit)
      .skip(skip);

    const total = await Response.countDocuments(filter);

    const flaggedResults = responses.map(response => {
      const qSummary = formatQuestionnaireSummary(response);
      return {
        id: response._id,
        sessionId: response.sessionId,
        user: response.userId ? {
          id: response.userId._id,
          username: response.userId.username,
          name: formatUserDisplayName(response.userId),
          email: response.userId.email
        } : null,
        questionnaire: {
          name: qSummary.name,
          type: qSummary.type
        },
        completedAt: response.completedAt,
        result: response.result ? {
          totalScore: response.result.totalScore,
          severityLevel: response.result.severityLevel?.level,
          riskFlags: response.result.riskFlags?.filter(flag => flag.triggered) || []
        } : null,
        reviewStatus: response.reviewedBy ? 'reviewed' : 'pending',
        reviewedBy: response.reviewedBy ? {
          username: response.reviewedBy.username,
          name: formatUserDisplayName(response.reviewedBy),
          email: response.reviewedBy.email
        } : null,
        reviewedAt: response.reviewedAt,
        reviewNotes: response.reviewNotes
      };
    });

    res.status(200).json({
      success: true,
      message: 'Risk-flagged results retrieved successfully',
      data: {
        flaggedResults,
        pagination: {
          current: parsedPage,
          total: Math.ceil(total / parsedLimit),
          count: flaggedResults.length,
          totalFlagged: total
        }
      }
    });
  } catch (error) {
    console.error('Error fetching risk-flagged results:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch risk-flagged results',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

/**
 * @route   POST /api/results/admin/review/:responseId
 * @desc    Mark a flagged response as reviewed
 * @access  Admin only
 */
router.post('/admin/review/:responseId',
  authenticateToken,
  validateObjectIdParam('responseId'),
  resultsValidation.adminReview,
  validateRequest,
  async (req, res) => {
    try {
      // Check admin privileges
      if (req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Admin privileges required.'
        });
      }

      const { responseId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(responseId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid response ID'
        });
      }

      const { reviewNotes, actionTaken } = req.body;

      const response = await Response.findById(responseId);
      if (!response) {
        return res.status(404).json({
          success: false,
          message: 'Response not found'
        });
      }

      if (!response.flaggedForReview) {
        return res.status(400).json({
          success: false,
          message: 'Response is not flagged for review'
        });
      }

      response.reviewedBy = req.user.id;
      response.reviewedAt = new Date();
      response.reviewNotes = reviewNotes;
      response.metadata = response.metadata || {};
      response.metadata.actionTaken = actionTaken;

      await response.save();

      res.status(200).json({
        success: true,
        message: 'Response marked as reviewed successfully',
        data: {
          responseId: response._id,
          reviewedAt: response.reviewedAt,
          reviewedBy: req.user.id
        }
      });
    } catch (error) {
      console.error('Error marking response as reviewed:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to mark response as reviewed',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

module.exports = router;
