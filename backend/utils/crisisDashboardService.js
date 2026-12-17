/**
 * Real-time Crisis Dashboard System
 * Live monitoring, session tracking, and priority escalation interface
 */

const { CrisisAlert, Session, User } = require('../models');

const ACTIVE_ALERT_STATUSES = ['pending', 'acknowledged', 'in-progress'];
const SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };

const maskUserIfAnonymous = (userObj, includePersonalInfo = false) => {
  if (!userObj || typeof userObj !== 'object') return userObj;
  if (!includePersonalInfo || userObj.preferences?.anonymousMode) {
    return {
      _id: userObj._id,
      anonymousId: userObj.anonymousId || `anon_${userObj._id}`
    };
  }
  return {
    _id: userObj._id,
    username: userObj.username,
    email: userObj.email,
    anonymousId: userObj.anonymousId
  };
};

class CrisisDashboardService {
  constructor(io) {
    this.io = io;
    this.dashboardClients = new Map();
    this.monitoringInterval = null;
    this.alertCounts = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0
    };

    this.initializeDashboard();
  }

  /**
   * Initialize dashboard monitoring
   */
  initializeDashboard() {
    this.startRealTimeMonitoring();
    this.updateDashboardData();
    console.log('Crisis Dashboard Service initialized');
  }

  /**
   * Start real-time monitoring
   */
  startRealTimeMonitoring() {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
    }

    this.monitoringInterval = setInterval(async () => {
      try {
        await this.updateDashboardData();
        await this.checkForEscalations();
        await this.updateSystemMetrics();
      } catch (error) {
        console.error('Error in dashboard monitoring:', error.message);
      }
    }, 30000);

    console.log('Real-time monitoring started');
  }

  async checkForEscalations() {
    try {
      const staleThreshold = new Date(Date.now() - 5 * 60 * 1000);
      const stalePendingAlerts = await CrisisAlert.find({
        status: 'pending',
        severity: { $in: ['high', 'critical'] },
        createdAt: { $lte: staleThreshold }
      }).select('_id severity createdAt');

      if (stalePendingAlerts.length > 0 && this.io && typeof this.io.to === 'function') {
        this.io.to('admin_room').emit('stale_crisis_alerts', {
          count: stalePendingAlerts.length,
          alertIds: stalePendingAlerts.map(a => a._id),
          timestamp: new Date()
        });
      }
    } catch (error) {
      console.error('Error checking for escalations:', error.message);
    }
  }

  async updateSystemMetrics() {
    return this.getSystemMetrics();
  }

  /**
   * Register dashboard client
   */
  registerDashboardClient(socketId, userId, role) {
    const client = {
      socketId,
      userId,
      role,
      connectedAt: new Date(),
      permissions: this.getDashboardPermissions(role)
    };

    this.dashboardClients.set(socketId, client);
    this.sendInitialDashboardData(socketId, client.permissions);
    console.log(`Dashboard client registered: ${userId} (${role})`);
  }

  /**
   * Unregister dashboard client
   */
  unregisterDashboardClient(socketId) {
    this.dashboardClients.delete(socketId);
  }

  /**
   * Get dashboard permissions based on canonical User roles
   */
  getDashboardPermissions(role) {
    const permissions = {
      admin: {
        viewAllAlerts: true,
        viewPersonalInfo: true,
        manageCounselors: true,
        accessReports: true,
        systemControls: true,
        emergencyOverride: true
      },
      counselor: {
        viewAllAlerts: false,
        viewPersonalInfo: false,
        manageCounselors: false,
        accessReports: false,
        systemControls: false,
        emergencyOverride: false
      }
    };

    return permissions[role] || permissions.counselor;
  }

  /**
   * Send initial dashboard data to client
   */
  async sendInitialDashboardData(socketId, permissions) {
    try {
      const dashboardData = await this.generateDashboardData(permissions);

      if (this.io && typeof this.io.to === 'function') {
        this.io.to(socketId).emit('dashboard_initial_data', {
          timestamp: new Date(),
          data: dashboardData,
          permissions
        });
      }
    } catch (error) {
      console.error('Error sending initial dashboard data:', error.message);
    }
  }

  /**
   * Generate comprehensive dashboard data
   */
  async generateDashboardData(permissions) {
    const data = {};

    try {
      data.crisisOverview = await this.getCrisisOverview(permissions);
      data.activeSessions = await this.getActiveSessions(permissions);
      data.counselorStatus = await this.getCounselorStatus(permissions);
      data.systemMetrics = await this.getSystemMetrics();
      data.recentActivity = await this.getRecentActivity(permissions);
      data.priorityQueue = await this.getPriorityQueue(permissions);
      data.responseMetrics = await this.getResponseMetrics();

      return data;
    } catch (error) {
      console.error('Error generating dashboard data:', error.message);
      throw error;
    }
  }

  /**
   * Get crisis alerts overview
   */
  async getCrisisOverview(permissions) {
    try {
      const now = new Date();
      const oneHourAgo = new Date(now - 60 * 60 * 1000);
      const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
      const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000);
      const twoDaysAgo = new Date(now - 48 * 60 * 60 * 1000);

      const overview = {
        activeAlerts: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
        hourlyTrends: { lastHour: 0, previousHour: 0, trend: 'stable' },
        dailyStats: { today: 0, yesterday: 0, weekAverage: 0 },
        categoryBreakdown: { suicide: 0, selfHarm: 0, violence: 0, substance: 0, other: 0 }
      };

      const activeAlerts = await CrisisAlert.find({
        status: { $in: ACTIVE_ALERT_STATUSES },
        createdAt: { $gte: oneDayAgo }
      });

      activeAlerts.forEach(alert => {
        if (overview.activeAlerts[alert.severity] !== undefined) {
          overview.activeAlerts[alert.severity]++;
        }
        overview.activeAlerts.total++;

        const categories = alert.metadata?.categories || [];
        if (categories.includes('suicide')) {
          overview.categoryBreakdown.suicide++;
        } else if (categories.includes('selfHarm')) {
          overview.categoryBreakdown.selfHarm++;
        } else if (categories.includes('violence')) {
          overview.categoryBreakdown.violence++;
        } else if (categories.includes('substance')) {
          overview.categoryBreakdown.substance++;
        } else {
          overview.categoryBreakdown.other++;
        }
      });

      const [lastHourAlerts, previousHourAlerts, todayAlerts, yesterdayAlerts] = await Promise.all([
        CrisisAlert.countDocuments({ createdAt: { $gte: oneHourAgo } }),
        CrisisAlert.countDocuments({ createdAt: { $gte: twoHoursAgo, $lt: oneHourAgo } }),
        CrisisAlert.countDocuments({ createdAt: { $gte: oneDayAgo } }),
        CrisisAlert.countDocuments({ createdAt: { $gte: twoDaysAgo, $lt: oneDayAgo } })
      ]);

      overview.hourlyTrends.lastHour = lastHourAlerts;
      overview.hourlyTrends.previousHour = previousHourAlerts;
      if (lastHourAlerts > previousHourAlerts) {
        overview.hourlyTrends.trend = 'increasing';
      } else if (lastHourAlerts < previousHourAlerts) {
        overview.hourlyTrends.trend = 'decreasing';
      }

      overview.dailyStats.today = todayAlerts;
      overview.dailyStats.yesterday = yesterdayAlerts;

      return overview;
    } catch (error) {
      console.error('Error getting crisis overview:', error.message);
      return {};
    }
  }

  /**
   * Get active sessions data using canonical Session schema fields
   */
  async getActiveSessions(permissions) {
    try {
      const activeSessions = await Session.find({
        status: { $in: ['active', 'escalated'] },
        endedAt: null
      })
        .populate('patientId', permissions.viewPersonalInfo ? 'username email anonymousId preferences' : 'anonymousId preferences')
        .populate('helperId', 'username role')
        .sort({ createdAt: -1 })
        .limit(50);

      const sessionData = {
        total: activeSessions.length,
        bySeverity: { critical: 0, severe: 0, moderate: 0, mild: 0 },
        byType: { chatbot: 0, peer: 0, counselor: 0 },
        avgDuration: 0,
        sessions: []
      };

      let totalDuration = 0;

      activeSessions.forEach(session => {
        const duration = Date.now() - new Date(session.createdAt).getTime();
        totalDuration += duration;

        if (session.helperType) {
          sessionData.byType[session.helperType] = (sessionData.byType[session.helperType] || 0) + 1;
        }
        if (session.severity && sessionData.bySeverity[session.severity] !== undefined) {
          sessionData.bySeverity[session.severity]++;
        }

        sessionData.sessions.push({
          id: session._id,
          helperType: session.helperType,
          severity: session.severity,
          patient: maskUserIfAnonymous(session.patientId, permissions.viewPersonalInfo),
          helper: session.helperId ? { _id: session.helperId._id, username: session.helperId.username, role: session.helperId.role } : null,
          duration: Math.round(duration / 60000),
          lastActivity: session.updatedAt || session.createdAt,
          status: session.status
        });
      });

      sessionData.avgDuration = activeSessions.length > 0
        ? Math.round(totalDuration / activeSessions.length / 60000)
        : 0;

      return sessionData;
    } catch (error) {
      console.error('Error getting active sessions:', error.message);
      return {};
    }
  }

  /**
   * Get counselor status data using canonical User schema fields
   */
  async getCounselorStatus(permissions) {
    try {
      if (!permissions.manageCounselors) {
        return { error: 'Insufficient permissions' };
      }

      const counselors = await User.find({
        role: { $in: ['counselor', 'admin'] },
        isActive: true
      }).select('username role isOnline lastActive');

      const statusData = {
        total: counselors.length,
        available: 0,
        busy: 0,
        offline: 0,
        overloaded: 0,
        counselors: []
      };

      const maxCapacity = 5;

      const counselorLoads = await Promise.all(
        counselors.map(async (counselor) => {
          const currentLoad = await Session.countDocuments({
            helperId: counselor._id,
            status: { $in: ['active', 'escalated'] }
          });
          return { counselor, currentLoad };
        })
      );

      counselorLoads.forEach(({ counselor, currentLoad }) => {
        let status = 'offline';
        if (counselor.isOnline) {
          if (currentLoad >= maxCapacity) {
            status = 'overloaded';
            statusData.overloaded++;
          } else if (currentLoad > 0) {
            status = 'busy';
            statusData.busy++;
          } else {
            status = 'available';
            statusData.available++;
          }
        } else {
          statusData.offline++;
        }

        statusData.counselors.push({
          id: counselor._id,
          username: counselor.username,
          role: counselor.role,
          status,
          currentLoad,
          maxCapacity,
          isOnline: counselor.isOnline,
          lastActive: counselor.lastActive,
          loadPercentage: Math.round((currentLoad / maxCapacity) * 100)
        });
      });

      return statusData;
    } catch (error) {
      console.error('Error getting counselor status:', error.message);
      return {};
    }
  }

  /**
   * Get system metrics
   */
  async getSystemMetrics() {
    try {
      const now = new Date();
      const oneHourAgo = new Date(now - 60 * 60 * 1000);

      const metrics = {
        responseTime: { average: 0, median: 0, percentile95: 0 },
        systemLoad: { cpu: 0, memory: 0, activeConnections: this.dashboardClients.size },
        alertsPerHour: 0,
        resolutionRate: 0,
        escalationRate: 0,
        timestamp: now
      };

      const recentSessions = await Session.find({
        createdAt: { $gte: oneHourAgo },
        'metadata.responseTime': { $exists: true, $ne: null }
      }).select('metadata.responseTime');

      if (recentSessions.length > 0) {
        const responseTimes = recentSessions
          .map(s => s.metadata?.responseTime)
          .filter(v => typeof v === 'number')
          .sort((a, b) => a - b);

        if (responseTimes.length > 0) {
          metrics.responseTime.average = Math.round(
            responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length
          );
          metrics.responseTime.median = responseTimes[Math.floor(responseTimes.length / 2)];
          metrics.responseTime.percentile95 = responseTimes[Math.floor(responseTimes.length * 0.95)];
        }
      }

      const [totalAlerts, resolvedAlerts, escalatedAlerts] = await Promise.all([
        CrisisAlert.countDocuments({ createdAt: { $gte: oneHourAgo } }),
        CrisisAlert.countDocuments({ createdAt: { $gte: oneHourAgo }, status: 'resolved' }),
        CrisisAlert.countDocuments({
          createdAt: { $gte: oneHourAgo },
          $or: [{ status: 'in-progress' }, { 'metadata.escalationLevel': { $gt: 0 } }]
        })
      ]);

      metrics.alertsPerHour = totalAlerts;
      metrics.resolutionRate = totalAlerts > 0 ? Math.round((resolvedAlerts / totalAlerts) * 100) : 0;
      metrics.escalationRate = totalAlerts > 0 ? Math.round((escalatedAlerts / totalAlerts) * 100) : 0;

      const memUsage = process.memoryUsage();
      metrics.systemLoad.memory = Math.round((memUsage.heapUsed / memUsage.heapTotal) * 100);

      return metrics;
    } catch (error) {
      console.error('Error getting system metrics:', error.message);
      return {};
    }
  }

  /**
   * Get recent activity
   */
  async getRecentActivity(permissions) {
    try {
      const activities = [];

      const recentAlerts = await CrisisAlert.find()
        .sort({ createdAt: -1 })
        .limit(10)
        .populate('user', permissions.viewPersonalInfo ? 'username anonymousId preferences' : 'anonymousId preferences');

      recentAlerts.forEach(alert => {
        const safeUser = maskUserIfAnonymous(alert.user, permissions.viewPersonalInfo);
        activities.push({
          type: 'crisis_alert',
          severity: alert.severity,
          user: safeUser?.username || safeUser?.anonymousId || `User ${alert.user?._id || ''}`,
          timestamp: alert.createdAt,
          status: alert.status,
          categories: alert.metadata?.categories || []
        });
      });

      const recentSessions = await Session.find()
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('patientId', permissions.viewPersonalInfo ? 'username anonymousId preferences' : 'anonymousId preferences')
        .populate('helperId', 'username');

      recentSessions.forEach(session => {
        const safePatient = maskUserIfAnonymous(session.patientId, permissions.viewPersonalInfo);
        activities.push({
          type: 'session_start',
          helperType: session.helperType,
          user: safePatient?.username || safePatient?.anonymousId || `User ${session.patientId?._id || ''}`,
          helper: session.helperId?.username || null,
          timestamp: session.createdAt,
          status: session.status
        });
      });

      return activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 15);
    } catch (error) {
      console.error('Error getting recent activity:', error.message);
      return [];
    }
  }

  /**
   * Get priority queue
   */
  async getPriorityQueue(permissions) {
    try {
      const priorityQueue = await CrisisAlert.find({
        status: { $in: ACTIVE_ALERT_STATUSES }
      })
        .sort({ createdAt: 1 })
        .limit(50)
        .populate('user', permissions.viewPersonalInfo ? 'username profile.age anonymousId preferences' : 'anonymousId preferences')
        .populate('session', 'helperType helperId status');

      priorityQueue.sort((a, b) => {
        const scoreDiff = (b.metadata?.priorityScore || 0) - (a.metadata?.priorityScore || 0);
        if (scoreDiff !== 0) return scoreDiff;
        const sevDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
        if (sevDiff !== 0) return sevDiff;
        return new Date(a.createdAt) - new Date(b.createdAt);
      });

      return priorityQueue.slice(0, 20).map(alert => ({
        id: alert._id,
        severity: alert.severity,
        priority: alert.metadata?.priority || alert.severity,
        priorityScore: alert.metadata?.priorityScore || (SEVERITY_RANK[alert.severity] || 1) * 25,
        user: maskUserIfAnonymous(alert.user, permissions.viewPersonalInfo),
        categories: alert.metadata?.categories || [],
        waitTime: Math.round((Date.now() - new Date(alert.createdAt).getTime()) / 60000),
        session: alert.session,
        timestamp: alert.createdAt
      }));
    } catch (error) {
      console.error('Error getting priority queue:', error.message);
      return [];
    }
  }

  /**
   * Get response metrics
   */
  async getResponseMetrics() {
    try {
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const metrics = {
        averageResponseTime: 0,
        criticalResponseTime: 0,
        counselorUtilization: 0,
        userSatisfaction: 0,
        escalationFrequency: 0
      };

      const sessionsWithResponse = await Session.find({
        createdAt: { $gte: oneDayAgo },
        'metadata.responseTime': { $exists: true, $ne: null }
      });

      if (sessionsWithResponse.length > 0) {
        const totalResponseTime = sessionsWithResponse.reduce(
          (sum, session) => sum + (session.metadata?.responseTime || 0),
          0
        );
        metrics.averageResponseTime = Math.round(totalResponseTime / sessionsWithResponse.length);

        const criticalSessions = sessionsWithResponse.filter(s => s.severity === 'critical');
        if (criticalSessions.length > 0) {
          const criticalResponseTime = criticalSessions.reduce(
            (sum, session) => sum + (session.metadata?.responseTime || 0),
            0
          );
          metrics.criticalResponseTime = Math.round(criticalResponseTime / criticalSessions.length);
        }
      }

      return metrics;
    } catch (error) {
      console.error('Error getting response metrics:', error.message);
      return {};
    }
  }

  /**
   * Update dashboard data and broadcast to clients
   */
  async updateDashboardData() {
    try {
      if (!this.io || typeof this.io.to !== 'function' || this.dashboardClients.size === 0) {
        return;
      }

      const updates = { timestamp: new Date() };

      for (const [socketId, client] of this.dashboardClients) {
        try {
          const dashboardData = await this.generateDashboardData(client.permissions);
          this.io.to(socketId).emit('dashboard_update', {
            ...updates,
            data: dashboardData
          });
        } catch (error) {
          console.error(`Error sending update to client ${socketId}:`, error.message);
        }
      }
    } catch (error) {
      console.error('Error updating dashboard data:', error.message);
    }
  }

  /**
   * Broadcast crisis alert to dashboard
   */
  broadcastCrisisAlert(alert, analysis) {
    const alertData = {
      type: 'new_crisis_alert',
      alert: {
        id: alert._id,
        severity: alert.severity,
        confidence: alert.triggerContent?.confidence || analysis?.confidence || 0,
        categories: alert.metadata?.categories || [],
        priority: alert.metadata?.priority || alert.severity,
        priorityScore: alert.metadata?.priorityScore || 0,
        timestamp: alert.createdAt
      },
      analysis: {
        riskLevel: analysis.riskLevel,
        categoryScores: analysis.categoryScores,
        requiresImmediate: analysis.requiresImmediate
      },
      timestamp: new Date()
    };

    if (this.io && typeof this.io.to === 'function') {
      this.io.to('admin_room').emit('crisis_alert_broadcast', alertData);
    }

    if (this.alertCounts[alert.severity] !== undefined) {
      this.alertCounts[alert.severity]++;
    }

    console.log(`Crisis alert broadcasted to dashboard: ${alert.severity} - ${alert._id}`);
  }

  /**
   * Broadcast session update
   */
  broadcastSessionUpdate(session, updateType) {
    const sessionData = {
      type: 'session_update',
      updateType,
      session: {
        id: session._id,
        helperType: session.helperType,
        status: session.status,
        severity: session.severity,
        helper: session.helperId,
        duration: session.durationMinutes,
        timestamp: new Date()
      }
    };

    if (this.io && typeof this.io.to === 'function') {
      this.io.to('admin_room').emit('session_update_broadcast', sessionData);
    }

    console.log(`Session update broadcasted: ${updateType} - ${session._id}`);
  }

  /**
   * Get dashboard statistics for reporting
   */
  async getDashboardStatistics(timeframe = '24h') {
    try {
      const now = new Date();
      let startTime;

      switch (timeframe) {
        case '1h':
          startTime = new Date(now - 60 * 60 * 1000);
          break;
        case '24h':
          startTime = new Date(now - 24 * 60 * 60 * 1000);
          break;
        case '7d':
          startTime = new Date(now - 7 * 24 * 60 * 60 * 1000);
          break;
        case '30d':
          startTime = new Date(now - 30 * 24 * 60 * 60 * 1000);
          break;
        default:
          startTime = new Date(now - 24 * 60 * 60 * 1000);
      }

      const stats = {
        timeframe,
        startTime,
        endTime: now,
        alerts: {
          total: 0,
          bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
          byCategory: { suicide: 0, selfHarm: 0, violence: 0, substance: 0, other: 0 },
          resolved: 0,
          escalated: 0
        },
        sessions: {
          total: 0,
          crisis: 0,
          regular: 0,
          averageDuration: 0,
          completed: 0
        },
        performance: {
          averageResponseTime: 0,
          counselorUtilization: 0,
          systemUptime: 0
        }
      };

      const [alerts, sessions] = await Promise.all([
        CrisisAlert.find({ createdAt: { $gte: startTime } }),
        Session.find({ createdAt: { $gte: startTime } })
      ]);

      stats.alerts.total = alerts.length;
      alerts.forEach(alert => {
        if (stats.alerts.bySeverity[alert.severity] !== undefined) {
          stats.alerts.bySeverity[alert.severity]++;
        }
        if (alert.status === 'resolved') stats.alerts.resolved++;
        if (alert.status === 'in-progress' || (alert.metadata?.escalationLevel || 0) > 0) {
          stats.alerts.escalated++;
        }

        const categories = alert.metadata?.categories || [];
        categories.forEach(category => {
          if (stats.alerts.byCategory[category] !== undefined) {
            stats.alerts.byCategory[category]++;
          } else {
            stats.alerts.byCategory.other++;
          }
        });
      });

      stats.sessions.total = sessions.length;
      let totalDuration = 0;
      sessions.forEach(session => {
        if (session.severity === 'critical' || session.severity === 'severe') {
          stats.sessions.crisis++;
        } else {
          stats.sessions.regular++;
        }

        if (session.status === 'closed') {
          stats.sessions.completed++;
          if (session.durationMinutes) totalDuration += session.durationMinutes;
        }
      });

      stats.sessions.averageDuration = stats.sessions.completed > 0
        ? Math.round(totalDuration / stats.sessions.completed)
        : 0;

      return stats;
    } catch (error) {
      console.error('Error getting dashboard statistics:', error.message);
      throw error;
    }
  }

  /**
   * Cleanup dashboard service
   */
  cleanup() {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }

    this.dashboardClients.clear();
    console.log('Crisis Dashboard Service cleaned up');
  }
}

module.exports = CrisisDashboardService;