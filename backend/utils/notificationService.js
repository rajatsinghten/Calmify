/**
 * Real-time Notification System for Urgent Alerts
 * Handles crisis alerts, session notifications, and emergency communications
 */

const EventEmitter = require('events');
const CrisisAlert = require('../models/CrisisAlert');
const User = require('../models/User');
const Session = require('../models/Session');

class NotificationService extends EventEmitter {
  constructor(io) {
    super();
    this.io = io || null; // Socket.io instance
    this.activeNotifications = new Map();
    this.followUpTimers = new Map();
    this.notificationQueue = [];
    this.setupEventHandlers();
  }

  /**
   * Format a user's display identifier while respecting anonymousMode
   */
  getSafeUserDisplay(user) {
    if (!user || typeof user !== 'object') {
      return 'Anonymous User';
    }
    if (user.preferences?.anonymousMode) {
      return user.anonymousId || 'Anonymous User';
    }
    return user.username || user.anonymousId || 'Anonymous User';
  }

  /**
   * Setup event handlers for various notification types
   */
  setupEventHandlers() {
    // Crisis alert events
    this.on('crisis-alert', this.handleCrisisAlert.bind(this));
    this.on('crisis-resolved', this.handleCrisisResolved.bind(this));
    
    // Session events
    this.on('session-escalated', this.handleSessionEscalated.bind(this));
    this.on('session-matched', this.handleSessionMatched.bind(this));
    this.on('helper-unavailable', this.handleHelperUnavailable.bind(this));
    
    // User events
    this.on('user-status-change', this.handleUserStatusChange.bind(this));
    this.on('emergency-broadcast', this.handleEmergencyBroadcast.bind(this));
  }

  /**
   * Crisis Alert Notifications
   */
  async handleCrisisAlert(alertData) {
    try {
      if (!alertData || !alertData.alert) {
        return;
      }

      const { alert, priority = 'high', targetRoles = ['counselor', 'admin'] } = alertData;
      const alertUser = alert.user && typeof alert.user === 'object' ? alert.user : null;
      const alertUserId = alertUser?._id || alert.user || null;
      const userDisplay = this.getSafeUserDisplay(alertUser);

      console.log(`🚨 Processing crisis alert: ${alert._id} (${alert.severity})`);

      // Get target recipients
      const recipients = await this.getNotificationRecipients(targetRoles, {
        isOnline: priority === 'critical',
        isActive: true
      }) || [];

      const notification = {
        id: `crisis_${alert._id}`,
        type: 'crisis-alert',
        priority: priority,
        title: `Crisis Alert - ${(alert.severity || 'unknown').toUpperCase()}`,
        message: this.formatCrisisMessage(alert),
        data: {
          alertId: alert._id,
          userId: alertUserId,
          sessionId: alert.session,
          severity: alert.severity,
          confidence: alert.confidence,
          keywords: alert.triggerContent?.keywords || []
        },
        actions: [
          {
            id: 'respond',
            label: 'Respond Now',
            type: 'primary',
            action: 'join-crisis-session'
          },
          {
            id: 'view-details',
            label: 'View Details',
            type: 'secondary',
            action: 'view-crisis-alert'
          }
        ],
        timestamp: new Date(),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000) // 30 minutes
      };

      // Send notifications
      await this.sendNotification(notification, recipients);

      // For critical alerts, also send emergency broadcasts
      if (alert.severity === 'critical') {
        await this.sendEmergencyBroadcast({
          message: `CRITICAL: Immediate attention required for user ${userDisplay}`,
          sessionId: alert.session,
          alertId: alert._id
        });
      }

      // Store active notification
      this.activeNotifications.set(notification.id, {
        ...notification,
        recipients: recipients.filter(r => r && r._id).map(r => r._id)
      });

      // Schedule follow-up if no response
      this.scheduleFollowUp(notification.id, 5 * 60 * 1000); // 5 minutes

    } catch (error) {
      console.error('Error handling crisis alert:', error);
    }
  }

  /**
   * Format crisis alert message
   */
  formatCrisisMessage(alert) {
    const userDisplay = this.getSafeUserDisplay(alert?.user);
    const confidenceText = alert?.confidence ? ` (${Math.round(alert.confidence * 100)}% confidence)` : '';

    return `Crisis detected for ${userDisplay}${confidenceText}. Immediate attention may be required.`;
  }

  /**
   * Handle crisis resolved
   */
  async handleCrisisResolved(resolutionData) {
    try {
      if (!resolutionData || !resolutionData.alertId) {
        return;
      }

      const { alertId, resolvedBy, resolution } = resolutionData;
      const notificationId = `crisis_${alertId}`;

      this.clearFollowUpTimer(notificationId);
      const activeNotification = this.activeNotifications.get(notificationId);

      if (activeNotification) {
        const resolverDisplay = this.getSafeUserDisplay(resolvedBy);

        // Notify all recipients that crisis was resolved
        const updateNotification = {
          id: `crisis_resolved_${alertId}`,
          type: 'crisis-resolved',
          priority: 'medium',
          title: 'Crisis Alert Resolved',
          message: `Crisis alert has been resolved by ${resolverDisplay}`,
          data: {
            originalAlertId: alertId,
            resolvedBy: resolvedBy?._id || null,
            resolution: resolution
          },
          timestamp: new Date()
        };

        const recipientIds = Array.isArray(activeNotification.recipients) ? activeNotification.recipients : [];
        if (recipientIds.length > 0) {
          const recipients = await User.find({
            _id: { $in: recipientIds }
          });

          await this.sendNotification(updateNotification, recipients);
        }

        // Remove from active notifications
        this.activeNotifications.delete(notificationId);
      }
    } catch (error) {
      console.error('Error handling crisis resolved:', error);
    }
  }

  /**
   * Handle session escalation
   */
  async handleSessionEscalated(escalationData) {
    try {
      if (!escalationData || !escalationData.session) {
        return;
      }

      const { session, escalatedBy, newSeverity, reason } = escalationData;

      // Include counselors and admins for all escalations, including critical
      const targetRoles = ['counselor', 'admin'];

      const recipients = await this.getNotificationRecipients(targetRoles, {
        isActive: true
      }) || [];

      const actorDisplay = this.getSafeUserDisplay(escalatedBy);

      const notification = {
        id: `escalation_${session._id}`,
        type: 'session-escalated',
        priority: newSeverity === 'critical' ? 'high' : 'medium',
        title: `Session Escalated to ${(newSeverity || 'unknown').toUpperCase()}`,
        message: `Session escalated by ${actorDisplay}. Reason: ${reason || 'Escalated'}`,
        data: {
          sessionId: session._id,
          escalatedBy: escalatedBy?._id || null,
          newSeverity,
          reason,
          patientId: session.patientId
        },
        actions: [
          {
            id: 'takeover',
            label: 'Take Over Session',
            type: 'primary',
            action: 'takeover-session'
          },
          {
            id: 'support',
            label: 'Provide Support',
            type: 'secondary',
            action: 'support-session'
          }
        ],
        timestamp: new Date()
      };

      await this.sendNotification(notification, recipients);
    } catch (error) {
      console.error('Error handling session escalation:', error);
    }
  }

  /**
   * Handle session matched notification
   */
  async handleSessionMatched(matchData) {
    try {
      if (!matchData || !matchData.session) {
        return;
      }

      const { session, helper, patient, matchScore } = matchData;

      // Notify the helper
      if (helper) {
        const helperNotification = {
          id: `match_helper_${session._id}`,
          type: 'session-match',
          priority: 'high',
          title: 'New Session Assignment',
          message: `You've been matched with a patient for a ${session.helperType} session`,
          data: {
            sessionId: session._id,
            patientDisplay: this.getSafeUserDisplay(patient),
            severity: session.severity,
            matchScore,
            estimatedDuration: '45-60 minutes'
          },
          actions: [
            {
              id: 'accept',
              label: 'Accept Session',
              type: 'primary',
              action: 'accept-session'
            },
            {
              id: 'decline',
              label: 'Decline',
              type: 'secondary',
              action: 'decline-session'
            }
          ],
          timestamp: new Date(),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000) // 10 minutes to respond
        };

        await this.sendNotification(helperNotification, [helper]);
      }

      // Notify the patient
      if (patient) {
        const patientNotification = {
          id: `match_patient_${session._id}`,
          type: 'session-match',
          priority: 'medium',
          title: 'Helper Found',
          message: `A ${session.helperType} has been found for your session`,
          data: {
            sessionId: session._id,
            helperType: session.helperType,
            estimatedStartTime: 'within 5 minutes'
          },
          timestamp: new Date()
        };

        await this.sendNotification(patientNotification, [patient]);
      }

    } catch (error) {
      console.error('Error handling session match:', error);
    }
  }

  /**
   * Handle helper unavailable
   */
  async handleHelperUnavailable(unavailableData) {
    try {
      if (!unavailableData) {
        return;
      }

      const { sessionId, reason, patient } = unavailableData;

      // Notify patient about helper unavailability
      if (patient) {
        const notification = {
          id: `helper_unavailable_${sessionId}`,
          type: 'helper-unavailable',
          priority: 'medium',
          title: 'Finding New Helper',
          message: 'Your assigned helper is no longer available. We\'re finding you another helper.',
          data: {
            sessionId,
            reason,
            status: 'searching'
          },
          timestamp: new Date()
        };

        await this.sendNotification(notification, [patient]);
      }

      // Emit event to trigger re-matching
      this.emit('rematch-required', { sessionId, reason });

    } catch (error) {
      console.error('Error handling helper unavailable:', error);
    }
  }

  /**
   * Handle user status changes
   */
  async handleUserStatusChange(statusData) {
    try {
      if (!statusData || !statusData.userId) {
        return;
      }

      const { userId, newStatus, previousStatus } = statusData;
      const normalizedUserId = userId.toString();

      // If user goes offline during active sessions
      if (previousStatus === 'online' && newStatus === 'offline') {
        const activeSessions = await Session.find({
          $or: [
            { patientId: userId },
            { helperId: userId }
          ],
          status: { $in: ['active', 'waiting'] }
        }).populate('patientId helperId', 'username anonymousId role preferences');

        for (const session of activeSessions) {
          const isHelper = !!(session.helperId && session.helperId._id && session.helperId._id.toString() === normalizedUserId);
          const otherParticipant = isHelper ? session.patientId : session.helperId;

          if (otherParticipant) {
            const notification = {
              id: `participant_offline_${session._id}`,
              type: 'participant-offline',
              priority: 'medium',
              title: `${isHelper ? 'Helper' : 'Patient'} Disconnected`,
              message: `The ${isHelper ? 'helper' : 'patient'} has gone offline. They may return shortly.`,
              data: {
                sessionId: session._id,
                participantRole: isHelper ? 'helper' : 'patient'
              },
              timestamp: new Date()
            };

            await this.sendNotification(notification, [otherParticipant]);
          }
        }
      }
    } catch (error) {
      console.error('Error handling user status change:', error);
    }
  }

  /**
   * Handle emergency broadcast
   */
  async handleEmergencyBroadcast(broadcastData) {
    try {
      if (!broadcastData) {
        return;
      }

      const { message, targetRoles = ['counselor', 'admin'], priority = 'critical' } = broadcastData;

      const recipients = await this.getNotificationRecipients(targetRoles, {
        isActive: true
      }) || [];

      const notification = {
        id: `emergency_${Date.now()}`,
        type: 'emergency-broadcast',
        priority: priority,
        title: 'Emergency Alert',
        message: message,
        data: broadcastData,
        timestamp: new Date(),
        requiresAcknowledgment: true
      };

      await this.sendNotification(notification, recipients);

      // Also send to crisis responders room via Socket.io
      if (this.io) {
        this.io.to('crisis_responders').emit('emergency-broadcast', notification);
      }

    } catch (error) {
      console.error('Error handling emergency broadcast:', error);
    }
  }

  /**
   * Send notification to recipients
   */
  async sendNotification(notification, recipients) {
    try {
      if (!notification || !Array.isArray(recipients) || recipients.length === 0) {
        return;
      }

      const validRecipients = recipients.filter(r => r && r._id);
      if (validRecipients.length === 0) {
        return;
      }

      const recipientIds = validRecipients.map(r => r._id.toString());

      // Send via Socket.io to online users
      if (this.io) {
        recipientIds.forEach(userId => {
          this.io.to(`user_${userId}`).emit('notification', notification);
        });
      }

      // Store notification in database for offline users
      await this.storeNotification(notification, recipientIds);

      // Send push notifications for high priority alerts
      if (notification.priority === 'high' || notification.priority === 'critical') {
        await this.sendPushNotifications(notification, validRecipients);
      }

      console.log(`📢 Notification sent to ${validRecipients.length} recipients: ${notification.title}`);

    } catch (error) {
      console.error('Error sending notification:', error);
    }
  }

  /**
   * Get notification recipients based on criteria
   */
  async getNotificationRecipients(targetRoles, additionalCriteria = {}) {
    try {
      const criteria = {
        role: { $in: targetRoles },
        isActive: true,
        ...additionalCriteria
      };

      return await User.find(criteria)
        .select('_id username email role preferences isOnline')
        .lean();
    } catch (error) {
      console.error('Error getting notification recipients:', error);
      return [];
    }
  }

  /**
   * Store notification in database
   */
  async storeNotification(notification, recipientIds) {
    try {
      // In production, implement a Notification model to store notifications
      // For now, log the notification
      console.log('Storing notification:', {
        id: notification.id,
        type: notification.type,
        recipients: recipientIds.length,
        timestamp: notification.timestamp
      });
    } catch (error) {
      console.error('Error storing notification:', error);
    }
  }

  /**
   * Send push notifications (placeholder for production implementation)
   */
  async sendPushNotifications(notification, recipients) {
    try {
      // In production, integrate with push notification services like:
      // - Firebase Cloud Messaging (FCM)
      // - Apple Push Notification Service (APNs)
      // - Web Push API
      
      console.log(`📱 Would send push notification to ${recipients.length} devices: ${notification.title}`);
      
      // Example implementation structure:
      /*
      const pushPromises = recipients.map(recipient => {
        if (recipient.preferences?.pushNotifications) {
          return sendPushToDevice(recipient.deviceToken, {
            title: notification.title,
            body: notification.message,
            data: notification.data
          });
        }
      });
      
      await Promise.allSettled(pushPromises);
      */
    } catch (error) {
      console.error('Error sending push notifications:', error);
    }
  }

  /**
   * Clear a scheduled follow-up timer
   */
  clearFollowUpTimer(notificationId) {
    const existingTimer = this.followUpTimers.get(notificationId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.followUpTimers.delete(notificationId);
    }
  }

  /**
   * Schedule follow-up notification
   */
  scheduleFollowUp(notificationId, delay) {
    this.clearFollowUpTimer(notificationId);

    const timer = setTimeout(async () => {
      try {
        const activeNotification = this.activeNotifications.get(notificationId);

        if (activeNotification && !activeNotification.acknowledged) {
          const recipientIds = Array.isArray(activeNotification.recipients)
            ? activeNotification.recipients
            : [];

          if (recipientIds.length === 0) {
            return;
          }

          // Send follow-up notification
          const followUp = {
            ...activeNotification,
            id: `${notificationId}_followup`,
            title: `Follow-up: ${activeNotification.title}`,
            message: `This alert requires attention: ${activeNotification.message}`,
            priority: 'critical'
          };

          const recipients = await User.find({
            _id: { $in: recipientIds }
          });

          await this.sendNotification(followUp, recipients);
        }
      } catch (error) {
        console.error(`Error in follow-up notification for ${notificationId}:`, error);
      } finally {
        this.followUpTimers.delete(notificationId);
      }
    }, delay);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    this.followUpTimers.set(notificationId, timer);
  }

  /**
   * Send emergency broadcast to all crisis responders
   */
  async sendEmergencyBroadcast(broadcastData) {
    this.emit('emergency-broadcast', {
      ...broadcastData,
      priority: 'critical'
    });
  }

  /**
   * Mark notification as acknowledged (authorized recipients or admin only)
   */
  acknowledgeNotification(notificationId, userId, userRole = null) {
    if (!notificationId || !userId) {
      return false;
    }

    const notification = this.activeNotifications.get(notificationId);
    if (!notification) {
      return false;
    }

    const actorId = userId.toString();
    const isRecipient = Array.isArray(notification.recipients) &&
      notification.recipients.some(r => r && r.toString() === actorId);

    if (!isRecipient && userRole !== 'admin') {
      return false;
    }

    notification.acknowledged = true;
    notification.acknowledgedBy = userId;
    notification.acknowledgedAt = new Date();
    this.clearFollowUpTimer(notificationId);
    return true;
  }

  /**
   * Shutdown service and clear all pending timers
   */
  shutdown() {
    for (const timer of this.followUpTimers.values()) {
      clearTimeout(timer);
    }
    this.followUpTimers.clear();
    this.activeNotifications.clear();
    this.notificationQueue = [];
  }

  /**
   * Get notification statistics
   */
  async getNotificationStats(timeframe = '24h') {
    try {
      const timeMap = {
        '1h': 1,
        '24h': 24,
        '7d': 24 * 7,
        '30d': 24 * 30
      };

      const hours = timeMap[timeframe] || 24;
      const since = new Date(Date.now() - hours * 60 * 60 * 1000);

      // In production, query from Notification model
      const stats = {
        totalSent: 0,
        byType: {},
        byPriority: {},
        acknowledgmentRate: 0,
        avgResponseTime: 0
      };

      return stats;
    } catch (error) {
      console.error('Error getting notification stats:', error);
      return null;
    }
  }
}

module.exports = NotificationService;