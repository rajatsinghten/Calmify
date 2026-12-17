const { CrisisAlert, Message, User, Session } = require('../models');

// Crisis keywords with confidence weights
const CRISIS_KEYWORDS = {
  // Immediate danger - High confidence
  'suicide': 0.95,
  'kill myself': 0.95,
  'end my life': 0.95,
  'hurt myself': 0.90,
  'self harm': 0.90,
  'want to die': 0.90,
  'better off dead': 0.85,
  'ending it all': 0.85,
  'no point living': 0.80,
  
  // Self-harm indicators - Medium-High confidence
  'cutting myself': 0.85,
  'overdose': 0.80,
  'pills': 0.35,
  'razor': 0.70,
  'bleeding': 0.35,
  
  // Mental health crisis - Medium confidence
  'can\'t go on': 0.75,
  'give up': 0.40,
  'hopeless': 0.70,
  'worthless': 0.65,
  'nobody cares': 0.60,
  'hate myself': 0.65,
  'can\'t take it': 0.70,
  'too much pain': 0.65,
  
  // Emergency situations - High confidence
  'emergency': 0.80,
  'help me': 0.35,
  'urgent': 0.30,
  'crisis': 0.85,
  'scared': 0.30,
  'panic': 0.35,
  
  // Substance abuse crisis - Medium confidence
  'overdosed': 0.90,
  'too many pills': 0.85,
  'drinking too much': 0.60,
  'can\'t stop drinking': 0.70,
  'drug problem': 0.65
};

// Generic / ambiguous words that should not independently cross the crisis threshold
const GENERIC_SINGLE_INDICATORS = new Set([
  'scared',
  'help me',
  'give up',
  'urgent',
  'pills',
  'bleeding',
  'panic'
]);

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's'
};

const normalizeCrisisText = (rawText) => {
  const cleaned = rawText
    .normalize('NFKC')
    // Strip zero-width and invisible formatting characters
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
    // Normalize curly quotes/apostrophes
    .replace(/[\u2018\u2019\u201A\u201B]/g, '\'')
    .replace(/[\u201C\u201D]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  // Also create a de-leeted variant for obfuscated words (e.g. su1c1de, k1ll)
  const deLeeted = cleaned.replace(/[013457@$]/g, (ch) => LEET_MAP[ch] || ch);
  return { cleaned, deLeeted };
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildBoundaryRegex = (phrase) => {
  const parts = phrase.trim().split(/\s+/).map(escapeRegex);
  const joined = parts.join('[\\s\\-_]+');
  return new RegExp(`(?:^|[^a-z0-9'])${joined}(?:$|[^a-z0-9'])`, 'i');
};

const KEYWORD_MATCHERS = Object.entries(CRISIS_KEYWORDS).map(([keyword, confidence]) => ({
  keyword,
  confidence,
  regex: buildBoundaryRegex(keyword),
  isGeneric: GENERIC_SINGLE_INDICATORS.has(keyword)
}));

const CRISIS_PATTERNS = [
  { pattern: /(?:^|[^a-z0-9'])(kill|end|hurt)[\s\-_]+(myself|me)(?:$|[^a-z0-9'])/i, confidence: 0.90 },
  { pattern: /(?:^|[^a-z0-9'])(want|need|going)[\s\-_]+to[\s\-_]+die(?:$|[^a-z0-9'])/i, confidence: 0.85 },
  { pattern: /(?:^|[^a-z0-9'])(can't|cannot)[\s\-_]+(take|handle|deal)[\s\-_]+it(?:$|[^a-z0-9'])/i, confidence: 0.70 },
  { pattern: /(?:^|[^a-z0-9'])(thinking[\s\-_]+about|planning)[\s\-_]+(suicide|killing[\s\-_]+myself)(?:$|[^a-z0-9'])/i, confidence: 0.95 },
  { pattern: /(?:^|[^a-z0-9'])(nobody|no[\s\-_]+one)[\s\-_]+(cares|loves|understands)(?:$|[^a-z0-9'])/i, confidence: 0.60 }
];

const NON_CRISIS_RESULT = () => ({
  isCrisis: false,
  confidence: 0,
  keywords: [],
  severity: 'low'
});

// Determine severity level based on confidence
const getSeverityLevel = (confidence) => {
  if (confidence >= 0.9) return 'critical';
  if (confidence >= 0.75) return 'high';
  if (confidence >= 0.6) return 'medium';
  return 'low';
};

// Analyze message content for crisis indicators
const analyzeMessageForCrisis = (messageText) => {
  if (typeof messageText !== 'string') {
    return NON_CRISIS_RESULT();
  }

  const { cleaned, deLeeted } = normalizeCrisisText(messageText);
  if (!cleaned) {
    return NON_CRISIS_RESULT();
  }

  const foundKeywords = [];
  const seenKeywords = new Set();
  let maxConfidence = 0;
  let totalConfidence = 0;
  let keywordCount = 0;
  let hasStrongIndicator = false;

  // Word-boundary keyword matching against normalized and de-leeted text
  for (const { keyword, confidence, regex, isGeneric } of KEYWORD_MATCHERS) {
    if (regex.test(cleaned) || regex.test(deLeeted)) {
      seenKeywords.add(keyword);
      foundKeywords.push({ keyword, confidence });
      maxConfidence = Math.max(maxConfidence, confidence);
      totalConfidence += confidence;
      keywordCount++;
      if (!isGeneric && confidence >= 0.6) {
        hasStrongIndicator = true;
      }
    }
  }

  // Additional pattern matching for variations
  for (const { pattern, confidence } of CRISIS_PATTERNS) {
    if (pattern.test(cleaned) || pattern.test(deLeeted)) {
      if (!seenKeywords.has(pattern.source)) {
        foundKeywords.push({ keyword: pattern.source, confidence });
        maxConfidence = Math.max(maxConfidence, confidence);
        totalConfidence += confidence;
        keywordCount++;
        if (confidence >= 0.6) {
          hasStrongIndicator = true;
        }
      }
    }
  }

  if (keywordCount === 0) {
    return NON_CRISIS_RESULT();
  }

  // Prevent single generic indicators from crossing the crisis threshold alone
  let finalConfidence;
  if (keywordCount === 1 && !hasStrongIndicator) {
    finalConfidence = Math.min(maxConfidence, 0.45);
  } else if (keywordCount === 1) {
    finalConfidence = Math.min(maxConfidence, 1.0);
  } else {
    finalConfidence = Math.min(maxConfidence + (totalConfidence * 0.25), 1.0);
  }

  return {
    isCrisis: finalConfidence >= 0.5,
    confidence: Math.round(finalConfidence * 1000) / 1000,
    keywords: foundKeywords,
    severity: getSeverityLevel(finalConfidence)
  };
};

// Mask user PII when anonymous mode is enabled
const maskUserForNotification = (user) => {
  if (!user) return null;
  if (typeof user !== 'object' || !user._id) {
    return user;
  }
  if (user.preferences?.anonymousMode) {
    return {
      _id: user._id,
      anonymousId: user.anonymousId || `anon_${user._id}`,
      preferences: { anonymousMode: true }
    };
  }
  return {
    _id: user._id,
    username: user.username,
    anonymousId: user.anonymousId
  };
};

// Create crisis alert
const createCrisisAlert = async (messageId, userId, sessionId, analysis) => {
  try {
    const alert = new CrisisAlert({
      user: userId,
      session: sessionId || undefined,
      message: messageId || undefined,
      type: 'keyword-detection',
      severity: analysis.severity,
      triggerContent: {
        keywords: (analysis.keywords || []).map(k => k.keyword),
        confidence: analysis.confidence
      }
    });

    await alert.save();
    
    // Populate user data for notification
    await alert.populate('user', 'username email profile preferences anonymousId');
    
    return alert;
  } catch (error) {
    console.error('Error creating crisis alert:', error.message);
    throw error;
  }
};

// Notify available counselors
const notifyCounselors = async (alert, io = null) => {
  try {
    const availableCounselors = await User.find({
      role: { $in: ['counselor', 'admin'] },
      isActive: true,
      isOnline: true
    }).select('_id role');

    console.log(`Notifying ${availableCounselors.length} available counselors about crisis alert ${alert._id}`);

    if (io && typeof io.to === 'function') {
      const safeAlertPayload = {
        alert: {
          _id: alert._id,
          severity: alert.severity,
          type: alert.type,
          user: maskUserForNotification(alert.user),
          session: alert.session || null,
          confidence: alert.triggerContent?.confidence,
          createdAt: alert.createdAt
        },
        timestamp: new Date()
      };

      for (const counselor of availableCounselors) {
        io.to(`user_${counselor._id}`).emit('crisis-alert', safeAlertPayload);
      }
    }

    // Store notification metadata
    alert.metadata = alert.metadata || {};
    alert.metadata.counselorsNotified = availableCounselors.length;
    alert.metadata.notifiedAt = new Date();
    if (typeof alert.save === 'function') {
      await alert.save();
    }
  } catch (error) {
    console.error('Error notifying counselors:', error.message);
  }
};

// Send emergency notifications
const sendEmergencyNotifications = async (alert, io = null) => {
  try {
    if (!alert) return;

    const userId = alert.user?._id || alert.user;
    const sessionId = alert.session?._id || alert.session;

    // Log redacted metadata only (no raw keywords or usernames)
    console.log('🚨 CRISIS ALERT TRIGGERED:', {
      alertId: alert._id,
      userId,
      severity: alert.severity,
      confidence: alert.triggerContent?.confidence || 0,
      keywordCount: alert.triggerContent?.keywords?.length || 0,
      timestamp: new Date()
    });

    // Create a canonical system message in the session if linked to a session
    if (sessionId && userId) {
      const systemMessage = new Message({
        sessionId,
        senderId: userId,
        message: 'Crisis alert triggered. A counselor has been automatically notified and will reach out soon. If this is an immediate emergency, please contact emergency services at 911 or the crisis hotline at 988.',
        senderRole: 'system',
        messageType: 'system',
        metadata: {
          urgencyLevel: 'critical'
        }
      });

      await systemMessage.save();
    }

    // Notify all available counselors
    await notifyCounselors(alert, io);

    // Broadcast real-time alert to crisis_responders room if io is provided
    if (io && typeof io.to === 'function') {
      io.to('crisis_responders').emit('crisis-alert', {
        alert: {
          _id: alert._id,
          severity: alert.severity,
          type: alert.type,
          user: maskUserForNotification(alert.user),
          session: sessionId || null,
          confidence: alert.triggerContent?.confidence,
          createdAt: alert.createdAt
        },
        urgency: alert.severity === 'critical' ? 'immediate' : 'high',
        timestamp: new Date()
      });
    }
  } catch (error) {
    console.error('Error sending emergency notifications:', error.message);
  }
};

// Create critical counselor session request using proper API
const createCriticalCounselorRequest = async (alert) => {
  try {
    const userId = alert.user?._id || alert.user;
    console.log('🔍 Creating critical counselor request for alert:', {
      alertId: alert._id,
      userId: userId || null
    });

    if (!userId) {
      console.error('❌ No user ID found in alert:', alert._id);
      throw new Error('User ID not found in crisis alert');
    }

    const keywords = alert.triggerContent?.keywords || [];
    const confidence = alert.triggerContent?.confidence || 0;

    // Check if user already has an active session with a counselor
    const existingSession = await Session.findOne({
      patientId: userId,
      status: { $in: ['active', 'waiting', 'escalated'] },
      helperType: 'counselor'
    });

    if (existingSession) {
      console.log(`User ${userId} already has active counselor session ${existingSession._id}`);
      
      // If existing session is not critical, escalate it
      if (existingSession.severity !== 'critical') {
        await existingSession.escalateSession('critical', 'Automatic crisis escalation triggered');
        console.log(`✅ Escalated existing session ${existingSession._id} to critical`);
      }
      
      return existingSession;
    }

    // Create new critical counselor session
    const crisisSession = new Session({
      patientId: userId,
      helperId: null, // Will be assigned when counselor accepts
      helperType: 'counselor',
      severity: 'critical',
      status: 'waiting',
      title: 'Critical - Crisis Support Needed',
      description: `Automatic crisis escalation triggered (${Math.round(confidence * 100)}% confidence). Immediate professional support requested.`,
      isPrivate: true,
      maxParticipants: 2,
      metadata: {
        escalationReason: 'Automatic crisis detection',
        emergencyContacted: false
      }
    });

    await crisisSession.save();
    await crisisSession.populate('patientId', 'username profile anonymousId preferences');

    console.log(`🚨 Created CRITICAL counselor session ${crisisSession._id} for user ${userId}`);
    
    // Update the crisis alert with session reference
    alert.metadata = alert.metadata || {};
    alert.metadata.counselorSessionCreated = true;
    alert.metadata.counselorSessionId = crisisSession._id;
    alert.metadata.crisisConfidence = confidence;
    alert.metadata.triggerKeywordsCount = keywords.length;
    await alert.save();

    return crisisSession;
  } catch (error) {
    console.error('❌ Error creating critical counselor request:', error.message);
    throw error;
  }
};

// Process message for crisis detection
const processMessageForCrisis = async (message) => {
  try {
    if (!message) {
      return { alert: null, analysis: NON_CRISIS_RESULT() };
    }

    const messageText = typeof message.message === 'string'
      ? message.message
      : message.content?.text;

    const analysis = analyzeMessageForCrisis(messageText);
    
    if (analysis.isCrisis) {
      const keywordStrings = analysis.keywords.map(k => k.keyword);

      // Update canonical message crisisDetection fields
      message.metadata = message.metadata || {};
      message.metadata.urgencyLevel = analysis.severity;

      if (typeof message.flagForCrisis === 'function') {
        await message.flagForCrisis(analysis.severity, keywordStrings, analysis.confidence);
      } else {
        message.crisisDetection = {
          ...(message.crisisDetection || {}),
          isCrisis: true,
          flagged: true,
          confidence: analysis.confidence,
          keywords: keywordStrings,
          severity: analysis.severity
        };
        if (typeof message.save === 'function') {
          await message.save();
        }
      }

      const senderId = message.senderId?._id || message.senderId || message.sender?._id || message.sender;
      const sessionId = message.sessionId?._id || message.sessionId || message.session?._id || message.session;

      // Create crisis alert
      const alert = await createCrisisAlert(
        message._id,
        senderId,
        sessionId,
        analysis
      );

      // Send notifications for high severity alerts
      if (analysis.severity === 'critical' || analysis.severity === 'high') {
        await sendEmergencyNotifications(alert);
      }

      return { alert, analysis };
    }

    return { alert: null, analysis };
  } catch (error) {
    console.error('Error processing message for crisis:', error.message);
    throw error;
  }
};

// Get crisis statistics for admin dashboard
const getCrisisStatistics = async (timeframe = '24h') => {
  try {
    const timeMap = {
      '1h': 1,
      '24h': 24,
      '7d': 24 * 7,
      '30d': 24 * 30
    };

    const hours = timeMap[timeframe] || 24;
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const stats = await CrisisAlert.aggregate([
      {
        $match: {
          createdAt: { $gte: since }
        }
      },
      {
        $group: {
          _id: '$severity',
          count: { $sum: 1 }
        }
      }
    ]);

    const totalAlerts = await CrisisAlert.countDocuments({
      createdAt: { $gte: since }
    });

    const resolvedAlerts = await CrisisAlert.countDocuments({
      createdAt: { $gte: since },
      status: 'resolved'
    });

    return {
      totalAlerts,
      resolvedAlerts,
      pendingAlerts: totalAlerts - resolvedAlerts,
      severityBreakdown: stats,
      timeframe
    };
  } catch (error) {
    console.error('Error getting crisis statistics:', error.message);
    throw error;
  }
};

module.exports = {
  analyzeMessageForCrisis,
  createCrisisAlert,
  processMessageForCrisis,
  sendEmergencyNotifications,
  createCriticalCounselorRequest,
  notifyCounselors,
  getCrisisStatistics,
  CRISIS_KEYWORDS
};