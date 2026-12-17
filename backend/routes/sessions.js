const express = require('express');
const { Session, Message } = require('../models');
const { auth, validation } = require('../utils');

const router = express.Router();

const VALID_HELPER_TYPES = ['chatbot', 'peer', 'counselor'];
const VALID_SEVERITIES = ['mild', 'moderate', 'severe', 'critical'];
const VALID_STATUSES = ['waiting', 'active', 'escalated', 'closed'];
const SEVERITY_RANK = {
  mild: 1,
  moderate: 2,
  severe: 3,
  critical: 4
};
const MAX_WAITING_SESSIONS_PER_PATIENT = 5;

function sendError(res, status, message, error = null) {
  const payload = { error: message };
  if (process.env.NODE_ENV === 'development' && error) {
    payload.details = error.message;
  }
  return res.status(status).json(payload);
}

function parsePagination(query, defaultLimit = 10, maxLimit = 100) {
  const parsedPage = parseInt(query.page, 10);
  const parsedLimit = parseInt(query.limit, 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1
    ? Math.min(parsedLimit, maxLimit)
    : defaultLimit;
  return {
    page,
    limit,
    skip: (page - 1) * limit
  };
}

function getSessionAccess(session, user) {
  const userId = user._id.toString();
  const patientId = session.patientId && (session.patientId._id ? session.patientId._id.toString() : session.patientId.toString());
  const helperId = session.helperId && (session.helperId._id ? session.helperId._id.toString() : session.helperId.toString());

  const isPatient = Boolean(patientId && patientId === userId);
  const isHelper = Boolean(helperId && helperId === userId);
  const isAdmin = user.role === 'admin';

  return {
    isPatient,
    isHelper,
    isAdmin,
    allowed: isPatient || isHelper || isAdmin
  };
}

// Helper function to calculate urgency score
function calculateUrgencyScore(severity, waitingMinutes) {
  const severityScores = {
    'critical': 100,
    'severe': 75,
    'moderate': 50,
    'mild': 25
  };

  const baseScore = severityScores[severity] || 25;
  const waitingBonus = Math.min(waitingMinutes * 0.5, 50); // Max 50 bonus points for waiting

  return baseScore + waitingBonus;
}

// Create new chat session
router.post('/create',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const {
        helperType,
        severity = 'mild',
        title,
        description,
        isPrivate = true,
        maxParticipants = 2
      } = req.body;

      // Validate helper type
      if (typeof helperType !== 'string' || !VALID_HELPER_TYPES.includes(helperType)) {
        return res.status(400).json({
          error: 'Invalid helper type. Must be chatbot, peer, or counselor'
        });
      }

      if (typeof severity !== 'string' || !VALID_SEVERITIES.includes(severity)) {
        return res.status(400).json({
          error: 'Invalid severity. Must be mild, moderate, severe, or critical'
        });
      }

      if (title !== undefined && (typeof title !== 'string' || title.trim().length > 100)) {
        return res.status(400).json({
          error: 'Title must be a string up to 100 characters'
        });
      }

      if (description !== undefined && (typeof description !== 'string' || description.trim().length > 500)) {
        return res.status(400).json({
          error: 'Description must be a string up to 500 characters'
        });
      }

      if (typeof isPrivate !== 'boolean') {
        return res.status(400).json({
          error: 'isPrivate must be a boolean'
        });
      }

      const parsedMaxParticipants = Number(maxParticipants);
      if (!Number.isInteger(parsedMaxParticipants) || parsedMaxParticipants < 2 || parsedMaxParticipants > 10) {
        return res.status(400).json({
          error: 'maxParticipants must be an integer between 2 and 10'
        });
      }

      // Only patients can create sessions
      if (req.user.role !== 'patient') {
        return res.status(403).json({
          error: 'Only patients can create new sessions'
        });
      }

      // Limit concurrent waiting sessions per patient to prevent queue flooding
      if (helperType !== 'chatbot') {
        const waitingCount = await Session.countDocuments({
          patientId: req.user._id,
          status: 'waiting'
        });

        if (waitingCount >= MAX_WAITING_SESSIONS_PER_PATIENT) {
          return res.status(429).json({
            error: `Maximum concurrent waiting sessions (${MAX_WAITING_SESSIONS_PER_PATIENT}) reached`
          });
        }
      }

      let status = 'waiting';
      const helperId = null;
      let startedAt = null;

      // For chatbot sessions, start immediately with no specific helper
      if (helperType === 'chatbot') {
        status = 'active';
        startedAt = new Date();
      }

      const session = new Session({
        patientId: req.user._id,
        helperId,
        helperType,
        severity,
        status,
        title: title && title.trim() ? title.trim() : `${helperType} session`,
        description: description ? description.trim() : undefined,
        isPrivate,
        maxParticipants: parsedMaxParticipants,
        startedAt
      });

      await session.save();
      await session.populate('patientId', 'username profile anonymousId role preferences');

      const sanitizedSession = Session.sanitizeSessionForViewer(session, req.user);

      // Provide different responses based on session type
      let responseMessage = '';
      let instructions = {};

      if (helperType === 'chatbot') {
        responseMessage = 'Chatbot session created and started successfully';
        instructions = {
          nextSteps: [
            'You can start chatting immediately',
            'Use /api/ai/chat to send messages and get AI responses'
          ],
          endpoints: {
            sendMessage: 'POST /api/messages',
            aiChat: 'POST /api/ai/chat'
          }
        };
      } else {
        responseMessage = 'Session created successfully and added to helper queue';
        instructions = {
          nextSteps: [
            'Your session is now waiting for an available helper',
            'You will be notified when a helper accepts your session',
            'You can check session status using the session ID'
          ],
          endpoints: {
            checkStatus: `GET /api/sessions/${session._id}`,
            startChatbot: `POST /api/sessions/${session._id}/start-chatbot`
          },
          estimatedWaitTime: 'Varies based on helper availability'
        };
      }

      res.status(201).json({
        message: responseMessage,
        session: {
          _id: sanitizedSession._id,
          patientId: sanitizedSession.patientId,
          helperId: sanitizedSession.helperId,
          helperType: sanitizedSession.helperType,
          severity: sanitizedSession.severity,
          status: sanitizedSession.status,
          title: sanitizedSession.title,
          description: sanitizedSession.description,
          isPrivate: sanitizedSession.isPrivate,
          maxParticipants: sanitizedSession.maxParticipants,
          createdAt: sanitizedSession.createdAt,
          startedAt: sanitizedSession.startedAt
        },
        instructions
      });
    } catch (error) {
      console.error('Session creation error:', error);
      return sendError(res, 500, 'Session creation failed', error);
    }
  }
);

// Get available sessions for helpers to join
router.get('/available',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { helperType, severity } = req.query;
      const { limit } = parsePagination(req.query, 10, 100);

      // Only helpers can view available sessions
      if (!['peer', 'counselor', 'admin'].includes(req.user.role)) {
        return res.status(403).json({
          error: 'Only helpers can view available sessions'
        });
      }

      if (helperType !== undefined) {
        if (typeof helperType !== 'string' || !VALID_HELPER_TYPES.includes(helperType)) {
          return res.status(400).json({
            error: 'Invalid helperType filter'
          });
        }
      }

      if (severity !== undefined) {
        if (typeof severity !== 'string' || !VALID_SEVERITIES.includes(severity)) {
          return res.status(400).json({
            error: 'Invalid severity filter'
          });
        }
      }

      // Enforce role-based queue filtering
      let effectiveHelperType;
      if (req.user.role === 'peer') {
        if (helperType && helperType !== 'peer') {
          return res.status(403).json({
            error: 'Peers can only view peer sessions'
          });
        }
        effectiveHelperType = 'peer';
      } else if (req.user.role === 'counselor') {
        if (helperType && !['peer', 'counselor'].includes(helperType)) {
          return res.status(403).json({
            error: 'Counselors can only view peer or counselor sessions'
          });
        }
        effectiveHelperType = helperType || 'counselor';
      } else {
        // admin
        effectiveHelperType = helperType || ['peer', 'counselor'];
      }

      const sessions = await Session.findPendingSessions(
        effectiveHelperType,
        severity || null,
        limit
      );

      // Add waiting time to each session
      const sessionsWithWaitTime = sessions.map(session => {
        const waitingMinutes = Math.round((new Date() - session.createdAt) / (1000 * 60));
        return {
          ...session,
          waitingMinutes,
          urgencyScore: calculateUrgencyScore(session.severity, waitingMinutes)
        };
      });

      // Sort by urgency score (combines severity and waiting time)
      sessionsWithWaitTime.sort((a, b) => b.urgencyScore - a.urgencyScore);

      res.json({
        sessions: sessionsWithWaitTime,
        totalWaiting: sessions.length,
        filters: {
          helperType: effectiveHelperType,
          severity: severity || 'all'
        },
        instructions: {
          acceptEndpoint: 'POST /api/sessions/{sessionId}/accept',
          declineEndpoint: 'POST /api/sessions/{sessionId}/decline',
          note: 'Use the accept endpoint to accept a session and start helping'
        }
      });
    } catch (error) {
      console.error('Get available sessions error:', error);
      return sendError(res, 500, 'Failed to get available sessions', error);
    }
  }
);

// Get user's sessions (placed before /:id to avoid routing conflicts)
router.get('/my-sessions',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { status = 'all', role } = req.query;
      const { page, limit, skip } = parsePagination(req.query, 10, 100);

      if (typeof status !== 'string' || (status !== 'all' && !VALID_STATUSES.includes(status))) {
        return res.status(400).json({
          error: 'Invalid status filter'
        });
      }

      if (role !== undefined && (typeof role !== 'string' || !['all', 'patient', 'helper'].includes(role))) {
        return res.status(400).json({
          error: 'Invalid role filter'
        });
      }

      let query = {};

      if (req.user.role === 'patient') {
        query = { patientId: req.user._id };
      } else if (['peer', 'counselor'].includes(req.user.role)) {
        query = { helperId: req.user._id };
      } else if (req.user.role === 'admin') {
        if (role === 'patient') {
          query = { patientId: req.user._id };
        } else if (role === 'helper') {
          query = { helperId: req.user._id };
        } else {
          query = {
            $or: [
              { patientId: req.user._id },
              { helperId: req.user._id }
            ]
          };
        }
      }

      if (status !== 'all') {
        query.status = status;
      }

      const [sessions, total] = await Promise.all([
        Session.find(query)
          .populate('patientId', 'username profile anonymousId role preferences')
          .populate('helperId', 'username profile anonymousId role preferences')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),
        Session.countDocuments(query)
      ]);

      // Add calculated fields and sanitize PII / clinical notes
      const sessionsWithMetadata = sessions.map(session => {
        const sessionObj = Session.sanitizeSessionForViewer(session, req.user);

        if (sessionObj.endedAt && sessionObj.startedAt) {
          sessionObj.durationMinutes = Math.round((new Date(sessionObj.endedAt) - new Date(sessionObj.startedAt)) / (1000 * 60));
        }

        if (sessionObj.status === 'waiting') {
          sessionObj.waitingMinutes = Math.round((new Date() - new Date(sessionObj.createdAt)) / (1000 * 60));
        }

        if (sessionObj.status === 'active' && sessionObj.startedAt) {
          sessionObj.activeDurationMinutes = Math.round((new Date() - new Date(sessionObj.startedAt)) / (1000 * 60));
        }

        if (session.patientId && session.patientId._id && session.patientId._id.toString() === req.user._id.toString()) {
          sessionObj.userRole = 'patient';
        } else if (session.helperId && session.helperId._id && session.helperId._id.toString() === req.user._id.toString()) {
          sessionObj.userRole = 'helper';
        }

        return sessionObj;
      });

      const summary = {
        total,
        waiting: sessions.filter(s => s.status === 'waiting').length,
        active: sessions.filter(s => s.status === 'active').length,
        closed: sessions.filter(s => s.status === 'closed').length,
        escalated: sessions.filter(s => s.status === 'escalated').length
      };

      res.json({
        sessions: sessionsWithMetadata,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit)
        },
        filters: {
          status,
          role: role || 'all'
        },
        summary,
        userRole: req.user.role
      });
    } catch (error) {
      console.error('Get sessions error:', error);
      return sendError(res, 500, 'Failed to get sessions', error);
    }
  }
);

// Get pending sessions for peer/counselor queue
router.get('/queue/:role',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { role } = req.params;
      const { severity } = req.query;
      const { limit } = parsePagination(req.query, 20, 100);

      // Validate role and user permissions
      const validRoles = ['peer', 'counselor'];
      if (!validRoles.includes(role)) {
        return res.status(400).json({
          error: 'Invalid role. Must be peer or counselor'
        });
      }

      if (severity !== undefined && (typeof severity !== 'string' || !VALID_SEVERITIES.includes(severity))) {
        return res.status(400).json({
          error: 'Invalid severity filter'
        });
      }

      // Check if user has permission to view this queue
      if (req.user.role !== role && !['counselor', 'admin'].includes(req.user.role)) {
        return res.status(403).json({
          error: 'Not authorized to view this queue'
        });
      }

      const pendingSessions = await Session.findPendingSessions(
        role,
        severity || null,
        limit
      );

      // Add waiting time and urgency scoring to each plain aggregation object
      const sessionsWithMetadata = pendingSessions.map(session => {
        const waitingMinutes = Math.round((new Date() - session.createdAt) / (1000 * 60));
        const urgencyScore = calculateUrgencyScore(session.severity, waitingMinutes);

        return {
          ...session,
          waitingMinutes,
          urgencyScore,
          waitingHours: Math.round((waitingMinutes / 60) * 10) / 10
        };
      });

      sessionsWithMetadata.sort((a, b) => b.urgencyScore - a.urgencyScore);

      res.json({
        queue: sessionsWithMetadata,
        totalPending: pendingSessions.length,
        role,
        queueStats: {
          critical: pendingSessions.filter(s => s.severity === 'critical').length,
          severe: pendingSessions.filter(s => s.severity === 'severe').length,
          moderate: pendingSessions.filter(s => s.severity === 'moderate').length,
          mild: pendingSessions.filter(s => s.severity === 'mild').length,
          averageWaitTime: sessionsWithMetadata.length > 0
            ? Math.round(sessionsWithMetadata.reduce((sum, s) => sum + s.waitingMinutes, 0) / sessionsWithMetadata.length)
            : 0
        },
        instructions: {
          acceptSession: 'POST /api/sessions/{sessionId}/accept',
          declineSession: 'POST /api/sessions/{sessionId}/decline'
        }
      });
    } catch (error) {
      console.error('Get queue error:', error);
      return sendError(res, 500, 'Failed to get session queue', error);
    }
  }
);

// Admin-only debug endpoint (unconditionally requires admin)
router.get('/debug/all',
  auth.authenticateToken,
  auth.requireAdmin,
  async (req, res) => {
    try {
      const sessions = await Session.find({})
        .populate('patientId', 'username anonymousId preferences')
        .populate('helperId', 'username')
        .sort({ createdAt: -1 })
        .limit(50);

      const sessionSummary = sessions.map(s => ({
        id: s._id,
        title: s.title,
        helperType: s.helperType,
        severity: s.severity,
        status: s.status,
        patientUsername: s.patientId?.preferences?.anonymousMode
          ? (s.patientId?.anonymousId || 'Anonymous')
          : s.patientId?.username,
        helperUsername: s.helperId?.username || 'none',
        createdAt: s.createdAt,
        autoCreated: s.metadata?.autoCreated || false
      }));

      res.json({
        message: `Found ${sessions.length} sessions`,
        sessions: sessionSummary
      });
    } catch (error) {
      console.error('Debug sessions error:', error);
      return sendError(res, 500, 'Failed to get debug sessions', error);
    }
  }
);

// Get session details and message history
router.get('/:id',
  auth.authenticateToken,
  validation.validateObjectIdParam('id'),
  async (req, res) => {
    try {
      const sessionId = req.params.id;

      const session = await Session.findById(sessionId)
        .populate('patientId', 'username profile anonymousId role preferences')
        .populate('helperId', 'username profile anonymousId role preferences');

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Access denied to this session'
        });
      }

      // Get recent messages (last 50)
      const messages = await Message.find({
        sessionId: sessionId,
        'metadata.isDeleted': false
      })
        .populate('senderId', 'username profile anonymousId role preferences')
        .sort({ createdAt: -1 })
        .limit(50);

      // Mark messages as read by current user
      const unreadMessages = messages.filter(msg =>
        !msg.readBy.some(r => r && r.user && r.user.toString() === req.user._id.toString())
      );

      if (unreadMessages.length > 0) {
        await Promise.all(
          unreadMessages.map(msg => msg.markAsRead(req.user._id))
        );
      }

      const sanitizedMessages = messages.reverse().map(msg => {
        const msgObj = msg.toObject();
        if (msgObj.senderId) {
          msgObj.senderId = Session.sanitizeUserForViewer(msgObj.senderId, req.user);
        }
        return msgObj;
      });

      res.json({
        session: Session.sanitizeSessionForViewer(session, req.user),
        messages: sanitizedMessages,
        messageCount: sanitizedMessages.length
      });
    } catch (error) {
      console.error('Get session error:', error);
      return sendError(res, 500, 'Failed to get session', error);
    }
  }
);

// Escalate session to higher care level
router.put('/:id/escalate',
  auth.authenticateToken,
  validation.validateObjectIdParam('id'),
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { newSeverity, reason } = req.body;

      const session = await Session.findById(sessionId);

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Not authorized to escalate this session'
        });
      }

      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Cannot escalate a closed session'
        });
      }

      // Validate severity level
      if (typeof newSeverity !== 'string' || !VALID_SEVERITIES.includes(newSeverity)) {
        return res.status(400).json({
          error: 'Invalid severity level'
        });
      }

      if (reason !== undefined && (typeof reason !== 'string' || reason.trim().length > 500)) {
        return res.status(400).json({
          error: 'Reason must be a string up to 500 characters'
        });
      }

      // Enforce monotonic severity escalation for non-admins
      if (!access.isAdmin && SEVERITY_RANK[newSeverity] < SEVERITY_RANK[session.severity]) {
        return res.status(400).json({
          error: 'Cannot downgrade session severity'
        });
      }

      const sanitizedReason = typeof reason === 'string' ? reason.trim() : '';

      await session.escalateSession(newSeverity, sanitizedReason, {
        allowDowngrade: access.isAdmin
      });

      // For critical escalations, ensure helperType targets counselor care without blindly overwriting helperId
      if (newSeverity === 'critical' && session.helperType !== 'counselor') {
        session.helperType = 'counselor';
        await session.save();
      }

      await session.populate('patientId', 'username profile anonymousId role preferences');
      await session.populate('helperId', 'username profile anonymousId role preferences');

      res.json({
        message: 'Session escalated successfully',
        session: Session.sanitizeSessionForViewer(session, req.user)
      });
    } catch (error) {
      console.error('Escalate session error:', error);
      return sendError(res, 500, 'Failed to escalate session', error);
    }
  }
);

// Close session with rating and feedback
router.post('/:id/close',
  auth.authenticateToken,
  validation.validateObjectIdParam('id'),
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { rating, feedback, notes } = req.body;

      const session = await Session.findById(sessionId);

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Not authorized to close this session'
        });
      }

      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Session is already closed'
        });
      }

      // Only the patient may submit rating or feedback
      if (!access.isPatient && (rating !== undefined || feedback !== undefined)) {
        return res.status(403).json({
          error: 'Only the patient can submit a rating or feedback'
        });
      }

      // Only helpers or admins may submit clinical session notes
      if (!access.isHelper && !access.isAdmin && notes !== undefined) {
        return res.status(403).json({
          error: 'Patients cannot modify clinical session notes'
        });
      }

      let safeRating = null;
      if (rating !== undefined && rating !== null) {
        if (session.rating !== undefined && session.rating !== null) {
          return res.status(400).json({
            error: 'Session has already been rated'
          });
        }
        if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 1 || rating > 5) {
          return res.status(400).json({
            error: 'Rating must be between 1 and 5'
          });
        }
        safeRating = rating;
      }

      let safeFeedback = '';
      if (feedback !== undefined && feedback !== null) {
        if (typeof feedback !== 'string' || feedback.trim().length > 1000) {
          return res.status(400).json({
            error: 'Feedback must be a string up to 1000 characters'
          });
        }
        safeFeedback = feedback.trim();
      }

      let safeNotes = '';
      if (notes !== undefined && notes !== null) {
        if (typeof notes !== 'string' || notes.trim().length > 2000) {
          return res.status(400).json({
            error: 'Notes must be a string up to 2000 characters'
          });
        }
        safeNotes = notes.trim();
      }

      await session.endSession(safeNotes, safeRating, safeFeedback, {
        isPatient: access.isPatient && !access.isHelper && !access.isAdmin,
        actorId: req.user._id
      });

      res.json({
        message: 'Session closed successfully',
        session: {
          _id: session._id,
          status: session.status,
          rating: session.rating,
          feedback: session.feedback,
          endedAt: session.endedAt,
          durationMinutes: session.durationMinutes
        }
      });
    } catch (error) {
      console.error('Close session error:', error);
      return sendError(res, 500, 'Failed to close session', error);
    }
  }
);

// Start chatbot session or convert waiting session to chatbot
router.post('/:sessionId/start-chatbot',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const session = await Session.findById(req.params.sessionId);

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Not authorized to start chatbot for this session'
        });
      }

      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Cannot start chatbot for a closed session'
        });
      }

      // Only allow for waiting sessions or sessions already using chatbot
      if (session.status !== 'waiting' && session.helperType !== 'chatbot') {
        return res.status(400).json({
          error: 'Can only start chatbot for waiting sessions or chatbot sessions'
        });
      }

      // Convert to active chatbot session
      session.helperType = 'chatbot';
      session.status = 'active';
      session.startedAt = session.startedAt || new Date();
      session.helperId = null;

      await session.save();

      // Create welcome message from chatbot
      const welcomeMessage = new Message({
        sessionId: session._id,
        senderId: req.user._id,
        message: 'Hello! I\'m here to provide support and guidance. How are you feeling today, and what would you like to talk about?',
        senderRole: 'chatbot',
        messageType: 'text',
        metadata: {
          aiGenerated: true,
          intent: 'welcome'
        }
      });

      await welcomeMessage.save();

      res.json({
        message: 'Chatbot session started successfully',
        session: {
          _id: session._id,
          status: session.status,
          helperType: session.helperType,
          startedAt: session.startedAt
        },
        welcomeMessage: {
          _id: welcomeMessage._id,
          message: welcomeMessage.message,
          createdAt: welcomeMessage.createdAt
        },
        instructions: {
          chatEndpoint: '/api/ai/chat',
          messageEndpoint: '/api/messages',
          note: 'You can now send messages and get AI responses immediately'
        }
      });
    } catch (error) {
      console.error('Start chatbot session error:', error);
      return sendError(res, 500, 'Failed to start chatbot session', error);
    }
  }
);

// Accept a waiting session as a helper (counselor/peer/admin) atomically
router.post('/:sessionId/accept',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const { message: welcomeMessage } = req.body;

      // Verify user is qualified to be a helper
      if (!['peer', 'counselor', 'admin'].includes(req.user.role)) {
        return res.status(403).json({
          error: 'Only peers, counselors, and admins can accept sessions'
        });
      }

      if (welcomeMessage !== undefined && (typeof welcomeMessage !== 'string' || welcomeMessage.trim().length > 2000)) {
        return res.status(400).json({
          error: 'Welcome message must be a string up to 2000 characters'
        });
      }

      const allowedTypes = req.user.role === 'peer'
        ? ['peer']
        : req.user.role === 'counselor'
          ? ['counselor', 'peer']
          : ['peer', 'counselor', 'chatbot'];

      const now = new Date();
      const updateSet = {
        status: 'active',
        helperId: req.user._id,
        acceptedAt: now,
        startedAt: now,
        'metadata.offeredHelperId': null
      };

      // If counselor accepts a peer session, upgrade the helper type
      if (req.user.role === 'counselor') {
        updateSet.helperType = 'counselor';
      }

      const session = await Session.findOneAndUpdate(
        {
          _id: req.params.sessionId,
          status: 'waiting',
          helperId: null,
          helperType: { $in: allowedTypes }
        },
        { $set: updateSet },
        { new: true }
      );

      if (!session) {
        const existing = await Session.findById(req.params.sessionId).select('status helperId helperType');
        if (!existing) {
          return res.status(404).json({
            error: 'Session not found'
          });
        }

        if (!allowedTypes.includes(existing.helperType)) {
          return res.status(403).json({
            error: `This session is requesting a ${existing.helperType}, but you are a ${req.user.role}`,
            suggestion: existing.helperType === 'counselor' && req.user.role === 'peer'
              ? 'This session requires a counselor. Consider declining if you cannot provide the required level of support.'
              : null
          });
        }

        return res.status(409).json({
          error: existing.helperId
            ? 'Session already has a helper assigned'
            : 'Session is no longer waiting to be accepted',
          currentStatus: existing.status
        });
      }

      if (session.createdAt) {
        const waitingTime = Math.round((now - session.createdAt) / (1000 * 60));
        await Session.updateOne({ _id: session._id }, { $set: { waitingTime } });
        session.waitingTime = waitingTime;
      }

      await session.populate('patientId', 'username profile anonymousId role preferences');
      await session.populate('helperId', 'username profile anonymousId role preferences');

      const sanitizedSession = Session.sanitizeSessionForViewer(session, req.user);

      // Create welcome message if provided
      let welcomeMsg = null;
      if (welcomeMessage && welcomeMessage.trim()) {
        welcomeMsg = new Message({
          sessionId: session._id,
          senderId: req.user._id,
          message: welcomeMessage.trim(),
          senderRole: req.user.role,
          messageType: 'text',
          metadata: {
            isWelcomeMessage: true
          }
        });
        await welcomeMsg.save();
      }

      res.json({
        message: 'Session accepted successfully',
        session: {
          _id: sanitizedSession._id,
          patientId: sanitizedSession.patientId,
          helperId: sanitizedSession.helperId,
          helperType: sanitizedSession.helperType,
          status: sanitizedSession.status,
          severity: sanitizedSession.severity,
          title: sanitizedSession.title,
          description: sanitizedSession.description,
          startedAt: sanitizedSession.startedAt,
          acceptedAt: sanitizedSession.acceptedAt,
          waitingTime: sanitizedSession.waitingTime,
          createdAt: sanitizedSession.createdAt
        },
        welcomeMessage: welcomeMsg ? {
          _id: welcomeMsg._id,
          message: welcomeMsg.message,
          createdAt: welcomeMsg.createdAt
        } : null,
        statistics: {
          waitingTimeMinutes: sanitizedSession.waitingTime,
          priorityLevel: sanitizedSession.severity
        },
        instructions: {
          nextSteps: [
            'Send a welcome message to introduce yourself',
            'Ask about their current situation and feelings',
            'Provide support and active listening',
            'Use /api/messages to send messages',
            'Monitor for any crisis indicators'
          ],
          endpoints: {
            sendMessage: 'POST /api/messages',
            getMessages: `GET /api/messages/session/${session._id}`,
            escalate: `PUT /api/sessions/${session._id}/escalate`,
            close: `POST /api/sessions/${session._id}/close`
          }
        }
      });
    } catch (error) {
      console.error('Accept session error:', error);
      return sendError(res, 500, 'Failed to accept session', error);
    }
  }
);

// Decline a waiting session (for helpers who can't accept)
router.post('/:sessionId/decline',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const { reason } = req.body;

      if (!['peer', 'counselor', 'admin'].includes(req.user.role)) {
        return res.status(403).json({
          error: 'Only helpers can decline sessions'
        });
      }

      if (reason !== undefined && (typeof reason !== 'string' || reason.trim().length > 500)) {
        return res.status(400).json({
          error: 'Decline reason must be a string up to 500 characters'
        });
      }

      const session = await Session.findById(req.params.sessionId);

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      if (req.user.role === 'peer' && session.helperType !== 'peer') {
        return res.status(403).json({
          error: 'Peers can only decline peer sessions'
        });
      }

      if (req.user.role === 'counselor' && !['peer', 'counselor'].includes(session.helperType)) {
        return res.status(403).json({
          error: 'Counselors can only decline peer or counselor sessions'
        });
      }

      if (session.status !== 'waiting') {
        return res.status(400).json({
          error: 'Can only decline sessions that are waiting'
        });
      }

      session.metadata = session.metadata || {};
      session.metadata.declines = session.metadata.declines || [];

      const actorIdStr = req.user._id.toString();
      const alreadyDeclined = session.metadata.declines.some(
        d => d && d.helperId && d.helperId.toString() === actorIdStr
      );

      if (alreadyDeclined) {
        return res.json({
          message: 'Session already declined',
          note: 'Session remains available for other helpers to accept',
          sessionStatus: session.status,
          declinesCount: session.metadata.declines.length
        });
      }

      session.metadata.declines.push({
        helperId: req.user._id,
        helperRole: req.user.role,
        reason: (typeof reason === 'string' && reason.trim()) ? reason.trim() : 'Helper unavailable',
        declinedAt: new Date()
      });

      if (session.metadata.offeredHelperId && session.metadata.offeredHelperId.toString() === actorIdStr) {
        session.metadata.offeredHelperId = null;
      }

      session.markModified('metadata');
      await session.save();

      res.json({
        message: 'Session declined successfully',
        note: 'Session remains available for other helpers to accept',
        sessionStatus: session.status,
        declinesCount: session.metadata.declines.length
      });
    } catch (error) {
      console.error('Decline session error:', error);
      return sendError(res, 500, 'Failed to decline session', error);
    }
  }
);

// Join session (participant verification using canonical patientId/helperId)
router.post('/:sessionId/join',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const session = await Session.findById(req.params.sessionId)
        .populate('patientId', 'username profile anonymousId role preferences')
        .populate('helperId', 'username profile anonymousId role preferences');

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Access denied to this session'
        });
      }

      if (!['active', 'escalated'].includes(session.status)) {
        return res.status(400).json({
          error: 'Session is not active'
        });
      }

      res.json({
        message: 'Joined session successfully',
        session: Session.sanitizeSessionForViewer(session, req.user)
      });
    } catch (error) {
      console.error('Join session error:', error);
      return sendError(res, 500, 'Failed to join session', error);
    }
  }
);

// Leave session
router.post('/:sessionId/leave',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const session = await Session.findById(req.params.sessionId);

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Access denied to this session'
        });
      }

      res.json({
        message: 'Left session successfully'
      });
    } catch (error) {
      console.error('Leave session error:', error);
      return sendError(res, 500, 'Failed to leave session', error);
    }
  }
);

// End session (only patient, assigned helper, or admin)
router.post('/:sessionId/end',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const session = await Session.findById(req.params.sessionId);

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      const access = getSessionAccess(session, req.user);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Only session participants or admin can end session'
        });
      }

      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Session is already closed'
        });
      }

      await session.endSession();
      await session.populate('patientId', 'username profile anonymousId role preferences');
      await session.populate('helperId', 'username profile anonymousId role preferences');

      res.json({
        message: 'Session ended successfully',
        session: Session.sanitizeSessionForViewer(session, req.user)
      });
    } catch (error) {
      console.error('End session error:', error);
      return sendError(res, 500, 'Failed to end session', error);
    }
  }
);

module.exports = router;
