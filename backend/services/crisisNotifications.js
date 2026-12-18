const { User } = require('../models');
const { messaging } = require('../infrastructure/repositories/messaging');
const { safety } = require('../infrastructure/repositories/safety');
const { enqueue } = require('../infrastructure/events/outbox');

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

// Notify available counselors
const notifyCounselors = async (alert, io = null, options = {}) => {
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
        deliveryId: options.deliveryId || null,
        timestamp: new Date()
      };

      for (const counselor of availableCounselors) {
        await io.to(`user_${counselor._id}`).emit('crisis-alert', safeAlertPayload);
      }
    }

    await safety.patchAlert(String(alert._id), {
      'metadata.counselorNotificationAttempts': io ? availableCounselors.length : 0
    });
  } catch (error) {
    console.error('Error notifying counselors:', error.message);
    if (options.throwOnError) throw error;
  }
};

// Send emergency notifications
const sendEmergencyNotifications = async (alert, io = null, options = {}) => {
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

    const shouldEnqueue = process.env.CRISIS_NOTIFICATION_OUTBOX_ENABLED === 'true' && !options.skipOutbox;
    if (shouldEnqueue) {
      await enqueue({
        type: 'crisis.notification.requested',
        dedupeKey: `crisis-notification:${alert._id}`,
        payload: { alertId: String(alert._id) }
      });
    }

    // Create a canonical system message in the session if linked to a session
    if (sessionId && userId && !options.skipSystemMessage) {
      await messaging.createMessage({
        sessionId,
        senderId: userId,
        message: 'Crisis alert triggered. Support resources are available. If this is an immediate emergency, please contact emergency services at 911 or the crisis hotline at 988.',
        senderRole: 'system',
        messageType: 'system',
        metadata: {
          urgencyLevel: 'critical'
        }
      });
    }

    if (shouldEnqueue) return true;

    // Notify all available counselors
    await notifyCounselors(alert, io, options);

    // Broadcast real-time alert to crisis_responders room if io is provided
    if (io && typeof io.to === 'function') {
      await io.to('crisis_responders').emit('crisis-alert', {
        alert: {
          _id: alert._id,
          severity: alert.severity,
          type: alert.type,
          user: maskUserForNotification(alert.user),
          session: sessionId || null,
          confidence: alert.triggerContent?.confidence,
          createdAt: alert.createdAt
        },
        deliveryId: options.deliveryId || null,
        urgency: alert.severity === 'critical' ? 'immediate' : 'high',
        timestamp: new Date()
      });
    }
  } catch (error) {
    console.error('Error sending emergency notifications:', error.message);
    if (options.throwOnError) throw error;
  }
};

module.exports = { notifyCounselors, sendEmergencyNotifications };
