const { body, query, validationResult } = require('express-validator');
const mongoose = require('mongoose');

// Reusable MongoDB ObjectId param validator middleware
const validateObjectIdParam = (...paramNames) => {
  return (req, res, next) => {
    for (const name of paramNames) {
      const value = req.params[name];
      if (value !== undefined && !mongoose.Types.ObjectId.isValid(value)) {
        return res.status(400).json({
          success: false,
          error: `Invalid ${name} parameter`
        });
      }
    }
    next();
  };
};

// Validation middleware wrapper
const validate = (validations) => {
  return async (req, res, next) => {
    await Promise.all(validations.map(validation => validation.run(req)));

    const errors = validationResult(req);
    if (errors.isEmpty()) {
      return next();
    }

    res.status(400).json({
      error: 'Validation failed',
      details: errors.array()
    });
  };
};

// User registration validation
const validateRegistration = [
  body('username')
    .isLength({ min: 3, max: 30 })
    .withMessage('Username must be between 3 and 30 characters')
    .matches(/^[a-zA-Z0-9_]+$/)
    .withMessage('Username can only contain letters, numbers, and underscores'),
  
  body('email')
    .isEmail()
    .withMessage('Please provide a valid email')
    .normalizeEmail(),
  
  body('password')
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters long')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
    .withMessage('Password must contain at least one lowercase letter, one uppercase letter, and one number'),
  
  body('role')
    .optional()
    .isIn(['patient'])
    .withMessage('Self-registration is only permitted for patient accounts'),

  body(['profile.firstName', 'profile.lastName', 'profile.preferredName'])
    .optional()
    .isString().bail().trim().isLength({ max: 60 })
    .withMessage('Names must be 60 characters or fewer'),

  body('profile.age').optional().isInt({ min: 13, max: 120 }).toInt()
    .withMessage('Age must be between 13 and 120')
];

// Admin/counselor registration validation (used only by admin endpoints)
const validateAdminRegistration = [
  body('username')
    .isString()
    .isLength({ min: 3, max: 30 })
    .withMessage('Username must be between 3 and 30 characters')
    .matches(/^[a-zA-Z0-9_]+$/)
    .withMessage('Username can only contain letters, numbers, and underscores'),

  body('email')
    .isString()
    .isEmail()
    .withMessage('Please provide a valid email')
    .normalizeEmail(),

  body('password')
    .isString()
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
    .withMessage('Password must contain at least one lowercase letter, one uppercase letter, and one number'),

  body('role')
    .optional()
    .isIn(['admin', 'counselor'])
    .withMessage('Invalid role. Only admin and counselor roles are allowed')
];

// User login validation
const validateLogin = [
  body('email')
    .isString()
    .isEmail()
    .withMessage('Please provide a valid email')
    .normalizeEmail(),
  
  body('password')
    .isString()
    .notEmpty()
    .withMessage('Password is required')
];

// Profile update validation
const validateProfileUpdate = [
  body('profile.preferredName')
    .optional()
    .isString().bail().trim().isLength({ max: 60 })
    .withMessage('Preferred name must be 60 characters or fewer'),

  body('profile.firstName')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('First name must be between 1 and 50 characters'),
  
  body('profile.lastName')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Last name must be between 1 and 50 characters'),
  
  body('profile.age')
    .optional()
    .isInt({ min: 13, max: 120 })
    .withMessage('Age must be between 13 and 120'),
  
  body('profile.bio')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Bio must be less than 500 characters'),

  body('profile.avatar')
    .optional({ nullable: true })
    .isString()
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('Avatar must be a valid HTTP(S) URL'),

  body('preferences.crisisAlerts')
    .optional()
    .isBoolean()
    .withMessage('crisisAlerts must be a boolean'),

  body('preferences.emailNotifications')
    .optional()
    .isBoolean()
    .withMessage('emailNotifications must be a boolean'),

  body('preferences.anonymousMode')
    .optional()
    .isBoolean()
    .withMessage('anonymousMode must be a boolean')
];

// Session creation validation
const validateSessionCreation = [
  body('helperType')
    .isIn(['chatbot', 'peer', 'counselor'])
    .withMessage('Invalid helperType'),

  body('severity')
    .optional()
    .isIn(['mild', 'moderate', 'severe', 'critical'])
    .withMessage('Invalid severity'),

  body('title')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('Title must be between 1 and 100 characters'),
  
  body('description')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 1000 })
    .withMessage('Description must be less than 1000 characters')
];

// Message validation - accepts both 'message' and 'content.text' formats
const validateMessage = [
  // Check for either 'message' or 'content.text'
  body()
    .custom((value, { req }) => {
      const hasMessage = typeof req.body.message === 'string' && req.body.message.trim().length > 0;
      const hasContentText = req.body.content && typeof req.body.content.text === 'string' && req.body.content.text.trim().length > 0;
      
      if (!hasMessage && !hasContentText) {
        throw new Error('Message is required (either as "message" or "content.text")');
      }
      
      const messageText = (hasMessage ? req.body.message : req.body.content.text).trim();
      if (messageText.length < 1 || messageText.length > 2000) {
        throw new Error('Message must be between 1 and 2000 characters');
      }
      
      return true;
    }),

  body('replyTo')
    .optional({ nullable: true })
    .isMongoId()
    .withMessage('Invalid replyTo message ID'),
  
  body('content.type')
    .optional()
    .isIn(['text', 'image', 'file'])
    .withMessage('Invalid message type')
];

// Legacy validation for endpoints that specifically need content.text
const validateMessageContent = [
  body('content.text')
    .isLength({ min: 1, max: 2000 })
    .withMessage('Message must be between 1 and 2000 characters')
    .trim(),
  
  body('content.type')
    .optional()
    .isIn(['text', 'image', 'file'])
    .withMessage('Invalid message type')
];

// Crisis alert validation
const validateCrisisAlert = [
  body('type')
    .optional()
    .isIn(['keyword-detection', 'user-report', 'counselor-escalation', 'ai-detection'])
    .withMessage('Invalid crisis alert type'),
  
  body('severity')
    .isIn(['low', 'medium', 'high', 'critical'])
    .withMessage('Invalid severity level'),
  
  body('triggerContent.text')
    .optional()
    .isString()
    .isLength({ max: 2000 })
    .withMessage('Trigger content must be less than 2000 characters'),

  body('description')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 1, max: 2000 })
    .withMessage('Description must be between 1 and 2000 characters'),

  body('userId')
    .optional()
    .isMongoId()
    .withMessage('Invalid user ID'),

  body('sessionId')
    .optional({ nullable: true })
    .isMongoId()
    .withMessage('Invalid session ID')
];

// Questionnaire validation
const questionnaireValidation = {
  create: [
    body('name')
      .isLength({ min: 3, max: 100 })
      .withMessage('Questionnaire name must be between 3 and 100 characters'),
    
    body('type')
      .isIn(['PHQ-9', 'GAD-7', 'GHQ-12', 'GHQ-28'])
      .withMessage('Invalid questionnaire type'),
    
    body('description')
      .isLength({ min: 10, max: 500 })
      .withMessage('Description must be between 10 and 500 characters'),
    
    body('instructions')
      .isLength({ min: 10, max: 1000 })
      .withMessage('Instructions must be between 10 and 1000 characters'),
    
    body('questions')
      .isArray({ min: 1 })
      .withMessage('At least one question is required'),
    
    body('questions.*.questionText')
      .isLength({ min: 5, max: 500 })
      .withMessage('Question text must be between 5 and 500 characters'),
    
    body('questions.*.questionNumber')
      .isInt({ min: 1 })
      .withMessage('Question number must be a positive integer'),
    
    body('questions.*.options')
      .isArray({ min: 2 })
      .withMessage('Each question must have at least 2 options'),
    
    body('scoringRules')
      .isArray({ min: 1 })
      .withMessage('At least one scoring rule is required'),
    
    body('maxScore')
      .isInt({ min: 1 })
      .withMessage('Max score must be a positive integer')
  ],
  
  update: [
    body('name')
      .optional()
      .isString()
      .isLength({ min: 3, max: 100 })
      .withMessage('Questionnaire name must be between 3 and 100 characters'),
    
    body('description')
      .optional()
      .isString()
      .isLength({ min: 10, max: 500 })
      .withMessage('Description must be between 10 and 500 characters'),

    body('instructions')
      .optional()
      .isString()
      .isLength({ min: 10, max: 1000 })
      .withMessage('Instructions must be between 10 and 1000 characters'),

    body('questions')
      .optional()
      .isArray({ min: 1 })
      .withMessage('At least one question is required'),

    body('questions.*.questionText')
      .optional()
      .isString()
      .isLength({ min: 5, max: 500 })
      .withMessage('Question text must be between 5 and 500 characters'),

    body('questions.*.questionNumber')
      .optional()
      .isInt({ min: 1 })
      .withMessage('Question number must be a positive integer'),

    body('questions.*.options')
      .optional()
      .isArray({ min: 2 })
      .withMessage('Each question must have at least 2 options'),

    body('questions.*.options.*.value')
      .optional()
      .isInt({ min: 0 })
      .withMessage('Option value must be a non-negative integer'),

    body('scoringRules')
      .optional()
      .isArray({ min: 1 })
      .withMessage('At least one scoring rule is required'),

    body('maxScore')
      .optional()
      .isInt({ min: 1 })
      .withMessage('Max score must be a positive integer'),
    
    body('isActive')
      .optional()
      .isBoolean()
      .withMessage('isActive must be a boolean')
  ]
};

// Response validation
const responseValidation = {
  start: [
    body('questionnaireId')
      .isMongoId()
      .withMessage('Invalid questionnaire ID'),
    
    body('questionnaireType')
      .isIn(['PHQ-9', 'GAD-7', 'GHQ-12', 'GHQ-28'])
      .withMessage('Invalid questionnaire type'),
    
    body('deviceType')
      .optional()
      .isIn(['mobile', 'tablet', 'desktop', 'unknown'])
      .withMessage('Invalid device type')
  ],
  
  submitAnswer: [
    body('sessionId')
      .isUUID(4)
      .withMessage('Invalid session ID'),
    
    body('questionNumber')
      .isInt({ min: 1 })
      .withMessage('Question number must be a positive integer'),
    
    body('questionId')
      .isMongoId()
      .withMessage('Invalid question ID'),
    
    body('selectedValue')
      .isInt({ min: 0 })
      .withMessage('Selected value must be a non-negative integer'),
    
    body('selectedText')
      .isLength({ min: 1, max: 200 })
      .withMessage('Selected text must be between 1 and 200 characters'),
    
    body('responseTime')
      .optional()
      .isInt({ min: 0 })
      .withMessage('Response time must be a non-negative integer')
  ],
  
  complete: [
    body('sessionId')
      .isUUID(4)
      .withMessage('Invalid session ID')
  ],
  
  abandon: [
    body('sessionId')
      .isUUID(4)
      .withMessage('Invalid session ID'),
    
    body('reason')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Reason must be less than 500 characters')
  ]
};

// Results validation
const resultsValidation = {
  adminAggregate: [
    query('questionnaireType')
      .optional()
      .isIn(['PHQ-9', 'GAD-7', 'GHQ-12', 'GHQ-28'])
      .withMessage('Invalid questionnaire type'),
    
    query('groupBy')
      .optional()
      .isIn(['day', 'week', 'month'])
      .withMessage('Invalid groupBy parameter'),

    query('startDate')
      .optional()
      .isISO8601()
      .withMessage('Invalid startDate'),

    query('endDate')
      .optional()
      .isISO8601()
      .withMessage('Invalid endDate')
  ],
  
  adminReview: [
    body('reviewNotes')
      .isLength({ min: 5, max: 1000 })
      .withMessage('Review notes must be between 5 and 1000 characters'),
    
    body('actionTaken')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Action taken must be less than 500 characters')
  ]
};

// Generic validation request handler
const validateRequest = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: errors.array()
    });
  }
  next();
};

module.exports = {
  validate,
  validateObjectIdParam,
  validateRegistration,
  validateAdminRegistration,
  validateLogin,
  validateProfileUpdate,
  validateSessionCreation,
  validateMessage,
  validateMessageContent,
  validateCrisisAlert,
  questionnaireValidation,
  responseValidation,
  resultsValidation,
  validateRequest
};
