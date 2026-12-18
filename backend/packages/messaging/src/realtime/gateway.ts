import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import mongoose from 'mongoose';
import type { CarePort, SafetyPort, MessagingPersistence, Participant, SessionRecord, SocketAccount, StoredMessage, SessionPatch, PresencePort } from '../persistence';
import { createSocketAuthenticator, type AuthenticatedSocket } from './authenticate';

// Helper to mask user identity when anonymousMode is enabled
function sanitizeSocketUser(user: Participant | null | undefined) {
  if (!user) return null;
  const isAnon = !!user.preferences?.anonymousMode && user.role === 'patient';
  return {
    _id: user._id ? user._id.toString() : user.id,
    username: isAnon ? (user.anonymousId || 'Anonymous') : user.username,
    role: user.role,
    ...(isAnon ? { anonymousId: user.anonymousId, isAnonymous: true } : { profile: user.profile, isAnonymous: !!user.anonymousId })
  };
}

const isDevEnv = () => process.env.NODE_ENV === 'development';

const SEVERITY_ORDER: Record<string, number> = { mild: 1, moderate: 2, severe: 3, critical: 4 };

interface RealtimeDependencies {
  persistence: MessagingPersistence;
  care: CarePort;
  safety: SafetyPort;
  presence: PresencePort;
  corsOriginValidator(origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void): void;
  generateAIResponse(message: StoredMessage, session: SessionRecord, user: SocketAccount): Promise<{
    content: { text: string };
    metadata?: unknown;
  }>;
}

export function attachRealtimeGateway(
  server: HttpServer,
  { persistence, care, safety, presence, corsOriginValidator, generateAIResponse }: RealtimeDependencies
) {
  const io = new Server(server, {
    cors: {
      origin: corsOriginValidator,
      methods: ["GET", "POST"],
      credentials: true
    }
  });

  io.use(createSocketAuthenticator(presence));
  const pendingAITimers = new Set<ReturnType<typeof setTimeout>>();
  const inFlightAIReplies = new Set<Promise<void>>();
  let acceptingAIReplies = true;
  // Socket.io connection handling
  io.on('connection', async (socket) => {
    const client = socket as AuthenticatedSocket;
    // Update user online status and join personal notification room
    client.join(`user_${client.userId}`);

    // Add rate limiting for socket operations
    client.lastSessionAction = 0;
    client.sessionActionCooldown = 500; // 500ms cooldown between session actions
    client.lastCrisisAlertAt = 0;
    client.messageTimestamps = [];

    // Handle user joining a session
    client.on('join-session', async (data = {}) => {
      try {
        const now = Date.now();
        if (now - client.lastSessionAction < client.sessionActionCooldown) {
          return;
        }
        client.lastSessionAction = now;

        const { sessionId } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
          client.emit('error', {
            event: 'join-session',
            message: 'Valid session ID is required'
          });
          return;
        }

        // Prevent joining the same session multiple times
        if (client.currentSession === sessionId) {
          return;
        }

        // Check MongoDB connection before operations
        if (!persistence.isConnected()) {
          client.emit('error', {
            event: 'join-session',
            message: 'Database temporarily unavailable. Please try again.'
          });
          return;
        }

        const session = await care.findSessionWithParticipants(sessionId, false);

        if (!session) {
          client.emit('error', {
            event: 'join-session',
            message: 'Session not found'
          });
          return;
        }

        // Only session participants (patientId / assigned helperId) or admins can join
        const isPatient = session.patientId?._id.toString() === client.userId;
        const isHelper = session.helperId && session.helperId._id.toString() === client.userId;
        const isAdmin = client.user.role === 'admin';

        if (!isPatient && !isHelper && !isAdmin) {
          client.emit('error', {
            event: 'join-session',
            message: 'Not authorized to join this session'
          });
          return;
        }

        // Join the session room
        client.join(`session_${sessionId}`);

        // Leave previous session if any
        if (client.currentSession && client.currentSession !== sessionId) {
          client.leave(`session_${client.currentSession}`);
          client.to(`session_${client.currentSession}`).emit('user-left-session', {
            user: sanitizeSocketUser(client.user),
            sessionId: client.currentSession,
            reason: 'switched_session',
            timestamp: new Date()
          });
        }

        client.currentSession = sessionId;

        // Notify others in the session
        client.to(`session_${sessionId}`).emit('user-joined-session', {
          user: sanitizeSocketUser(client.user),
          sessionId,
          timestamp: new Date()
        });

        // Confirm join to the user
        client.emit('session-joined', {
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
        client.emit('error', {
          event: 'join-session',
          message: 'Failed to join session',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle sending messages
    client.on('send-message', async (data = {}) => {
      try {
        const { sessionId, message, messageType = 'text', replyTo } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId) || typeof message !== 'string' || message.trim().length === 0 || message.trim().length > 2000) {
          client.emit('error', {
            event: 'send-message',
            message: 'Valid session ID and non-empty message (max 2000 chars) are required'
          });
          return;
        }

        // Per-socket message rate limiting (max 20 messages per 10 seconds)
        const now = Date.now();
        client.messageTimestamps = client.messageTimestamps.filter(ts => now - ts < 10000);
        if (client.messageTimestamps.length >= 20) {
          client.emit('error', {
            event: 'send-message',
            message: 'Message rate limit exceeded. Please slow down.'
          });
          return;
        }
        client.messageTimestamps.push(now);

        // Check MongoDB connection before operations
        if (!persistence.isConnected()) {
          client.emit('error', {
            event: 'send-message',
            message: 'Database temporarily unavailable. Please try again.'
          });
          return;
        }

        // Validate session and permissions
        const session = await care.findSession(sessionId);
        if (!session) {
          client.emit('error', {
            event: 'send-message',
            message: 'Session not found'
          });
          return;
        }

        if (session.status === 'closed') {
          client.emit('error', {
            event: 'send-message',
            message: 'Cannot send message to a closed session'
          });
          return;
        }

        const isPatient = session.patientId.toString() === client.userId;
        const isHelper = session.helperId && session.helperId.toString() === client.userId;

        if (!isPatient && !isHelper) {
          client.emit('error', {
            event: 'send-message',
            message: 'Not authorized to send message to this session'
          });
          return;
        }

        // Verify replyTo belongs to the same session and is not deleted
        let validReplyTo = undefined;
        if (replyTo) {
          if (!mongoose.Types.ObjectId.isValid(replyTo)) {
            client.emit('error', {
              event: 'send-message',
              message: 'Invalid replyTo message ID'
            });
            return;
          }
          const replyMsgExists = await persistence.replyExists(replyTo, sessionId);
          if (!replyMsgExists) {
            client.emit('error', {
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
        const newMessage = await persistence.createMessage({
          sessionId: sessionId,
          senderId: client.userId,
          message: message.trim(),
          senderRole: client.user.role,
          messageType: safeMessageType,
          replyTo: validReplyTo,
          createdAt: messageTimestamp.toISOString()
        });

        await care.incrementSessionMessageCount(session._id);
        const populatedMessage = await persistence.populateMessage(newMessage, validReplyTo ? 'socket' : 'none');

        // Process message for crisis detection
        let crisisDetected = false;
        try {
          const crisisResult = await safety.processStoredMessageForCrisis(newMessage._id);
          crisisDetected = crisisResult.analysis.isCrisis;

          if (crisisResult.alert && !crisisResult.notificationQueued) {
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
                senderId: sanitizeSocketUser(populatedMessage.senderId),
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
            senderId: sanitizeSocketUser(populatedMessage.senderId),
            message: newMessage.message,
            senderRole: newMessage.senderRole,
            messageType: newMessage.messageType,
            createdAt: messageTimestamp.toISOString(),
            replyTo: newMessage.replyTo,
            crisisDetected: crisisDetected
          },
          timestamp: messageTimestamp
        });

        // Check if AI should respond (for chatbot sessions)
        if (session.helperType === 'chatbot' && isPatient && acceptingAIReplies) {
          const timer = setTimeout(() => {
            pendingAITimers.delete(timer);
            if (!acceptingAIReplies) return;
            const task = (async () => {
              try {
                const aiResponseData = await generateAIResponse(newMessage, session, client.user);

                const aiMessage = await persistence.createMessage({
                  sessionId: sessionId,
                  senderId: client.userId,
                  message: aiResponseData.content.text,
                  senderRole: 'chatbot',
                  messageType: 'text',
                  metadata: aiResponseData.metadata
                });

                await care.incrementSessionMessageCount(session._id);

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
                client.emit('error', {
                  event: 'ai-response',
                  sessionId,
                  message: 'AI assistant is temporarily unavailable. Please try again shortly.'
                });
              }
            })();
            inFlightAIReplies.add(task);
            void task.finally(() => {
              inFlightAIReplies.delete(task);
            });
          }, Math.random() * 2000 + 1000);
          pendingAITimers.add(timer);
        }

      } catch (error) {
        console.error('Error sending message:', error);
        client.emit('error', {
          event: 'send-message',
          message: 'Failed to send message',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle session escalation
    client.on('escalate-session', async (data = {}) => {
      try {
        const { sessionId, newSeverity, reason, targetHelperType } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId) || typeof newSeverity !== 'string' || !Object.hasOwn(SEVERITY_ORDER, newSeverity)) {
          client.emit('error', {
            event: 'escalate-session',
            message: 'Valid session ID and severity (mild, moderate, severe, critical) are required'
          });
          return;
        }

        if (targetHelperType && !['peer', 'counselor', 'chatbot'].includes(targetHelperType)) {
          client.emit('error', {
            event: 'escalate-session',
            message: 'Invalid targetHelperType'
          });
          return;
        }

        const session = await care.findSession(sessionId);
        if (!session) {
          client.emit('error', {
            event: 'escalate-session',
            message: 'Session not found'
          });
          return;
        }

        if (session.status === 'closed') {
          client.emit('error', {
            event: 'escalate-session',
            message: 'Cannot escalate a closed session'
          });
          return;
        }

        // Check permissions (participants or admin only)
        const isPatient = session.patientId.toString() === client.userId;
        const isHelper = session.helperId && session.helperId.toString() === client.userId;
        const isAdmin = client.user.role === 'admin';

        if (!isPatient && !isHelper && !isAdmin) {
          client.emit('error', {
            event: 'escalate-session',
            message: 'Not authorized to escalate this session'
          });
          return;
        }

        // Enforce monotonic severity increase for non-admins
        if (!isAdmin && SEVERITY_ORDER[newSeverity] < (SEVERITY_ORDER[session.severity] || 0)) {
          client.emit('error', {
            event: 'escalate-session',
            message: 'Cannot downgrade session severity'
          });
          return;
        }

        let newSession: Awaited<ReturnType<CarePort['createEscalatedSession']>> | null = null;
        const safeReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : 'Escalated via session';

        // Check if escalating from peer to counselor
        if (targetHelperType === 'counselor' && session.helperType === 'peer') {
          if (session.status === 'escalated') {
            client.emit('error', {
              event: 'escalate-session',
              message: 'Session has already been escalated'
            });
            return;
          }

          const previousHelperId = session.helperId;
          await care.updateSession(session._id, {
            status: 'escalated',
            endedAt: new Date().toISOString(),
            escalationReason: safeReason
          });

          // Create a new counselor session request
          newSession = await care.createEscalatedSession({
            patientId: session.patientId,
            severity: newSeverity,
            title: `Escalated from Peer Support - ${session.title || 'Support Needed'}`,
            description: `This session was escalated from peer support. Original reason: ${safeReason}`,
            escalatedFrom: sessionId,
            escalationReason: safeReason
          });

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
              .find(s => 'userId' in s && s.userId === previousHelperId.toString());
            if (currentHelperSocket) {
              currentHelperSocket.leave(`session_${sessionId}`);
            }
          }

        } else {
          await care.escalateSession(session._id, newSeverity, safeReason);
        }

        if (targetHelperType === 'counselor' && session.helperType === 'peer') {
          io.to(`session_${sessionId}`).emit('session-escalated-to-counselor', {
            sessionId,
            newSessionId: newSession ? newSession._id : null,
            escalation: {
              newSeverity,
              reason: safeReason,
              escalatedBy: sanitizeSocketUser(client.user),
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
              escalatedBy: sanitizeSocketUser(client.user),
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
        client.emit('error', {
          event: 'escalate-session',
          message: 'Failed to escalate session',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle crisis alert broadcasting
    client.on('crisis-alert', async (data = {}) => {
      try {
        const now = Date.now();
        if (now - client.lastCrisisAlertAt < 10000) {
          client.emit('error', {
            event: 'crisis-alert',
            message: 'Please wait before sending another crisis alert'
          });
          return;
        }

        const { severity = 'critical', description, location, sessionId } = data;

        if (typeof description !== 'string' || description.trim().length === 0 || description.trim().length > 2000) {
          client.emit('error', {
            event: 'crisis-alert',
            message: 'Valid crisis description (1-2000 chars) is required'
          });
          return;
        }

        if (!['low', 'medium', 'high', 'critical'].includes(severity)) {
          client.emit('error', {
            event: 'crisis-alert',
            message: 'Invalid severity level'
          });
          return;
        }

        let verifiedSessionId = null;
        if (sessionId) {
          if (!mongoose.Types.ObjectId.isValid(sessionId)) {
            client.emit('error', {
              event: 'crisis-alert',
              message: 'Invalid session ID'
            });
            return;
          }
          const session = await care.findSession(sessionId);
          if (!session) {
            client.emit('error', {
              event: 'crisis-alert',
              message: 'Session not found'
            });
            return;
          }
          const isParticipant = session.patientId.toString() === client.userId ||
            (session.helperId && session.helperId.toString() === client.userId);
          if (!isParticipant && client.user.role !== 'admin') {
            client.emit('error', {
              event: 'crisis-alert',
              message: 'Not authorized to reference this session in a crisis alert'
            });
            return;
          }
          verifiedSessionId = session._id;
        }

        client.lastCrisisAlertAt = now;

        const alert = await safety.createCrisisAlert({
          user: client.userId,
          session: verifiedSessionId,
          severity,
          text: description.trim(),
          location: location && typeof location === 'object' ? location : {}
        });

        if (!alert.notificationQueued) io.to('crisis_responders').emit('crisis-alert', {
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

        client.emit('crisis-alert-sent', {
          alertId: alert._id,
          message: alert.notificationQueued ? 'Crisis alert queued for responders' : 'Crisis alert sent to all available responders',
          emergencyContacts: {
            crisis: '988',
            emergency: '911',
            text: 'Text HOME to 741741'
          },
          timestamp: new Date()
        });

      } catch (error) {
        console.error('Error broadcasting crisis alert:', error);
        client.emit('error', {
          event: 'crisis-alert',
          message: 'Failed to send crisis alert',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle typing indicators
    client.on('typing-indicator', async (data = {}) => {
      try {
        const { sessionId, isTyping } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
          client.emit('error', {
            event: 'typing-indicator',
            message: 'Valid session ID is required'
          });
          return;
        }

        // Only broadcast if the user is actually joined to the session room
        if (!client.rooms.has(`session_${sessionId}`)) {
          client.emit('error', {
            event: 'typing-indicator',
            message: 'Not authorized to emit typing indicator for this session'
          });
          return;
        }

        client.to(`session_${sessionId}`).emit('user-typing', {
          sessionId,
          user: sanitizeSocketUser(client.user),
          isTyping: !!isTyping,
          timestamp: new Date()
        });
      } catch (error) {
        console.error('Error handling typing indicator:', error);
      }
    });

    // Handle session status updates
    client.on('session-status', async (data = {}) => {
      try {
        const { sessionId, status, additionalData = {} } = data;

        if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId) || !['waiting', 'active', 'escalated', 'closed'].includes(status)) {
          client.emit('error', {
            event: 'session-status',
            message: 'Valid session ID and status are required'
          });
          return;
        }

        const session = await care.findSession(sessionId);
        if (!session) {
          client.emit('error', {
            event: 'session-status',
            message: 'Session not found'
          });
          return;
        }

        // Only participants (patientId / assigned helperId) or admins may update status
        const isPatient = session.patientId.toString() === client.userId;
        const isHelper = session.helperId && session.helperId.toString() === client.userId;
        const isAdmin = client.user.role === 'admin';

        if (!isPatient && !isHelper && !isAdmin) {
          client.emit('error', {
            event: 'session-status',
            message: 'Not authorized to update session status'
          });
          return;
        }

        // Enforce state-machine rules: closed sessions cannot be reopened
        if (session.status === 'closed') {
          client.emit('error', {
            event: 'session-status',
            message: 'Cannot change status of a closed session'
          });
          return;
        }

        // Patients cannot force-close escalated sessions or assign arbitrary non-closed transitions
        if (isPatient && !isHelper && !isAdmin) {
          if (session.status === 'escalated' && status === 'closed') {
            client.emit('error', {
              event: 'session-status',
              message: 'Escalated crisis sessions require counselor or admin closure'
            });
            return;
          }
          if (status !== 'closed') {
            client.emit('error', {
              event: 'session-status',
              message: 'Patients may only close active/waiting sessions'
            });
            return;
          }
        }

        const oldStatus = session.status;
        const patch: SessionPatch = { status };

        if (status === 'active' && !session.startedAt) {
          patch.startedAt = new Date().toISOString();
        } else if (status === 'closed' && !session.endedAt) {
          patch.endedAt = new Date().toISOString();
          // Only patient may submit rating/feedback; only helper/admin may write sessionNotes
          if (isPatient) {
            if (typeof additionalData.rating === 'number' && additionalData.rating >= 1 && additionalData.rating <= 5 && !session.rating) {
              patch.rating = additionalData.rating;
            }
            if (typeof additionalData.feedback === 'string' && !session.feedback) {
              patch.feedback = additionalData.feedback.trim().slice(0, 1000);
            }
          }
          if ((isHelper || isAdmin) && typeof additionalData.notes === 'string') {
            patch.sessionNotes = additionalData.notes.trim().slice(0, 2000);
          }
        }

        await care.updateSession(session._id, patch);

        io.to(`session_${sessionId}`).emit('session-status-updated', {
          sessionId,
          statusChange: {
            from: oldStatus,
            to: status,
            updatedBy: sanitizeSocketUser(client.user),
            timestamp: new Date()
          },
          session: {
            _id: session._id,
            status,
            startedAt: patch.startedAt ?? session.startedAt,
            endedAt: patch.endedAt ?? session.endedAt
          }
        });

      } catch (error) {
        console.error('Error updating session status:', error);
        client.emit('error', {
          event: 'session-status',
          message: 'Failed to update session status',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle leaving a session
    client.on('leave-session', async (data = {}) => {
      try {
        const now = Date.now();
        if (now - client.lastSessionAction < client.sessionActionCooldown) {
          return;
        }
        client.lastSessionAction = now;

        const { sessionId } = data;

        if (!sessionId) {
          client.emit('error', {
            event: 'leave-session',
            message: 'Session ID is required'
          });
          return;
        }

        if (client.currentSession !== sessionId) {
          return;
        }

        client.leave(`session_${sessionId}`);

        client.to(`session_${sessionId}`).emit('user-left-session', {
          user: sanitizeSocketUser(client.user),
          sessionId,
          timestamp: new Date()
        });

        client.currentSession = null;

      } catch (error) {
        console.error('Error leaving session:', error);
        client.emit('error', {
          event: 'leave-session',
          message: 'Failed to leave session',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle user presence status updates (never modifies User.isActive)
    client.on('update-user-status', async (data = {}) => {
      try {
        const { status } = data;

        if (!['online', 'active', 'away', 'busy', 'offline'].includes(status)) {
          client.emit('error', {
            event: 'update-user-status',
            message: 'Valid status (online, active, away, busy, offline) is required'
          });
          return;
        }

        await presence.setPresence(client.userId, status !== 'offline');

        // Scope presence broadcast strictly to the user's joined session rooms (not globally)
        const sanitized = sanitizeSocketUser(client.user);
        for (const room of client.rooms) {
          if (room.startsWith('session_')) {
            client.to(room).emit('user-status-updated', {
              userId: client.userId,
              username: sanitized?.username ?? client.user.username,
              status,
              timestamp: new Date()
            });
          }
        }

      } catch (error) {
        console.error('Error updating user status:', error);
        client.emit('error', {
          event: 'update-user-status',
          message: 'Failed to update status',
          ...(isDevEnv() && { details: error instanceof Error ? error.message : String(error) })
        });
      }
    });

    // Handle disconnection
    client.on('disconnect', async () => {
      try {
        await presence.setPresence(client.userId, false);

        const sanitized = sanitizeSocketUser(client.user);

        if (client.currentSession) {
          client.to(`session_${client.currentSession}`).emit('user-left-session', {
            user: sanitized,
            sessionId: client.currentSession,
            reason: 'disconnect',
            timestamp: new Date()
          });
        }

        // Notify only session rooms user belonged to rather than broadcasting globally
        for (const room of client.rooms) {
          if (room.startsWith('session_')) {
            client.to(room).emit('user-status-updated', {
              userId: client.userId,
              username: sanitized?.username ?? client.user.username,
              status: 'offline',
              timestamp: new Date()
            });
          }
        }
      } catch (error) {
        console.error('Error handling disconnect:', error);
      }
    });

    // Register handlers before awaiting database work so the first client event is received.
    try {
      await presence.setPresence(client.userId, true);
    } catch (error) {
      console.error('Error updating user online status:', error);
    }

    // Join user to their active session rooms
    try {
      const sessionIds = await care.listSessionIds(client.userId, ['active', 'waiting', 'escalated']);
      if (!client.connected) return;
      for (const id of sessionIds) client.join(`session_${id}`);

      // Join counselors/admins to crisis alert room
      if (['counselor', 'admin'].includes(client.user.role)) {
        client.join('crisis_responders');
      }
    } catch (error) {
      console.error('Error joining session rooms:', error);
    }
  });

  const originalClose = io.close.bind(io);
  io.close = async (fn?: (err?: Error) => void) => {
    acceptingAIReplies = false;
    for (const timer of pendingAITimers) {
      clearTimeout(timer);
    }
    pendingAITimers.clear();
    await Promise.allSettled(inFlightAIReplies);
    await originalClose(fn);
  };

  return io;
}
