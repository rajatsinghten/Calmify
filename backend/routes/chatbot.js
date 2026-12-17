const express = require('express');
const mongoose = require('mongoose');
const { Message, Session, User } = require('../models');
const { auth } = require('../utils');
const aiChatbot = require('../utils/aiChatbot');
const crisisDetection = require('../utils/crisisDetection');

const router = express.Router();

const ALLOWED_ASSESSMENT_TYPES = ['PHQ-9', 'GAD-7'];
const ALLOWED_ESCALATION_HELPER_TYPES = ['peer', 'counselor'];

// Process patient message and return bot response
router.post('/message',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { sessionId, message } = req.body;

      if (!sessionId || typeof sessionId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionId)) {
        return res.status(400).json({
          error: 'Valid sessionId is required'
        });
      }

      if (typeof message !== 'string') {
        return res.status(400).json({
          error: 'Message must be a string'
        });
      }

      const trimmedMessage = message.trim();
      if (trimmedMessage.length < 1 || trimmedMessage.length > 2000) {
        return res.status(400).json({
          error: 'Message must be between 1 and 2000 characters'
        });
      }

      // Get session and verify it's an open chatbot session
      const session = await Session.findById(sessionId);
      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      if (session.helperType !== 'chatbot') {
        return res.status(400).json({
          error: 'This endpoint is only for chatbot sessions'
        });
      }

      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Cannot send messages to a closed session'
        });
      }

      // Verify user is the patient in this session
      if (session.patientId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          error: 'Not authorized to send messages in this session'
        });
      }

      // Create patient message
      const patientMessage = new Message({
        sessionId,
        senderId: req.user._id,
        message: trimmedMessage,
        senderRole: 'patient',
        messageType: 'text'
      });

      await patientMessage.save();

      // Process message for crisis detection
      let crisisAlert = null;
      try {
        const crisisResult = await crisisDetection.processMessageForCrisis(patientMessage);
        if (crisisResult.alert) {
          crisisAlert = crisisResult.alert;

          await patientMessage.flagForCrisis(
            crisisResult.analysis.severity,
            crisisResult.analysis.keywords.map(k => k.keyword),
            crisisResult.analysis.confidence
          );
        }
      } catch (crisisError) {
        console.error('Crisis detection error:', crisisError);
      }

      // Generate AI response
      const aiResponseData = await aiChatbot.generateAIResponse(
        patientMessage,
        session,
        req.user
      );

      const botMessage = new Message({
        sessionId,
        senderId: req.user._id, // In production, this would be a bot user ID
        message: aiResponseData.content.text,
        senderRole: 'chatbot',
        messageType: 'text',
        metadata: aiResponseData.metadata
      });

      await botMessage.save();

      // If crisis detected, potentially escalate session
      if (crisisAlert && crisisAlert.severity === 'critical') {
        await session.escalateSession('critical', 'Crisis detected by AI chatbot');
      }

      res.json({
        message: 'Message processed successfully',
        patientMessage: {
          _id: patientMessage._id,
          message: patientMessage.message,
          createdAt: patientMessage.createdAt,
          crisisDetected: !!crisisAlert
        },
        botResponse: {
          _id: botMessage._id,
          message: botMessage.message,
          createdAt: botMessage.createdAt,
          intent: aiResponseData.metadata?.intent
        },
        crisisAlert: crisisAlert ? {
          _id: crisisAlert._id,
          severity: crisisAlert.severity,
          escalated: crisisAlert.severity === 'critical'
        } : null
      });
    } catch (error) {
      console.error('Chatbot message error:', error);
      res.status(500).json({
        error: 'Failed to process message',
        ...(process.env.NODE_ENV === 'development' ? { details: error.message } : {})
      });
    }
  }
);

// Run mental health screening (PHQ-9, GAD-7)
router.post('/assess',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { assessmentType, responses } = req.body;

      if (typeof assessmentType !== 'string' || !ALLOWED_ASSESSMENT_TYPES.includes(assessmentType)) {
        return res.status(400).json({
          error: 'Invalid assessment type. Supported: PHQ-9, GAD-7'
        });
      }

      const expectedLength = assessmentType === 'PHQ-9' ? 9 : 7;
      if (!Array.isArray(responses) || responses.length !== expectedLength) {
        return res.status(400).json({
          error: `${assessmentType} requires exactly ${expectedLength} responses`
        });
      }

      const validResponses = responses.every(
        (value) => Number.isInteger(value) && value >= 0 && value <= 3
      );
      if (!validResponses) {
        return res.status(400).json({
          error: 'All responses must be integers between 0 and 3'
        });
      }

      const score = responses.reduce((sum, response) => sum + response, 0);
      let severity = 'minimal';
      let recommendations = [];
      let suicidalIdeationDetected = false;
      let crisisAlert = null;

      if (assessmentType === 'PHQ-9') {
        if (score >= 20) {
          severity = 'severe';
          recommendations = [
            'Your responses suggest severe depression symptoms',
            'Please consider speaking with a mental health professional immediately',
            'Contact the crisis hotline if you have thoughts of self-harm: 988'
          ];
        } else if (score >= 15) {
          severity = 'moderate-severe';
          recommendations = [
            'Your responses suggest moderately severe depression symptoms',
            'We recommend speaking with a counselor or therapist',
            'Consider reaching out to your healthcare provider'
          ];
        } else if (score >= 10) {
          severity = 'moderate';
          recommendations = [
            'Your responses suggest moderate depression symptoms',
            'Consider speaking with a mental health professional',
            'Self-care activities and support groups may be helpful'
          ];
        } else if (score >= 5) {
          severity = 'mild';
          recommendations = [
            'Your responses suggest mild depression symptoms',
            'Monitor your mood and consider self-care activities',
            'Reach out for support if symptoms worsen'
          ];
        } else {
          severity = 'minimal';
          recommendations = [
            'Your responses suggest minimal depression symptoms',
            'Continue with healthy lifestyle practices',
            'Stay connected with supportive people'
          ];
        }

        // Check PHQ-9 Item 9 (thoughts of self-harm / suicide) regardless of total score
        const item9Score = responses[8];
        if (item9Score > 0) {
          suicidalIdeationDetected = true;
          const crisisSeverity = item9Score >= 2 ? 'critical' : 'high';
          recommendations = [
            'You indicated thoughts of self-harm or being better off dead. Please reach out for immediate support: call or text 988 (Suicide & Crisis Lifeline), text HOME to 741741, or call 911 in an emergency.',
            ...recommendations
          ];

          try {
            crisisAlert = await crisisDetection.createCrisisAlert(
              null,
              req.user._id,
              null,
              {
                severity: crisisSeverity,
                keywords: [{ keyword: 'PHQ-9 Item 9 suicidal ideation' }],
                confidence: item9Score >= 2 ? 0.95 : 0.8
              }
            );

            if (typeof crisisDetection.sendEmergencyNotifications === 'function') {
              await crisisDetection.sendEmergencyNotifications(crisisAlert);
            }
            if (crisisSeverity === 'critical' && typeof crisisDetection.createCriticalCounselorRequest === 'function') {
              await crisisDetection.createCriticalCounselorRequest(crisisAlert);
            }

            const io = req.app?.get?.('io');
            if (io) {
              io.to('crisis_responders').emit('crisis-alert', {
                alert: {
                  _id: crisisAlert._id,
                  severity: crisisAlert.severity,
                  user: req.user._id,
                  source: 'chatbot_phq9_item9',
                  confidence: crisisAlert.triggerContent?.confidence
                },
                timestamp: new Date()
              });
            }
          } catch (crisisError) {
            console.error('Error creating crisis alert for PHQ-9 Item 9:', crisisError);
          }
        }
      } else {
        // GAD-7 Anxiety screening
        if (score >= 15) {
          severity = 'severe';
          recommendations = [
            'Your responses suggest severe anxiety symptoms',
            'Please consider speaking with a mental health professional',
            'Anxiety management techniques may provide immediate relief'
          ];
        } else if (score >= 10) {
          severity = 'moderate';
          recommendations = [
            'Your responses suggest moderate anxiety symptoms',
            'Consider speaking with a counselor or therapist',
            'Practice relaxation techniques and mindfulness'
          ];
        } else if (score >= 5) {
          severity = 'mild';
          recommendations = [
            'Your responses suggest mild anxiety symptoms',
            'Try stress reduction techniques',
            'Regular exercise and good sleep habits can help'
          ];
        } else {
          severity = 'minimal';
          recommendations = [
            'Your responses suggest minimal anxiety symptoms',
            'Continue with healthy coping strategies',
            'Stay aware of your stress levels'
          ];
        }
      }

      const completedAt = new Date();
      let nextSteps = 'Continue monitoring your mental health';
      if (suicidalIdeationDetected) {
        nextSteps = 'Please reach out immediately: call or text 988 (Suicide & Crisis Lifeline), text HOME to 741741, or call 911 if you are in immediate danger.';
      } else if (severity === 'severe' || severity === 'moderate-severe') {
        nextSteps = 'We recommend immediate professional support';
      }

      res.json({
        assessment: {
          type: assessmentType,
          score,
          severity,
          recommendations,
          suicidalIdeationDetected,
          completedAt
        },
        crisisAlert: crisisAlert ? {
          _id: crisisAlert._id,
          severity: crisisAlert.severity,
          hotline: '988'
        } : (suicidalIdeationDetected ? { severity: 'high', hotline: '988' } : null),
        nextSteps
      });
    } catch (error) {
      console.error('Assessment error:', error);
      res.status(500).json({
        error: 'Failed to process assessment',
        ...(process.env.NODE_ENV === 'development' ? { details: error.message } : {})
      });
    }
  }
);

// Get meditation and self-help content
router.get('/resources',
  auth.optionalAuth,
  async (req, res) => {
    try {
      const { category, mood } = req.query;

      const resources = {
        meditation: [
          {
            title: '5-Minute Breathing Exercise',
            description: 'Simple breathing technique to reduce stress and anxiety',
            duration: '5 minutes',
            type: 'audio',
            content: 'Focus on your breath. Inhale for 4 counts, hold for 4, exhale for 6. Repeat 10 times.',
            tags: ['anxiety', 'stress', 'breathing']
          },
          {
            title: 'Body Scan Relaxation',
            description: 'Progressive muscle relaxation to release tension',
            duration: '10 minutes',
            type: 'guided',
            content: 'Start at your toes and slowly work up your body, tensing and releasing each muscle group.',
            tags: ['relaxation', 'sleep', 'tension']
          },
          {
            title: 'Mindful Walking',
            description: 'Combine movement with mindfulness',
            duration: '15 minutes',
            type: 'activity',
            content: 'Walk slowly and focus on each step, your breathing, and your surroundings.',
            tags: ['mindfulness', 'exercise', 'grounding']
          }
        ],
        selfHelp: [
          {
            title: 'Cognitive Behavioral Techniques',
            description: 'Strategies to challenge negative thinking patterns',
            type: 'worksheet',
            content: 'Identify the thought → Examine the evidence → Consider alternatives → Balanced thinking',
            tags: ['CBT', 'thinking', 'depression']
          },
          {
            title: 'Gratitude Practice',
            description: 'Daily gratitude exercises to improve mood',
            type: 'journal',
            content: "Write down 3 things you're grateful for each day. Include why you're grateful for each.",
            tags: ['gratitude', 'mood', 'positivity']
          },
          {
            title: 'Crisis Safety Plan',
            description: 'Step-by-step plan for managing crisis situations',
            type: 'safety',
            content: '1. Warning signs 2. Coping strategies 3. Support contacts 4. Professional contacts 5. Safe environment',
            tags: ['crisis', 'safety', 'emergency']
          }
        ],
        emergency: [
          {
            title: 'Crisis Hotlines',
            description: '24/7 support for mental health emergencies',
            contacts: [
              { name: 'Suicide & Crisis Lifeline', number: '988' },
              { name: 'Crisis Text Line', number: 'Text HOME to 741741' },
              { name: 'Emergency Services', number: '911' }
            ]
          }
        ]
      };

      // Filter by category if specified
      let filteredResources = resources;
      if (typeof category === 'string' && Object.prototype.hasOwnProperty.call(resources, category)) {
        filteredResources = { [category]: resources[category] };
      }

      // Filter by mood/tags if specified
      if (typeof mood === 'string' && mood.trim()) {
        const normalizedMood = mood.trim().toLowerCase();
        Object.keys(filteredResources).forEach(key => {
          if (key !== 'emergency') {
            filteredResources[key] = filteredResources[key].filter(resource =>
              resource.tags && resource.tags.some(t => t.toLowerCase() === normalizedMood)
            );
          }
        });
      }

      res.json({
        resources: filteredResources,
        categories: Object.keys(resources),
        availableMoods: ['anxiety', 'stress', 'depression', 'sleep', 'crisis']
      });
    } catch (error) {
      console.error('Get resources error:', error);
      res.status(500).json({
        error: 'Failed to get resources',
        ...(process.env.NODE_ENV === 'development' ? { details: error.message } : {})
      });
    }
  }
);

// Trigger escalation to human support
router.post('/escalate',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { sessionId, reason, preferredHelperType = 'counselor' } = req.body;

      if (!sessionId || typeof sessionId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionId)) {
        return res.status(400).json({
          error: 'Valid sessionId is required'
        });
      }

      if (
        typeof preferredHelperType !== 'string' ||
        !ALLOWED_ESCALATION_HELPER_TYPES.includes(preferredHelperType)
      ) {
        return res.status(400).json({
          error: 'Invalid preferredHelperType. Supported: peer, counselor'
        });
      }

      if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) {
        return res.status(400).json({
          error: 'Reason must be a string up to 500 characters'
        });
      }

      const session = await Session.findById(sessionId);
      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      // Verify user is the patient in this session
      if (session.patientId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          error: 'Not authorized to escalate this session'
        });
      }

      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Cannot escalate a closed session'
        });
      }

      const sanitizedReason = typeof reason === 'string' && reason.trim()
        ? reason.trim()
        : 'User requested human support';

      // Find available human helper
      const availableHelper = await User.findOne({
        role: preferredHelperType,
        isActive: true,
        isOnline: true
      });

      if (availableHelper) {
        session.helperId = availableHelper._id;
        session.helperType = preferredHelperType;
        session.status = 'active';
        session.metadata = session.metadata || {};
        session.metadata.escalationReason = sanitizedReason;
        await session.save();

        const systemMessage = new Message({
          sessionId,
          senderId: req.user._id,
          message: `Session escalated to ${preferredHelperType}. ${availableHelper.username} will assist you shortly.`,
          senderRole: 'system',
          messageType: 'escalation'
        });

        await systemMessage.save();

        res.json({
          message: 'Session escalated successfully',
          helper: {
            _id: availableHelper._id,
            username: availableHelper.username,
            role: availableHelper.role
          },
          estimatedWaitTime: '1-2 minutes'
        });
      } else {
        session.helperType = preferredHelperType;
        session.status = 'waiting';
        session.metadata = session.metadata || {};
        session.metadata.escalationReason = sanitizedReason;
        await session.save();

        res.json({
          message: 'Added to support queue',
          queuePosition: await Session.countDocuments({
            helperType: preferredHelperType,
            status: 'waiting',
            createdAt: { $lt: session.createdAt }
          }) + 1,
          estimatedWaitTime: '5-15 minutes'
        });
      }
    } catch (error) {
      console.error('Escalation error:', error);
      res.status(500).json({
        error: 'Failed to escalate session',
        ...(process.env.NODE_ENV === 'development' ? { details: error.message } : {})
      });
    }
  }
);

module.exports = router;
