require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const mongoose = require('mongoose');

// Import models and utilities
const { User, Session, Message, CrisisAlert } = require('./models');
const crisisDetection = require('./utils/crisisDetection');
const aiChatbot = require('./utils/aiChatbot');
const NotificationService = require('./utils/notificationService');

// Import routes
const routes = require('./routes');

// Initialize Express app
const app = express();
const server = http.createServer(app);

// Trust first reverse proxy (Render / load balancers) for accurate client IPs
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.NODE_ENV === 'production' ? 1 : 0));
if (!Number.isSafeInteger(proxyHops) || proxyHops < 0) {
  throw new Error('TRUST_PROXY_HOPS must be a nonnegative integer');
}
app.set('trust proxy', proxyHops);

// Define allowed origins
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:8080", 
  "http://localhost:8081",
  "http://localhost:5173",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:8080",
  "http://127.0.0.1:8081",
  "http://127.0.0.1:5173"
];

// Add origins from environment variable if set (never allow wildcard '*' with credentials)
if (process.env.ALLOWED_ORIGINS) {
  const envOrigins = process.env.ALLOWED_ORIGINS.split(',')
    .map(origin => origin.trim())
    .filter(origin => origin && origin !== '*');
  allowedOrigins.push(...envOrigins);
}

if (process.env.SOCKET_ORIGIN) {
  const envOrigins = process.env.SOCKET_ORIGIN.split(',')
    .map(origin => origin.trim())
    .filter(origin => origin && origin !== '*');
  allowedOrigins.push(...envOrigins);
}

const corsOriginValidator = (origin, callback) => {
  if (!origin) return callback(null, true);
  if (allowedOrigins.includes(origin)) {
    return callback(null, true);
  }
  if (
    ['development', 'test'].includes(process.env.NODE_ENV) &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return callback(null, true);
  }
  return callback(new Error('Not allowed by CORS'));
};

// Initialize Socket.io with CORS
const io = socketIo(server, {
  cors: {
    origin: corsOriginValidator,
    methods: ["GET", "POST"],
    credentials: true
  }
});

// Expose Socket.IO and NotificationService to route handlers
const notificationService = new NotificationService(io);
app.set('io', io);
app.set('notificationService', notificationService);

// Environment variables
const PORT = process.env.PORT || 5001;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/calmify';

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
}));

// General API rate limiting (no bypasses)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.API_RATE_LIMIT_MAX || '1000', 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests from this IP, please try again later.'
  }
});

// Dedicated rate limiting for AI chat endpoints
const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.AI_RATE_LIMIT_MAX || '60', 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many AI chat requests, please slow down.'
  }
});

app.use(cors({
  origin: corsOriginValidator,
  credentials: true,
  exposedHeaders: ['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset']
}));

let shuttingDown = false;
const isReady = () => !shuttingDown && mongoose.connection.readyState === 1;

app.get('/api/health', (req, res) => {
  const ready = isReady();
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    timestamp: new Date(),
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
  });
});

app.use('/api', limiter);
app.use('/api', (req, res, next) => {
  if (isReady()) return next();
  res.set('Retry-After', '5').status(503).json({ error: 'Database temporarily unavailable' });
});
app.use('/api/ai', aiLimiter);
app.use('/api/chatbot', aiLimiter);

// Body parsing & NoSQL injection sanitization middleware
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(mongoSanitize());

const connectDB = async () => {
  await mongoose.connect(MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000
  });
};

const connectWithRetry = async () => {
  for (let delay = 1000; !shuttingDown; delay = Math.min(delay * 2, 15000)) {
    try {
      await connectDB();
      console.log('MongoDB connected');
      return;
    } catch (error) {
      console.error('MongoDB connection failed, retrying:', error.name);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
};

// MongoDB connection event handlers
mongoose.connection.on('connected', () => {
  // Connection established
});

mongoose.connection.on('error', (err) => {
  console.error('❌ MongoDB connection error:', err);
});

mongoose.connection.on('disconnected', () => {
  // Connection lost
});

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

// Socket.io authentication middleware
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    
    if (!token || typeof token !== 'string') {
      return next(new Error('Authentication error: No token provided'));
    }

    const decoded = require('jsonwebtoken').verify(token, process.env.JWT_SECRET);
    if (decoded.type && decoded.type !== 'access') {
      return next(new Error('Authentication error: Invalid token type'));
    }

    const user = await User.findById(decoded.id).select('-password');
    
    if (!user || !user.isActive) {
      return next(new Error('Authentication error: Invalid user'));
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return next(new Error('Authentication error: Token revoked'));
    }

    socket.userId = user._id.toString();
    socket.user = user;
    next();
  } catch (error) {
    next(new Error('Authentication error: Invalid token'));
  }
});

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

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date(),
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development'
  });
});

// API routes
app.use('/api/auth', routes.auth);
app.use('/api/sessions', routes.sessions);
app.use('/api/messages', routes.messages);
app.use('/api/crisis', routes.crisis);
app.use('/api/ai', routes.ai);
app.use('/api/chatbot', routes.chatbot);
app.use('/api/urgent', routes.urgent);
app.use('/api/questionnaires', routes.questionnaires);
app.use('/api/responses', routes.responses);
app.use('/api/results', routes.results);
app.use('/api/assessment', routes.assessment);
app.use('/api/notes', routes.notes);
app.use('/api/admin', routes.admin);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Route not found',
    path: req.originalUrl
  });
});

// Global error handler
app.use((error, req, res, next) => {
  console.error('Global error handler:', error);
  
  res.status(error.status || 500).json({
    error: process.env.NODE_ENV === 'production' 
      ? 'Internal server error' 
      : error.message,
    ...(process.env.NODE_ENV === 'development' && { stack: error.stack })
  });
});

const gracefulShutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  io.close(async () => {
    try {
      await mongoose.disconnect();
      process.exit(0);
    } catch (error) {
      console.error('Shutdown failed:', error.name);
      process.exit(1);
    }
  });
};

if (require.main === module) {
  if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET ||
      process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('Configure distinct JWT_SECRET and JWT_REFRESH_SECRET values');
  }
  if (process.env.NODE_ENV === 'production' && !process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI must be configured in production');
  }
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
  server.on('error', error => {
    console.error('HTTP server failed:', error.code || error.name);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
    void connectWithRetry();
  });
}

module.exports = { app, server, io, connectDB };