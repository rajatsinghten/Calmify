const express = require('express');
const mongoose = require('mongoose');
const { CrisisAlert, User, Session } = require('../models');
const { auth, validation } = require('../utils');
const crisisDetection = require('../utils/crisisDetection');

const router = express.Router();

const VALID_STATUSES = ['pending', 'acknowledged', 'in-progress', 'resolved', 'false-positive', 'all'];
const VALID_SEVERITIES = ['low', 'medium', 'high', 'critical'];
const VALID_ACTIONS = ['contacted-user', 'contacted-emergency', 'escalated', 'counseling-session', 'no-action'];
const VALID_TIMEFRAMES = ['1h', '24h', '7d', '30d'];
const SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };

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

const sanitizeAlertResponse = (alertDoc) => {
  if (!alertDoc) return alertDoc;
  const obj = typeof alertDoc.toObject === 'function' ? alertDoc.toObject() : { ...alertDoc };
  if (obj.user && typeof obj.user === 'object') {
    obj.user = sanitizeUserIfAnonymous(obj.user);
  }
  return obj;
};

// Get all crisis alerts (counselor/admin only)
router.get('/',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const { status, severity } = req.query;

      if (status !== undefined) {
        if (typeof status !== 'string' || !VALID_STATUSES.includes(status)) {
          return res.status(400).json({ error: 'Invalid status filter' });
        }
      }

      if (severity !== undefined) {
        if (typeof severity !== 'string' || (severity !== 'all' && !VALID_SEVERITIES.includes(severity))) {
          return res.status(400).json({ error: 'Invalid severity filter' });
        }
      }

      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
      const skip = (page - 1) * limit;

      const query = {};
      if (status && status !== 'all') {
        query.status = status;
      }
      if (severity && severity !== 'all') {
        query.severity = severity;
      }

      const [alerts, total] = await Promise.all([
        CrisisAlert.find(query)
          .populate('user', 'username email profile preferences anonymousId')
          .populate('session', 'title helperType status severity')
          .populate('assignedTo', 'username profile')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),
        CrisisAlert.countDocuments(query)
      ]);

      res.json({
        alerts: alerts.map(sanitizeAlertResponse),
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit)
        }
      });
    } catch (error) {
      console.error('Get crisis alerts error:', error.message);
      return sendServerError(res, 'Failed to get crisis alerts', error);
    }
  }
);

// Get crisis statistics
router.get('/stats/overview',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const timeframe = req.query.timeframe || '24h';
      if (typeof timeframe !== 'string' || !VALID_TIMEFRAMES.includes(timeframe)) {
        return res.status(400).json({ error: 'Invalid timeframe parameter' });
      }

      const stats = await crisisDetection.getCrisisStatistics(timeframe);

      res.json({
        statistics: stats
      });
    } catch (error) {
      console.error('Get crisis stats error:', error.message);
      return sendServerError(res, 'Failed to get crisis statistics', error);
    }
  }
);

// Get crisis alert details
router.get('/:alertId',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('alertId'),
  async (req, res) => {
    try {
      const alert = await CrisisAlert.findById(req.params.alertId)
        .populate('user', 'username email profile preferences anonymousId')
        .populate('session', 'title helperType status severity patientId helperId')
        .populate('message', 'message senderId senderRole createdAt')
        .populate('assignedTo', 'username profile')
        .populate('response.respondedBy', 'username profile');

      if (!alert) {
        return res.status(404).json({
          error: 'Crisis alert not found'
        });
      }

      res.json({
        alert: sanitizeAlertResponse(alert)
      });
    } catch (error) {
      console.error('Get crisis alert error:', error.message);
      return sendServerError(res, 'Failed to get crisis alert', error);
    }
  }
);

// Acknowledge crisis alert
router.post('/:alertId/acknowledge',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('alertId'),
  async (req, res) => {
    try {
      const existing = await CrisisAlert.findById(req.params.alertId).select('status');
      if (!existing) {
        return res.status(404).json({
          error: 'Crisis alert not found'
        });
      }

      const alert = await CrisisAlert.findOneAndUpdate(
        { _id: req.params.alertId, status: 'pending' },
        { $set: { status: 'acknowledged', assignedTo: req.user._id } },
        { new: true }
      ).populate('user', 'username email profile preferences anonymousId');

      if (!alert) {
        return res.status(400).json({
          error: 'Alert has already been acknowledged or resolved'
        });
      }

      res.json({
        message: 'Crisis alert acknowledged',
        alert: sanitizeAlertResponse(alert)
      });
    } catch (error) {
      console.error('Acknowledge alert error:', error.message);
      return sendServerError(res, 'Failed to acknowledge alert', error);
    }
  }
);

// Resolve crisis alert
router.post('/:alertId/resolve',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('alertId'),
  async (req, res) => {
    try {
      const { action, notes, followUpRequired, followUpDate } = req.body;

      if (!action || typeof action !== 'string' || !VALID_ACTIONS.includes(action)) {
        return res.status(400).json({
          error: `Valid action is required (${VALID_ACTIONS.join(', ')})`
        });
      }

      if (notes !== undefined && (typeof notes !== 'string' || notes.length > 1000)) {
        return res.status(400).json({
          error: 'Notes must be a string of at most 1000 characters'
        });
      }

      let parsedFollowUpDate = null;
      if (followUpDate !== undefined && followUpDate !== null) {
        if (typeof followUpDate !== 'string' || Number.isNaN(Date.parse(followUpDate))) {
          return res.status(400).json({
            error: 'followUpDate must be a valid ISO-8601 date string'
          });
        }
        parsedFollowUpDate = new Date(followUpDate);
      }

      const alert = await CrisisAlert.findById(req.params.alertId);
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
          error: 'Only the assigned counselor or an admin can resolve this alert'
        });
      }

      await alert.resolve(req.user._id, action, notes, {
        followUpRequired: Boolean(followUpRequired && parsedFollowUpDate),
        followUpDate: parsedFollowUpDate
      });

      await alert.populate('user', 'username email profile preferences anonymousId');

      res.json({
        message: 'Crisis alert resolved',
        alert: sanitizeAlertResponse(alert)
      });
    } catch (error) {
      console.error('Resolve alert error:', error.message);
      return sendServerError(res, 'Failed to resolve alert', error);
    }
  }
);

// Escalate crisis alert
router.post('/:alertId/escalate',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('alertId'),
  async (req, res) => {
    try {
      const { newSeverity, reason } = req.body;

      if (!newSeverity || typeof newSeverity !== 'string' || !VALID_SEVERITIES.includes(newSeverity)) {
        return res.status(400).json({
          error: `Valid newSeverity is required (${VALID_SEVERITIES.join(', ')})`
        });
      }

      if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) {
        return res.status(400).json({
          error: 'Reason must be a string of at most 500 characters'
        });
      }

      const alert = await CrisisAlert.findById(req.params.alertId);
      if (!alert) {
        return res.status(404).json({
          error: 'Crisis alert not found'
        });
      }

      if (alert.status === 'resolved' || alert.status === 'false-positive') {
        return res.status(400).json({
          error: `Cannot escalate an alert with status '${alert.status}'`
        });
      }

      if (
        req.user.role !== 'admin' &&
        SEVERITY_RANK[newSeverity] <= SEVERITY_RANK[alert.severity]
      ) {
        return res.status(400).json({
          error: `Escalation must increase severity above '${alert.severity}'`
        });
      }

      await alert.escalate(newSeverity, reason || '', req.user._id);

      if (reason) {
        alert.response = alert.response || {};
        const noteLine = `Escalated by ${req.user.username}: ${reason}`;
        const combined = alert.response.notes ? `${alert.response.notes}\n${noteLine}` : noteLine;
        alert.response.notes = combined.slice(0, 1000);
        await alert.save();
      }

      await alert.populate('user', 'username email profile preferences anonymousId');

      if (newSeverity === 'critical') {
        const io = req.app?.get ? req.app.get('io') : null;
        await crisisDetection.sendEmergencyNotifications(alert, io);
      }

      res.json({
        message: 'Crisis alert escalated',
        alert: sanitizeAlertResponse(alert)
      });
    } catch (error) {
      console.error('Escalate alert error:', error.message);
      return sendServerError(res, 'Failed to escalate alert', error);
    }
  }
);

// Create manual crisis alert
router.post('/create',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validate(validation.validateCrisisAlert),
  async (req, res) => {
    try {
      const { userId, sessionId, type, severity, description, triggerContent } = req.body;

      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ error: 'Valid userId is required' });
      }

      const targetUser = await User.findById(userId).select('_id isActive');
      if (!targetUser) {
        return res.status(404).json({ error: 'Target user not found' });
      }

      if (sessionId !== undefined && sessionId !== null) {
        if (!mongoose.Types.ObjectId.isValid(sessionId)) {
          return res.status(400).json({ error: 'Invalid sessionId' });
        }
        const sessionExists = await Session.exists({ _id: sessionId });
        if (!sessionExists) {
          return res.status(404).json({ error: 'Session not found' });
        }
      }

      const textContent = description || triggerContent?.text;
      if (!textContent || typeof textContent !== 'string' || !textContent.trim()) {
        return res.status(400).json({ error: 'Alert description is required' });
      }

      const alert = new CrisisAlert({
        user: userId,
        session: sessionId || undefined,
        type: type || 'counselor-escalation',
        severity,
        triggerContent: {
          text: textContent.trim()
        },
        assignedTo: req.user._id
      });

      await alert.save();
      await alert.populate('user', 'username email profile preferences anonymousId');

      if (severity === 'critical' || severity === 'high') {
        const io = req.app?.get ? req.app.get('io') : null;
        await crisisDetection.sendEmergencyNotifications(alert, io);
      }

      res.status(201).json({
        message: 'Crisis alert created',
        alert: sanitizeAlertResponse(alert)
      });
    } catch (error) {
      console.error('Create manual alert error:', error.message);
      return sendServerError(res, 'Failed to create crisis alert', error);
    }
  }
);

// Test crisis detection (admin only)
router.post('/test-detection',
  auth.authenticateToken,
  auth.requireAdmin,
  async (req, res) => {
    try {
      const { text } = req.body;

      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({
          error: 'Text is required for testing'
        });
      }

      const analysis = crisisDetection.analyzeMessageForCrisis(text);

      res.json({
        analysis,
        message: 'Crisis detection test completed'
      });
    } catch (error) {
      console.error('Test crisis detection error:', error.message);
      return sendServerError(res, 'Failed to test crisis detection', error);
    }
  }
);

module.exports = router;