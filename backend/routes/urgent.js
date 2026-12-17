const express = require('express');
const mongoose = require('mongoose');
const { CrisisAlert, User, Session, Message } = require('../models');
const { auth } = require('../utils');
const crisisDetection = require('../utils/crisisDetection');

const router = express.Router();

const SESSION_SEVERITIES = ['mild', 'moderate', 'severe', 'critical'];
const SESSION_SEVERITY_RANK = { mild: 1, moderate: 2, severe: 3, critical: 4 };
const ALERT_SEVERITIES = ['low', 'medium', 'high', 'critical'];
const ALERT_SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const HELPER_TYPES = ['chatbot', 'peer', 'counselor'];
const HELPER_TYPE_RANK = { chatbot: 1, peer: 2, counselor: 3 };
const VALID_RESPONSE_ACTIONS = ['contacted-user', 'contacted-emergency', 'escalated', 'counseling-session', 'no-action'];
const ALERT_COOLDOWN_MS = 60 * 1000;

const isDev = () => process.env.NODE_ENV === 'development';

const sendServerError = (res, message, error) => {
  const payload = { error: message };
  if (isDev() && error) {
    payload.details = error.message;
  }
  return res.status(500).json(payload);
};

const sanitizeUserIfAnonymous = (userObj) => {
  if (!userObj || typeof userObj !== 'object') return userObj;
  if (userObj.preferences?.anonymousMode) {
    return {
      _id: userObj._id,
      anonymousId: userObj.anonymousId || `anon_${userObj._id}`,
      preferences: { anonymousMode: true }
    };
  }
  return userObj;
};

// Escalate a session to higher priority or different helper type
router.post('/escalate',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { sessionId, newSeverity, reason, targetHelperType, notes, requestedCounselorId } = req.body;

      if (!sessionId || !newSeverity || !reason) {
        return res.status(400).json({
          error: 'Session ID, new severity, and reason are required'
        });
      }

      if (!mongoose.Types.ObjectId.isValid(sessionId)) {
        return res.status(400).json({ error: 'Invalid session ID' });
      }

      if (typeof newSeverity !== 'string' || !SESSION_SEVERITIES.includes(newSeverity)) {
        return res.status(400).json({
          error: `Invalid newSeverity. Must be one of: ${SESSION_SEVERITIES.join(', ')}`
        });
      }

      if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) {
        return res.status(400).json({
          error: 'Reason must be a non-empty string up to 500 characters'
        });
      }

      if (targetHelperType !== undefined && (typeof targetHelperType !== 'string' || !HELPER_TYPES.includes(targetHelperType))) {
        return res.status(400).json({
          error: `Invalid targetHelperType. Must be one of: ${HELPER_TYPES.join(', ')}`
        });
      }

      if (requestedCounselorId !== undefined && requestedCounselorId !== null && !mongoose.Types.ObjectId.isValid(requestedCounselorId)) {
        return res.status(400).json({ error: 'Invalid requestedCounselorId' });
      }

      // Find the session
      const session = await Session.findById(sessionId);
      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      // Verify user has access to escalate this session
      const isPatient = session.patientId.toString() === req.user._id.toString();
      const isHelper = session.helperId && session.helperId.toString() === req.user._id.toString();
      const isCounselorOrAdmin = req.user.role === 'counselor' || req.user.role === 'admin';
      
      if (!isPatient && !isHelper && !isCounselorOrAdmin) {
        return res.status(403).json({
          error: 'Not authorized to escalate this session'
        });
      }

      // Disallow escalating closed sessions
      if (session.status === 'closed') {
        return res.status(400).json({
          error: 'Cannot escalate a closed session'
        });
      }

      // Enforce monotonic severity escalation for non-counselor/non-admin callers
      if (!isCounselorOrAdmin) {
        const currentSevRank = SESSION_SEVERITY_RANK[session.severity] || 0;
        const targetSevRank = SESSION_SEVERITY_RANK[newSeverity] || 0;
        const currentHelperRank = HELPER_TYPE_RANK[session.helperType] || 0;
        const targetHelperRank = targetHelperType ? (HELPER_TYPE_RANK[targetHelperType] || 0) : currentHelperRank;

        if (targetSevRank < currentSevRank) {
          return res.status(400).json({
            error: `Cannot downgrade session severity from '${session.severity}' to '${newSeverity}'`
          });
        }
        if (targetHelperType && targetHelperRank < currentHelperRank) {
          return res.status(400).json({
            error: `Cannot downgrade helperType from '${session.helperType}' to '${targetHelperType}'`
          });
        }
        if (targetSevRank === currentSevRank && targetHelperRank <= currentHelperRank) {
          return res.status(400).json({
            error: 'Escalation must increase severity or helper tier'
          });
        }
      }

      // Store previous state
      const previousSeverity = session.severity;
      const previousHelperType = session.helperType;

      // Update session
      session.severity = newSeverity;
      if (targetHelperType) {
        session.helperType = targetHelperType;
      }
      session.status = 'escalated';

      session.metadata = session.metadata || {};
      session.metadata.escalationReason = reason.trim();

      const escalationEntry = {
        _id: new mongoose.Types.ObjectId(),
        escalatedBy: req.user._id,
        escalatedAt: new Date(),
        previousSeverity,
        newSeverity,
        previousHelperType,
        newHelperType: targetHelperType || session.helperType,
        reason: reason.trim(),
        notes: typeof notes === 'string' ? notes.trim() : undefined
      };

      if (!Array.isArray(session.metadata.escalationHistory)) {
        session.metadata.escalationHistory = [];
      }
      session.metadata.escalationHistory.push(escalationEntry);

      // Do not allow patients/peers to overwrite session.helperId directly via requestedCounselorId;
      // record valid counselor preference in metadata only
      let validRequestedCounselor = false;
      if (targetHelperType === 'counselor' && requestedCounselorId) {
        const counselor = await User.findById(requestedCounselorId).select('_id role isActive');
        if (counselor && counselor.role === 'counselor' && counselor.isActive) {
          session.metadata.requestedCounselorId = counselor._id;
          validRequestedCounselor = true;
        }
      }

      await session.save();

      // Create escalation message
      const escalationMessage = new Message({
        sessionId,
        senderId: req.user._id,
        message: `Session escalated: ${reason.trim()}. New severity: ${newSeverity}${targetHelperType ? `, Helper type: ${targetHelperType}` : ''}`,
        senderRole: req.user.role,
        messageType: 'escalation',
        metadata: {
          urgencyLevel: newSeverity === 'critical' ? 'critical' : newSeverity === 'severe' ? 'high' : 'medium'
        }
      });

      await escalationMessage.save();

      // Estimate response time based on canonical severity
      const estimatedResponseTime = newSeverity === 'critical' ? 120 : newSeverity === 'severe' ? 300 : 600;

      res.json({
        message: 'Session escalated successfully',
        escalation: {
          _id: escalationEntry._id,
          sessionId,
          escalatedBy: req.user._id,
          escalatedTo: targetHelperType || session.helperType,
          previousSeverity,
          newSeverity,
          reason: reason.trim(),
          createdAt: escalationEntry.escalatedAt,
          estimatedResponseTime,
          priority: newSeverity === 'critical' ? 1 : newSeverity === 'severe' ? 2 : 3
        },
        session: {
          _id: session._id,
          status: session.status,
          severity: session.severity,
          helperType: session.helperType,
          queuePosition: newSeverity === 'critical' ? 1 : null
        },
        notifications: {
          crisisTeamAlerted: newSeverity === 'critical',
          counselorRequested: validRequestedCounselor,
          counselorAssigned: Boolean(session.helperId),
          supervisorNotified: newSeverity === 'critical'
        }
      });
    } catch (error) {
      console.error('Session escalation error:', error.message);
      return sendServerError(res, 'Failed to escalate session', error);
    }
  }
);

// Trigger crisis alert to all available helpers
router.post('/alert',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const { sessionId, severity = 'critical', description, location } = req.body;

      if (typeof description !== 'string' || description.trim().length === 0 || description.trim().length > 2000) {
        return res.status(400).json({
          error: 'Crisis description must be a non-empty string up to 2000 characters'
        });
      }

      if (typeof severity !== 'string' || !ALERT_SEVERITIES.includes(severity)) {
        return res.status(400).json({
          error: `Invalid severity. Must be one of: ${ALERT_SEVERITIES.join(', ')}`
        });
      }

      // Verify session if provided
      let session = null;
      if (sessionId !== undefined && sessionId !== null) {
        if (!mongoose.Types.ObjectId.isValid(sessionId)) {
          return res.status(400).json({ error: 'Invalid session ID' });
        }

        session = await Session.findById(sessionId);
        if (!session) {
          return res.status(404).json({
            error: 'Session not found'
          });
        }

        // Verify user has access to session
        const isPatient = session.patientId.toString() === req.user._id.toString();
        const isHelper = session.helperId && session.helperId.toString() === req.user._id.toString();

        if (!isPatient && !isHelper) {
          return res.status(403).json({
            error: 'Not authorized to create alert for this session'
          });
        }

        // Disallow reopening closed sessions
        if (session.status === 'closed') {
          return res.status(400).json({
            error: 'Cannot trigger alert or escalate a closed session'
          });
        }
      }

      // Per-user cooldown / active-alert deduplication
      const cooldownSince = new Date(Date.now() - ALERT_COOLDOWN_MS);
      const recentAlertQuery = {
        user: req.user._id,
        status: { $in: ['pending', 'acknowledged', 'in-progress'] },
        createdAt: { $gte: cooldownSince }
      };
      if (sessionId) {
        recentAlertQuery.session = sessionId;
      }

      const existingRecentAlert = await CrisisAlert.findOne(recentAlertQuery).sort({ createdAt: -1 });
      if (existingRecentAlert) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((ALERT_COOLDOWN_MS - (Date.now() - existingRecentAlert.createdAt.getTime())) / 1000)
        );
        return res.status(429).json({
          error: 'A crisis alert was recently submitted. Responders have been notified.',
          alertId: existingRecentAlert._id,
          retryAfterSeconds
        });
      }

      // Create crisis alert
      const alert = new CrisisAlert({
        user: req.user._id,
        session: sessionId || null,
        type: 'user-report',
        severity,
        triggerContent: {
          text: description.trim()
        },
        metadata: {
          userLocation: (location && typeof location === 'object') ? location : {},
          autoGenerated: false
        }
      });

      await alert.save();
      await alert.populate('user', 'username email profile anonymousId preferences');

      // Get all available crisis responders
      const availableResponders = await User.find({
        role: { $in: ['counselor', 'admin'] },
        isActive: true,
        isOnline: true
      }).select('_id role');

      // Send notifications to all available responders (including Socket.IO broadcast)
      const io = req.app?.get ? req.app.get('io') : null;
      await crisisDetection.sendEmergencyNotifications(alert, io);

      // If open session exists, escalate it
      if (session && session.status !== 'closed') {
        await session.escalateSession('critical', 'Crisis alert triggered by user');

        const systemMessage = new Message({
          sessionId,
          senderId: req.user._id,
          message: 'CRISIS ALERT: Emergency services have been notified. Help is on the way.',
          senderRole: 'system',
          messageType: 'escalation',
          metadata: {
            urgencyLevel: 'critical'
          }
        });

        await systemMessage.save();
      }

      res.status(201).json({
        message: 'Crisis alert sent successfully',
        alert: {
          _id: alert._id,
          severity: alert.severity,
          createdAt: alert.createdAt
        },
        respondersNotified: availableResponders.length,
        estimatedResponseTime: '1-3 minutes',
        emergencyContacts: {
          crisis: '988',
          emergency: '911',
          text: 'Text HOME to 741741'
        }
      });
    } catch (error) {
      console.error('Crisis alert error:', error.message);
      return sendServerError(res, 'Failed to send crisis alert', error);
    }
  }
);

// Get list of available crisis responders
router.get('/responders',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const showOffline = req.query.includeOffline === 'true';

      const query = {
        role: { $in: ['counselor', 'admin'] },
        isActive: true
      };

      if (!showOffline) {
        query.isOnline = true;
      }

      const responders = await User.find(query)
        .select('username profile role isOnline lastActive')
        .sort({ isOnline: -1, lastActive: -1 });

      // Get current crisis alert counts for each responder
      const respondersWithAlerts = await Promise.all(
        responders.map(async (responder) => {
          const assignedAlerts = await CrisisAlert.countDocuments({
            assignedTo: responder._id,
            status: { $in: ['pending', 'acknowledged', 'in-progress'] }
          });

          return {
            ...responder.toObject(),
            assignedAlerts,
            availability: assignedAlerts < 3 ? 'available' : 'busy'
          };
        })
      );

      res.json({
        responders: respondersWithAlerts,
        totalAvailable: respondersWithAlerts.filter(r => r.isOnline && r.availability === 'available').length,
        totalOnline: respondersWithAlerts.filter(r => r.isOnline).length
      });
    } catch (error) {
      console.error('Get responders error:', error.message);
      return sendServerError(res, 'Failed to get responders', error);
    }
  }
);

// Counselor/admin responding to crisis alert
router.post('/respond',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const { alertId, action, notes, contactEmergencyServices = false } = req.body;

      if (!alertId || !action) {
        return res.status(400).json({
          error: 'Alert ID and action are required'
        });
      }

      if (!mongoose.Types.ObjectId.isValid(alertId)) {
        return res.status(400).json({ error: 'Invalid alert ID' });
      }

      if (typeof action !== 'string' || !VALID_RESPONSE_ACTIONS.includes(action)) {
        return res.status(400).json({
          error: 'Invalid action specified'
        });
      }

      if (notes !== undefined && (typeof notes !== 'string' || notes.length > 1000)) {
        return res.status(400).json({
          error: 'Notes must be a string of at most 1000 characters'
        });
      }

      const alert = await CrisisAlert.findById(alertId)
        .populate('user', 'username profile anonymousId email preferences')
        .populate('session', 'status helperType helperId');

      if (!alert) {
        return res.status(404).json({
          error: 'Crisis alert not found'
        });
      }

      if (alert.status === 'resolved' || alert.status === 'false-positive') {
        return res.status(400).json({
          error: `Alert is already closed with status '${alert.status}'`
        });
      }

      if (
        alert.assignedTo &&
        alert.assignedTo.toString() !== req.user._id.toString() &&
        req.user.role !== 'admin'
      ) {
        return res.status(403).json({
          error: 'Alert is already assigned to another responder'
        });
      }

      // Acknowledge alert if pending
      if (alert.status === 'pending') {
        alert.assignedTo = req.user._id;
      }

      alert.response = alert.response || {};
      alert.response.respondedBy = req.user._id;
      alert.response.respondedAt = new Date();
      alert.response.action = action;
      if (notes !== undefined) {
        alert.response.notes = notes;
      }

      alert.metadata = alert.metadata || {};
      alert.metadata.emergencyServices = alert.metadata.emergencyServices || {};

      if (contactEmergencyServices) {
        alert.metadata.emergencyServices.contacted = true;
        alert.metadata.emergencyServices.contactedAt = new Date();
        alert.metadata.emergencyServices.serviceType = 'crisis-intervention';
      }

      // Set status based on action
      if (action === 'no-action') {
        alert.status = 'resolved';
      } else if (action === 'contacted-emergency') {
        alert.status = 'in-progress';
        alert.metadata.emergencyServices.contacted = true;
        alert.metadata.emergencyServices.contactedAt = new Date();
      } else {
        alert.status = 'in-progress';
      }

      await alert.save();

      // If there's an associated non-closed session, claim it atomically if unassigned
      if (alert.session) {
        const linkedSessionId = alert.session._id || alert.session;
        const session = await Session.findOneAndUpdate(
          { _id: linkedSessionId, status: { $ne: 'closed' }, helperId: null },
          {
            $set: {
              helperId: req.user._id,
              helperType: 'counselor',
              status: 'active',
              acceptedAt: new Date(),
              startedAt: new Date()
            }
          },
          { new: true }
        );

        const activeSession = session || await Session.findById(linkedSessionId);
        if (activeSession && activeSession.status !== 'closed') {
          const responseMessage = new Message({
            sessionId: linkedSessionId,
            senderId: req.user._id,
            message: `Crisis response initiated by ${req.user.username}. You are now receiving immediate support.`,
            senderRole: 'counselor',
            messageType: 'system',
            metadata: {
              urgencyLevel: 'critical'
            }
          });

          await responseMessage.save();
        }
      }

      res.json({
        message: 'Crisis response recorded successfully',
        alert: {
          _id: alert._id,
          status: alert.status,
          action: alert.response.action,
          respondedBy: req.user.username,
          respondedAt: alert.response.respondedAt
        },
        nextSteps: action === 'contacted-emergency'
          ? 'Emergency services have been contacted'
          : 'Continue monitoring the situation'
      });
    } catch (error) {
      console.error('Crisis response error:', error.message);
      return sendServerError(res, 'Failed to record crisis response', error);
    }
  }
);

// Get active crisis alerts (for responder dashboard)
router.get('/active',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const { assignedToMe = false, severity } = req.query;

      if (severity !== undefined && (typeof severity !== 'string' || !ALERT_SEVERITIES.includes(severity))) {
        return res.status(400).json({ error: 'Invalid severity filter' });
      }

      const query = {
        status: { $in: ['pending', 'acknowledged', 'in-progress'] }
      };

      if (assignedToMe === 'true') {
        query.assignedTo = req.user._id;
      }

      if (severity) {
        query.severity = severity;
      }

      const alerts = await CrisisAlert.find(query)
        .populate('user', 'username profile anonymousId preferences')
        .populate('session', 'status helperType')
        .populate('assignedTo', 'username profile')
        .sort({ createdAt: 1 });

      // Sort numerically by severity priority (critical > high > medium > low), then oldest first
      alerts.sort((a, b) => {
        const rankDiff = (ALERT_SEVERITY_RANK[b.severity] || 0) - (ALERT_SEVERITY_RANK[a.severity] || 0);
        if (rankDiff !== 0) return rankDiff;
        return new Date(a.createdAt) - new Date(b.createdAt);
      });

      const now = Date.now();
      const alertsWithTime = alerts.map(alert => {
        const obj = alert.toObject();
        if (obj.user && typeof obj.user === 'object') {
          obj.user = sanitizeUserIfAnonymous(obj.user);
        }
        return {
          ...obj,
          minutesSinceCreated: Math.round((now - new Date(alert.createdAt).getTime()) / (1000 * 60))
        };
      });

      res.json({
        alerts: alertsWithTime,
        totalActive: alertsWithTime.length,
        criticalCount: alertsWithTime.filter(a => a.severity === 'critical').length,
        assignedToUser: assignedToMe === 'true'
          ? alertsWithTime.filter(a => a.assignedTo && a.assignedTo._id.toString() === req.user._id.toString()).length
          : null
      });
    } catch (error) {
      console.error('Get active alerts error:', error.message);
      return sendServerError(res, 'Failed to get active alerts', error);
    }
  }
);

module.exports = router;