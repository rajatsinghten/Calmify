const socketIo = require('socket.io');
const mongoose = require('mongoose');
const { User, Session, Message, CrisisAlert } = require('../../../models');
const crisisDetection = require('../../../utils/crisisDetection');
const aiChatbot = require('../../../utils/aiChatbot');
const { corsOriginValidator } = require('../../../config/cors');
const { authenticateSocket } = require('./authenticate');

// Helper to mask user identity when anonymousMode is enabled
const sanitizeSocketUser = (user) => {
  if (!user) return null;
  const isAnon = !!user.preferences?.anonymousMode && user.role === 'patient';
  return {
    _id: user._id ? user._id.toString() : user.id,
    username: isAnon ? (user.anonymousId || 'Anonymous') : user.username,
    role: user.role,
    ...(isAnon ? { anonymousId: user.anonymousId, isAnonymous: true } : { profile: user.profile, isAnonymous: !!user.anonymousId })
  };
};

const isDevEnv = () => process.env.NODE_ENV === 'development';

const SEVERITY_ORDER = { mild: 1, moderate: 2, severe: 3, critical: 4 };

function attachRealtimeGateway(server) {
  const io = socketIo(server, {
    cors: {
      origin: corsOriginValidator,
      methods: ["GET", "POST"],
      credentials: true
    }
  });

  io.use(authenticateSocket);
  // Socket.io connection handling
  io.on('connection', async (socket) => {
    // Update user online status and join personal notification room
    socket.join(`user_${socket.userId}`);

    try {
      await User.findByIdAndUpdate(socket.userId, {
        isOnline: true,
        lastActive: new Date()
      });
    } catch (error) {
      console.error('Error updating user online status:', error);
    }

    // Join user to their active session rooms
    try {
      const userSessions = await Session.find({
        $or: [
          { patientId: socket.userId },
          { helperId: socket.userId }
        ],
        status: { $in: ['active', 'waiting', 'escalated'] }
      });

      userSessions.forEach(session => {
        socket.join(`session_${session._id}`);
      });

      // Join counselors/admins to crisis alert room
      if (['counselor', 'admin'].includes(socket.user.role)) {
        socket.join('crisis_responders');
      }
    } catch (error) {
      console.error('Error joining session rooms:', error);
    }

    // Add rate limiting for socket operations
    socket.lastSessionAction = 0;
    socket.sessionActionCooldown = 500; // 500ms cooldown between session actions
    socket.lastCrisisAlertAt = 0;
    socket.messageTimestamps = [];

    // Handle user joining a session
    socket.on('join-session', async (data = {}) => {
      try {
        const now = Date.now();
        if (now - socket.lastSessionAction < socket.sessionActionCooldown) {
          return;
        }
        socket.lastSessionAction = now;

        const { sessionId } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
          socket.emit('error', {
            event: 'join-session',
            message: 'Valid session ID is required'
          });
          return;
        }

        // Prevent joining the same session multiple times
        if (socket.currentSession === sessionId) {
          return;
        }

        // Check MongoDB connection before operations
        if (mongoose.connection.readyState !== 1) {
          socket.emit('error', {
            event: 'join-session',
            message: 'Database temporarily unavailable. Please try again.'
          });
          return;
        }

        const session = await Session.findById(sessionId)
          .populate('patientId', 'username profile anonymousId role preferences')
          .populate('helperId', 'username profile role preferences');

        if (!session) {
          socket.emit('error', {
            event: 'join-session',
            message: 'Session not found'
          });
          return;
        }

        // Only session participants (patientId / assigned helperId) or admins can join
        const isPatient = session.patientId._id.toString() === socket.userId;
        const isHelper = session.helperId && session.helperId._id.toString() === socket.userId;
        const isAdmin = socket.user.role === 'admin';

        if (!isPatient && !isHelper && !isAdmin) {
          socket.emit('error', {
            event: 'join-session',
            message: 'Not authorized to join this session'
          });
          return;
        }

        // Join the session room
        socket.join(`session_${sessionId}`);

        // Leave previous session if any
        if (socket.currentSession && socket.currentSession !== sessionId) {
          socket.leave(`session_${socket.currentSession}`);
          socket.to(`session_${socket.currentSession}`).emit('user-left-session', {
            user: sanitizeSocketUser(socket.user),
            sessionId: socket.currentSession,
            reason: 'switched_session',
            timestamp: new Date()
          });
        }

        socket.currentSession = sessionId;

        // Notify others in the session
        socket.to(`session_${sessionId}`).emit('user-joined-session', {
          user: sanitizeSocketUser(socket.user),
          sessionId,
          timestamp: new Date()
        });

        // Confirm join to the user
        socket.emit('session-joined', {
          sessionId,
          session: {
            _id: session._id,
            status: session.status,
            helperType: session.helperType,
            severity: session.severity
          },
          participants: {
            patient: sanitizeSocketUser(session.patientId),
            helper: sanitizeSocketUser(session.helperId)
          }
        });

      } catch (error) {
        console.error('Error joining session:', error);
        socket.emit('error', {
          event: 'join-session',
          message: 'Failed to join session',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle sending messages
    socket.on('send-message', async (data = {}) => {
      try {
        const { sessionId, message, messageType = 'text', replyTo } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId) || typeof message !== 'string' || message.trim().length === 0 || message.trim().length > 2000) {
          socket.emit('error', {
            event: 'send-message',
            message: 'Valid session ID and non-empty message (max 2000 chars) are required'
          });
          return;
        }

        // Per-socket message rate limiting (max 20 messages per 10 seconds)
        const now = Date.now();
        socket.messageTimestamps = socket.messageTimestamps.filter(ts => now - ts < 10000);
        if (socket.messageTimestamps.length >= 20) {
          socket.emit('error', {
            event: 'send-message',
            message: 'Message rate limit exceeded. Please slow down.'
          });
          return;
        }
        socket.messageTimestamps.push(now);

        // Check MongoDB connection before operations
        if (mongoose.connection.readyState !== 1) {
          socket.emit('error', {
            event: 'send-message',
            message: 'Database temporarily unavailable. Please try again.'
          });
          return;
        }

        // Validate session and permissions
        const session = await Session.findById(sessionId);
        if (!session) {
          socket.emit('error', {
            event: 'send-message',
            message: 'Session not found'
          });
          return;
        }

        if (session.status === 'closed') {
          socket.emit('error', {
            event: 'send-message',
            message: 'Cannot send message to a closed session'
          });
          return;
        }

        const isPatient = session.patientId.toString() === socket.userId;
        const isHelper = session.helperId && session.helperId.toString() === socket.userId;

        if (!isPatient && !isHelper) {
          socket.emit('error', {
            event: 'send-message',
            message: 'Not authorized to send message to this session'
          });
          return;
        }

        // Verify replyTo belongs to the same session and is not deleted
        let validReplyTo = undefined;
        if (replyTo) {
          if (!mongoose.Types.ObjectId.isValid(replyTo)) {
            socket.emit('error', {
              event: 'send-message',
              message: 'Invalid replyTo message ID'
            });
            return;
          }
          const replyMsgExists = await Message.exists({
            _id: replyTo,
            sessionId,
            'metadata.isDeleted': false
          });
          if (!replyMsgExists) {
            socket.emit('error', {
              event: 'send-message',
              message: 'Referenced reply message not found in this session'
            });
            return;
          }
          validReplyTo = replyTo;
        }

        // Prevent spoofing system/escalation message types from client
        const safeMessageType = ['text', 'image', 'file'].includes(messageType) ? messageType : 'text';

        // Create message with current timestamp to avoid delays
        const messageTimestamp = new Date();
        const newMessage = new Message({
          sessionId: sessionId,
          senderId: socket.userId,
          message: message.trim(),
          senderRole: socket.user.role,
          messageType: safeMessageType,
          replyTo: validReplyTo,
          createdAt: messageTimestamp
        });

        await newMessage.save();
        await session.incrementMessageCount();
        await newMessage.populate('senderId', 'username profile anonymousId role preferences');

        if (validReplyTo) {
          await newMessage.populate('replyTo', 'message senderId');
        }

        // Process message for crisis detection
        try {
          const crisisResult = await crisisDetection.processMessageForCrisis(newMessage);

          if (crisisResult.alert) {
            io.to('crisis_responders').emit('crisis-alert', {
              alert: {
                _id: crisisResult.alert._id,
                severity: crisisResult.alert.severity,
                user: sanitizeSocketUser(crisisResult.alert.user),
                session: sessionId,
                confidence: crisisResult.analysis.confidence
              },
              message: {
                _id: newMessage._id,
                sessionId: newMessage.sessionId,
                senderId: sanitizeSocketUser(newMessage.senderId),
                message: newMessage.message,
                createdAt: messageTimestamp.toISOString()
              },
              timestamp: new Date()
            });

            console.log(`🚨 Crisis alert triggered for session ${sessionId}`);
          }
        } catch (crisisError) {
          console.error('Crisis detection error:', crisisError);
        }

        // Broadcast message to session participants
        io.to(`session_${sessionId}`).emit('new-message', {
          message: {
            _id: newMessage._id,
            sessionId: newMessage.sessionId,
            senderId: sanitizeSocketUser(newMessage.senderId),
            message: newMessage.message,
            senderRole: newMessage.senderRole,
            messageType: newMessage.messageType,
            createdAt: messageTimestamp.toISOString(),
            replyTo: newMessage.replyTo,
            crisisDetected: !!(newMessage.crisisDetection && newMessage.crisisDetection.isCrisis)
          },
          timestamp: messageTimestamp
        });

        // Check if AI should respond (for chatbot sessions)
        if (session.helperType === 'chatbot' && isPatient) {
          setTimeout(async () => {
            try {
              const aiResponseData = await aiChatbot.generateAIResponse(newMessage, session, socket.user);

              const aiMessage = new Message({
                sessionId: sessionId,
                senderId: socket.userId,
                message: aiResponseData.content.text,
                senderRole: 'chatbot',
                messageType: 'text',
                metadata: aiResponseData.metadata
              });

              await aiMessage.save();
              await session.incrementMessageCount();

              io.to(`session_${sessionId}`).emit('new-message', {
                message: {
                  _id: aiMessage._id,
                  sessionId: aiMessage.sessionId,
                  senderId: aiMessage.senderId,
                  message: aiMessage.message,
                  senderRole: aiMessage.senderRole,
                  messageType: aiMessage.messageType,
                  createdAt: aiMessage.createdAt,
                  isAI: true
                },
                timestamp: new Date()
              });
            } catch (aiError) {
              console.error('AI response error:', aiError);
            }
          }, Math.random() * 2000 + 1000);
        }

      } catch (error) {
        console.error('Error sending message:', error);
        socket.emit('error', {
          event: 'send-message',
          message: 'Failed to send message',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle session escalation
    socket.on('escalate-session', async (data = {}) => {
      try {
        const { sessionId, newSeverity, reason, targetHelperType } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId) || !newSeverity || !SEVERITY_ORDER[newSeverity]) {
          socket.emit('error', {
            event: 'escalate-session',
            message: 'Valid session ID and severity (mild, moderate, severe, critical) are required'
          });
          return;
        }

        if (targetHelperType && !['peer', 'counselor', 'chatbot'].includes(targetHelperType)) {
          socket.emit('error', {
            event: 'escalate-session',
            message: 'Invalid targetHelperType'
          });
          return;
        }

        const session = await Session.findById(sessionId);
        if (!session) {
          socket.emit('error', {
            event: 'escalate-session',
            message: 'Session not found'
          });
          return;
        }

        if (session.status === 'closed') {
          socket.emit('error', {
            event: 'escalate-session',
            message: 'Cannot escalate a closed session'
          });
          return;
        }

        // Check permissions (participants or admin only)
        const isPatient = session.patientId.toString() === socket.userId;
        const isHelper = session.helperId && session.helperId.toString() === socket.userId;
        const isAdmin = socket.user.role === 'admin';

        if (!isPatient && !isHelper && !isAdmin) {
          socket.emit('error', {
            event: 'escalate-session',
            message: 'Not authorized to escalate this session'
          });
          return;
        }

        // Enforce monotonic severity increase for non-admins
        if (!isAdmin && SEVERITY_ORDER[newSeverity] < (SEVERITY_ORDER[session.severity] || 0)) {
          socket.emit('error', {
            event: 'escalate-session',
            message: 'Cannot downgrade session severity'
          });
          return;
        }

        let newSession = null;
        const safeReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : 'Escalated via session';

        // Check if escalating from peer to counselor
        if (targetHelperType === 'counselor' && session.helperType === 'peer') {
          if (session.status === 'escalated') {
            socket.emit('error', {
              event: 'escalate-session',
              message: 'Session has already been escalated'
            });
            return;
          }

          const previousHelperId = session.helperId;
          session.status = 'escalated';
          session.endedAt = new Date();
          session.metadata = session.metadata || {};
          session.metadata.escalationReason = safeReason;
          await session.save();

          // Create a new counselor session request
          newSession = new Session({
            patientId: session.patientId,
            helperType: 'counselor',
            severity: newSeverity,
            status: 'waiting',
            title: `Escalated from Peer Support - ${session.title || 'Support Needed'}`,
            description: `This session was escalated from peer support. Original reason: ${safeReason}`,
            metadata: {
              escalatedFrom: sessionId,
              escalationReason: safeReason
            },
            createdAt: new Date()
          });

          await newSession.save();
          await newSession.populate('patientId', 'username profile anonymousId role preferences');

          io.to('crisis_responders').emit('new-session-available', {
            session: {
              _id: newSession._id,
              patientId: sanitizeSocketUser(newSession.patientId),
              helperType: newSession.helperType,
              severity: newSession.severity,
              status: newSession.status,
              title: newSession.title,
              description: newSession.description,
              createdAt: newSession.createdAt
            },
            priority: 'high',
            escalated: true
          });

          if (previousHelperId) {
            const currentHelperSocket = [...io.sockets.sockets.values()]
              .find(s => s.userId === previousHelperId.toString());
            if (currentHelperSocket) {
              currentHelperSocket.leave(`session_${sessionId}`);
            }
          }

        } else {
          await session.escalateSession(newSeverity, safeReason);
        }

        if (targetHelperType === 'counselor' && session.helperType === 'peer') {
          io.to(`session_${sessionId}`).emit('session-escalated-to-counselor', {
            sessionId,
            newSessionId: newSession ? newSession._id : null,
            escalation: {
              newSeverity,
              reason: safeReason,
              escalatedBy: sanitizeSocketUser(socket.user),
              targetHelperType,
              timestamp: new Date()
            },
            message: 'Your peer support session has been escalated to a professional counselor for specialized assistance.'
          });
        } else {
          io.to(`session_${sessionId}`).emit('session-escalated', {
            sessionId,
            escalation: {
              newSeverity,
              reason: safeReason,
              escalatedBy: sanitizeSocketUser(socket.user),
              targetHelperType,
              timestamp: new Date()
            },
            session: {
              _id: session._id,
              status: session.status,
              severity: session.severity,
              helperType: session.helperType
            }
          });
        }

        if (newSeverity === 'critical') {
          io.to('crisis_responders').emit('session-escalated-critical', {
            sessionId,
            severity: newSeverity,
            reason: safeReason,
            patient: session.patientId,
            timestamp: new Date()
          });
        }

      } catch (error) {
        console.error('Error escalating session:', error);
        socket.emit('error', {
          event: 'escalate-session',
          message: 'Failed to escalate session',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle crisis alert broadcasting
    socket.on('crisis-alert', async (data = {}) => {
      try {
        const now = Date.now();
        if (now - socket.lastCrisisAlertAt < 10000) {
          socket.emit('error', {
            event: 'crisis-alert',
            message: 'Please wait before sending another crisis alert'
          });
          return;
        }

        const { severity = 'critical', description, location, sessionId } = data;

        if (typeof description !== 'string' || description.trim().length === 0 || description.trim().length > 2000) {
          socket.emit('error', {
            event: 'crisis-alert',
            message: 'Valid crisis description (1-2000 chars) is required'
          });
          return;
        }

        if (!['low', 'medium', 'high', 'critical'].includes(severity)) {
          socket.emit('error', {
            event: 'crisis-alert',
            message: 'Invalid severity level'
          });
          return;
        }

        let verifiedSessionId = null;
        if (sessionId) {
          if (!mongoose.Types.ObjectId.isValid(sessionId)) {
            socket.emit('error', {
              event: 'crisis-alert',
              message: 'Invalid session ID'
            });
            return;
          }
          const session = await Session.findById(sessionId);
          if (!session) {
            socket.emit('error', {
              event: 'crisis-alert',
              message: 'Session not found'
            });
            return;
          }
          const isParticipant = session.patientId.toString() === socket.userId ||
            (session.helperId && session.helperId.toString() === socket.userId);
          if (!isParticipant && socket.user.role !== 'admin') {
            socket.emit('error', {
              event: 'crisis-alert',
              message: 'Not authorized to reference this session in a crisis alert'
            });
            return;
          }
          verifiedSessionId = session._id;
        }

        socket.lastCrisisAlertAt = now;

        const alert = new CrisisAlert({
          user: socket.userId,
          session: verifiedSessionId,
          type: 'user-report',
          severity: severity,
          triggerContent: {
            text: description.trim()
          },
          metadata: {
            userLocation: location && typeof location === 'object' ? location : {},
            socketTriggered: true
          }
        });

        await alert.save();
        await alert.populate('user', 'username profile anonymousId role preferences');

        io.to('crisis_responders').emit('crisis-alert', {
          alert: {
            _id: alert._id,
            severity: alert.severity,
            type: alert.type,
            user: sanitizeSocketUser(alert.user),
            session: verifiedSessionId,
            description: description.trim(),
            createdAt: alert.createdAt
          },
          urgency: 'immediate',
          timestamp: new Date()
        });

        socket.emit('crisis-alert-sent', {
          alertId: alert._id,
          message: 'Crisis alert sent to all available responders',
          emergencyContacts: {
            crisis: '988',
            emergency: '911',
            text: 'Text HOME to 741741'
          },
          timestamp: new Date()
        });

      } catch (error) {
        console.error('Error broadcasting crisis alert:', error);
        socket.emit('error', {
          event: 'crisis-alert',
          message: 'Failed to send crisis alert',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle typing indicators
    socket.on('typing-indicator', async (data = {}) => {
      try {
        const { sessionId, isTyping } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
          socket.emit('error', {
            event: 'typing-indicator',
            message: 'Valid session ID is required'
          });
          return;
        }

        // Only broadcast if the user is actually joined to the session room
        if (!socket.rooms.has(`session_${sessionId}`)) {
          socket.emit('error', {
            event: 'typing-indicator',
            message: 'Not authorized to emit typing indicator for this session'
          });
          return;
        }

        socket.to(`session_${sessionId}`).emit('user-typing', {
          sessionId,
          user: sanitizeSocketUser(socket.user),
          isTyping: !!isTyping,
          timestamp: new Date()
        });
      } catch (error) {
        console.error('Error handling typing indicator:', error);
      }
    });

    // Handle session status updates
    socket.on('session-status', async (data = {}) => {
      try {
        const { sessionId, status, additionalData = {} } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId) || !['waiting', 'active', 'escalated', 'closed'].includes(status)) {
          socket.emit('error', {
            event: 'session-status',
            message: 'Valid session ID and status are required'
          });
          return;
        }

        const session = await Session.findById(sessionId);
        if (!session) {
          socket.emit('error', {
            event: 'session-status',
            message: 'Session not found'
          });
          return;
        }

        // Only participants (patientId / assigned helperId) or admins may update status
        const isPatient = session.patientId.toString() === socket.userId;
        const isHelper = session.helperId && session.helperId.toString() === socket.userId;
        const isAdmin = socket.user.role === 'admin';

        if (!isPatient && !isHelper && !isAdmin) {
          socket.emit('error', {
            event: 'session-status',
            message: 'Not authorized to update session status'
          });
          return;
        }

        // Enforce state-machine rules: closed sessions cannot be reopened
        if (session.status === 'closed') {
          socket.emit('error', {
            event: 'session-status',
            message: 'Cannot change status of a closed session'
          });
          return;
        }

        // Patients cannot force-close escalated sessions or assign arbitrary non-closed transitions
        if (isPatient && !isHelper && !isAdmin) {
          if (session.status === 'escalated' && status === 'closed') {
            socket.emit('error', {
              event: 'session-status',
              message: 'Escalated crisis sessions require counselor or admin closure'
            });
            return;
          }
          if (status !== 'closed') {
            socket.emit('error', {
              event: 'session-status',
              message: 'Patients may only close active/waiting sessions'
            });
            return;
          }
        }

        const oldStatus = session.status;
        session.status = status;

        if (status === 'active' && !session.startedAt) {
          session.startedAt = new Date();
        } else if (status === 'closed' && !session.endedAt) {
          session.endedAt = new Date();
          // Only patient may submit rating/feedback; only helper/admin may write sessionNotes
          if (isPatient) {
            if (typeof additionalData.rating === 'number' && additionalData.rating >= 1 && additionalData.rating <= 5 && !session.rating) {
              session.rating = additionalData.rating;
            }
            if (typeof additionalData.feedback === 'string' && !session.feedback) {
              session.feedback = additionalData.feedback.trim().slice(0, 1000);
            }
          }
          if ((isHelper || isAdmin) && typeof additionalData.notes === 'string') {
            session.sessionNotes = additionalData.notes.trim().slice(0, 2000);
          }
        }

        await session.save();

        io.to(`session_${sessionId}`).emit('session-status-updated', {
          sessionId,
          statusChange: {
            from: oldStatus,
            to: status,
            updatedBy: sanitizeSocketUser(socket.user),
            timestamp: new Date()
          },
          session: {
            _id: session._id,
            status: session.status,
            startedAt: session.startedAt,
            endedAt: session.endedAt
          }
        });

      } catch (error) {
        console.error('Error updating session status:', error);
        socket.emit('error', {
          event: 'session-status',
          message: 'Failed to update session status',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle leaving a session
    socket.on('leave-session', async (data = {}) => {
      try {
        const now = Date.now();
        if (now - socket.lastSessionAction < socket.sessionActionCooldown) {
          return;
        }
        socket.lastSessionAction = now;

        const { sessionId } = data;

        if (!sessionId) {
          socket.emit('error', {
            event: 'leave-session',
            message: 'Session ID is required'
          });
          return;
        }

        if (socket.currentSession !== sessionId) {
          return;
        }

        socket.leave(`session_${sessionId}`);

        socket.to(`session_${sessionId}`).emit('user-left-session', {
          user: sanitizeSocketUser(socket.user),
          sessionId,
          timestamp: new Date()
        });

        socket.currentSession = null;

      } catch (error) {
        console.error('Error leaving session:', error);
        socket.emit('error', {
          event: 'leave-session',
          message: 'Failed to leave session',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle user presence status updates (never modifies User.isActive)
    socket.on('update-user-status', async (data = {}) => {
      try {
        const { status } = data;

        if (!['online', 'active', 'away', 'busy', 'offline'].includes(status)) {
          socket.emit('error', {
            event: 'update-user-status',
            message: 'Valid status (online, active, away, busy, offline) is required'
          });
          return;
        }

        await User.findByIdAndUpdate(socket.userId, {
          isOnline: status !== 'offline',
          lastActive: new Date()
        });

        // Scope presence broadcast strictly to the user's joined session rooms (not globally)
        const sanitized = sanitizeSocketUser(socket.user);
        for (const room of socket.rooms) {
          if (room.startsWith('session_')) {
            socket.to(room).emit('user-status-updated', {
              userId: socket.userId,
              username: sanitized.username,
              status,
              timestamp: new Date()
            });
          }
        }

      } catch (error) {
        console.error('Error updating user status:', error);
        socket.emit('error', {
          event: 'update-user-status',
          message: 'Failed to update status',
          ...(isDevEnv() && { details: error.message })
        });
      }
    });

    // Handle disconnection
    socket.on('disconnect', async () => {
      try {
        await User.findByIdAndUpdate(socket.userId, {
          isOnline: false,
          lastActive: new Date()
        });

        const sanitized = sanitizeSocketUser(socket.user);

        if (socket.currentSession) {
          socket.to(`session_${socket.currentSession}`).emit('user-left-session', {
            user: sanitized,
            sessionId: socket.currentSession,
            reason: 'disconnect',
            timestamp: new Date()
          });
        }

        // Notify only session rooms user belonged to rather than broadcasting globally
        for (const room of socket.rooms) {
          if (room.startsWith('session_')) {
            socket.to(room).emit('user-status-updated', {
              userId: socket.userId,
              username: sanitized.username,
              status: 'offline',
              timestamp: new Date()
            });
          }
        }
      } catch (error) {
        console.error('Error handling disconnect:', error);
      }
    });
  });

  return io;
}

module.exports = { attachRealtimeGateway };
