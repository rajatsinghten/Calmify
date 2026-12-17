/**
 * Crisis Logging and Reporting System
 * Comprehensive crisis session logging, reporting, and compliance tracking
 */

const crypto = require('crypto');
const { CrisisAlert, Session, Message } = require('../models');
const fs = require('fs').promises;
const path = require('path');

const SENSITIVE_SUBSTRINGS = [
  'password', 'ssn', 'creditcard', 'personaldetails', 'personalinfo',
  'fullname', 'firstname', 'lastname', 'address', 'phone', 'email',
  'username', 'userid', 'triggercontent', 'emergencycontacts',
  'medicalhistory', 'location', 'lastip', 'token', 'secret', 'authorization'
];
const SENSITIVE_EXACT_KEYS = new Set(['user', 'message', 'content', 'text']);

class CrisisLoggingService {
  constructor() {
    this.logDirectory = path.join(process.cwd(), 'logs', 'crisis');
    this.reportsDirectory = path.join(process.cwd(), 'reports', 'crisis');
    this.complianceDirectory = path.join(process.cwd(), 'compliance', 'crisis');
    this._ephemeralEncryptionKey = null;

    this.initializeLogging();
  }

  /**
   * Derive a 32-byte AES-256 key from env or ephemeral per-process CSPRNG
   */
  getEncryptionKey() {
    const rawSecret = process.env.CRISIS_LOG_ENCRYPTION_KEY || process.env.JWT_SECRET;
    if (rawSecret) {
      return crypto.createHash('sha256').update(String(rawSecret)).digest();
    }
    if (!this._ephemeralEncryptionKey) {
      this._ephemeralEncryptionKey = crypto.randomBytes(32);
    }
    return this._ephemeralEncryptionKey;
  }

  encryptPayload(value) {
    const key = this.getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = JSON.stringify(value ?? {});
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      encrypted: true,
      algorithm: 'aes-256-gcm',
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
      ciphertext: encrypted.toString('hex')
    };
  }

  decryptPayload(envelope) {
    if (!envelope || typeof envelope !== 'object' || !envelope.encrypted) {
      return envelope;
    }
    try {
      const key = this.getEncryptionKey();
      const iv = Buffer.from(envelope.iv, 'hex');
      const authTag = Buffer.from(envelope.authTag, 'hex');
      const ciphertext = Buffer.from(envelope.ciphertext, 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      return JSON.parse(decrypted);
    } catch {
      return { redacted: true, decryptionUnavailable: true };
    }
  }

  /**
   * Initialize logging directories and configuration
   */
  async initializeLogging() {
    try {
      await this.ensureDirectoryExists(this.logDirectory);
      await this.ensureDirectoryExists(this.reportsDirectory);
      await this.ensureDirectoryExists(this.complianceDirectory);
      console.log('Crisis logging service initialized');
    } catch (error) {
      console.error('Error initializing crisis logging:', error.message);
    }
  }

  /**
   * Ensure directory exists
   */
  async ensureDirectoryExists(dirPath) {
    try {
      await fs.access(dirPath);
    } catch {
      await fs.mkdir(dirPath, { recursive: true });
    }
  }

  /**
   * Log crisis event
   */
  async logCrisisEvent(eventType, eventData, metadata = {}) {
    try {
      const sanitizedData = this.sanitizeLogData(eventData);
      const encryptionRequired = this.requiresEncryption(eventData);
      const storedData = encryptionRequired ? this.encryptPayload(sanitizedData) : sanitizedData;

      const logEntry = {
        timestamp: new Date(),
        eventType,
        eventId: `crisis_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
        sessionId: eventData?.sessionId || eventData?.session || null,
        data: storedData,
        metadata: {
          ...this.sanitizeLogData(metadata),
          source: 'crisis_logging_service',
          version: '1.1.0'
        },
        severity: this.determinLogSeverity(eventType, eventData),
        compliance: {
          dataClassification: this.classifyData(eventData),
          retentionPolicy: this.getRetentionPolicy(eventType),
          encryptionRequired
        }
      };

      // Persist log entry to JSONL file
      await this.writeLogEntry(logEntry);

      // Save safe persistence record (JSONL index fallback without nonexistent Mongoose models)
      await this.saveLogToDatabase(logEntry);

      // Check for compliance requirements
      await this.handleComplianceLogging(logEntry);

      return logEntry.eventId;
    } catch (error) {
      console.error('Error logging crisis event:', error.message);
      throw error;
    }
  }

  /**
   * Sanitize log data to remove sensitive PII/PHI information
   */
  sanitizeLogData(data, seen = new WeakSet()) {
    if (data === null || data === undefined) return data;
    if (data instanceof Date) return new Date(data.getTime());
    if (typeof data !== 'object') return data;

    // Handle Mongoose documents or BSON ObjectIds cleanly
    if (typeof data.toHexString === 'function') {
      return data.toString();
    }
    if (typeof data.toObject === 'function') {
      data = data.toObject();
    }

    if (seen.has(data)) {
      return '[CIRCULAR]';
    }
    seen.add(data);

    if (Array.isArray(data)) {
      return data.map(item => this.sanitizeLogData(item, seen));
    }

    const sanitized = {};
    for (const [key, value] of Object.entries(data)) {
      const lowerKey = key.toLowerCase();
      const isSensitive =
        SENSITIVE_EXACT_KEYS.has(lowerKey) ||
        SENSITIVE_SUBSTRINGS.some(sub => lowerKey.includes(sub));

      if (isSensitive) {
        sanitized[key] = '[REDACTED]';
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = this.sanitizeLogData(value, seen);
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized;
  }

  /**
   * Determine log severity
   */
  determinLogSeverity(eventType, eventData) {
    const criticalEvents = [
      'suicide_attempt', 'violence_threat', 'emergency_services_contacted',
      'crisis_escalation', 'safety_breach'
    ];

    const highEvents = [
      'crisis_alert_triggered', 'counselor_assigned', 'safety_plan_activated',
      'emergency_contact_notified'
    ];

    if (criticalEvents.includes(eventType)) return 'critical';
    if (highEvents.includes(eventType)) return 'high';
    if (eventData?.riskLevel === 'critical') return 'critical';
    if (eventData?.riskLevel === 'high') return 'high';

    return 'medium';
  }

  /**
   * Classify data for compliance
   */
  classifyData(data) {
    if (!data) return 'public';

    const phiIndicators = ['medical', 'diagnosis', 'treatment', 'medication', 'therapy'];
    let dataString = '';
    try {
      dataString = JSON.stringify(data).toLowerCase();
    } catch {
      dataString = '';
    }

    if (phiIndicators.some(indicator => dataString.includes(indicator))) {
      return 'phi';
    }

    if (data.userId || data.user || data.personalInfo || data.username || data.email) {
      return 'pii';
    }

    if (data.crisisLevel || data.severity || data.riskFactors) {
      return 'sensitive';
    }

    return 'internal';
  }

  /**
   * Get retention policy based on event type
   */
  getRetentionPolicy(eventType) {
    const retentionPolicies = {
      crisis_alert_triggered: '7_years',
      suicide_attempt: '10_years',
      violence_threat: '10_years',
      emergency_services_contacted: '10_years',
      counselor_assigned: '3_years',
      session_completed: '3_years',
      safety_plan_created: '5_years',
      compliance_audit: '7_years'
    };

    return retentionPolicies[eventType] || '3_years';
  }

  /**
   * Check if encryption is required
   */
  requiresEncryption(data) {
    const classification = this.classifyData(data);
    return ['phi', 'pii', 'sensitive'].includes(classification);
  }

  /**
   * Write log entry to file
   */
  async writeLogEntry(logEntry) {
    try {
      await this.ensureDirectoryExists(this.logDirectory);
      const date = new Date().toISOString().split('T')[0];
      const logFileName = `crisis_log_${date}.jsonl`;
      const logFilePath = path.join(this.logDirectory, logFileName);
      const logLine = JSON.stringify(logEntry) + '\n';
      await fs.appendFile(logFilePath, logLine, 'utf8');
    } catch (error) {
      console.error('Error writing log entry to file:', error.message);
      throw error;
    }
  }

  /**
   * Safe persistence fallback (no CrisisLog Mongoose model exists in schema)
   */
  async saveLogToDatabase(logEntry) {
    try {
      await this.ensureDirectoryExists(this.logDirectory);
      const indexFilePath = path.join(this.logDirectory, 'crisis_events_index.jsonl');
      const indexEntry = {
        eventId: logEntry.eventId,
        eventType: logEntry.eventType,
        timestamp: logEntry.timestamp,
        severity: logEntry.severity,
        sessionId: logEntry.sessionId || null,
        compliance: logEntry.compliance
      };
      await fs.appendFile(indexFilePath, JSON.stringify(indexEntry) + '\n', 'utf8');
    } catch (error) {
      console.error('Error persisting crisis log index:', error.message);
    }
  }

  /**
   * Handle compliance-specific logging
   */
  async handleComplianceLogging(logEntry) {
    try {
      if (logEntry.compliance.dataClassification === 'phi' ||
          logEntry.severity === 'critical') {
        await this.createComplianceRecord(logEntry);
      }
    } catch (error) {
      console.error('Error handling compliance logging:', error.message);
    }
  }

  /**
   * Create compliance record
   */
  async createComplianceRecord(logEntry) {
    try {
      await this.ensureDirectoryExists(this.complianceDirectory);
      const complianceRecord = {
        recordId: `compliance_${logEntry.eventId}`,
        timestamp: logEntry.timestamp,
        eventType: logEntry.eventType,
        dataClassification: logEntry.compliance.dataClassification,
        retentionPolicy: logEntry.compliance.retentionPolicy,
        accessLog: [{
          action: 'created',
          timestamp: new Date(),
          user: 'system',
          reason: 'automatic_compliance_logging'
        }],
        auditTrail: {
          created: new Date(),
          createdBy: 'crisis_logging_service',
          lastModified: new Date(),
          modifiedBy: 'crisis_logging_service'
        }
      };

      const date = new Date().toISOString().split('T')[0];
      const complianceFileName = `compliance_${date}.jsonl`;
      const complianceFilePath = path.join(this.complianceDirectory, complianceFileName);
      await fs.appendFile(complianceFilePath, JSON.stringify(complianceRecord) + '\n', 'utf8');
    } catch (error) {
      console.error('Error creating compliance record:', error.message);
    }
  }

  /**
   * Generate crisis session report (using canonical Session/Message/CrisisAlert fields and sanitization)
   */
  async generateSessionReport(sessionId, includePersonalInfo = false) {
    try {
      const session = await Session.findById(sessionId)
        .populate('patientId', includePersonalInfo ? 'username email profile.age anonymousId preferences' : 'anonymousId preferences createdAt')
        .populate('helperId', 'username role');

      if (!session) {
        throw new Error('Session not found');
      }

      const [messages, crisisAlert, crisisEvents] = await Promise.all([
        Message.find({ sessionId }).sort({ createdAt: 1 }),
        CrisisAlert.findOne({ session: sessionId }).sort({ createdAt: -1 }),
        this.getCrisisEventsBySession(String(sessionId))
      ]);

      const patientObj = session.patientId;
      const isAnon = Boolean(patientObj?.preferences?.anonymousMode);
      const safePatient = (!includePersonalInfo || isAnon)
        ? { id: patientObj?._id || session.patientId, anonymousId: patientObj?.anonymousId || null }
        : this.sanitizeLogData({
            id: patientObj._id,
            username: patientObj.username,
            age: patientObj.profile?.age
          });

      const rawReport = {
        reportId: `session_report_${sessionId}_${Date.now()}`,
        generatedAt: new Date(),
        session: {
          id: session._id,
          helperType: session.helperType,
          status: session.status,
          severity: session.severity,
          startTime: session.startedAt || session.createdAt,
          endTime: session.endedAt,
          durationMinutes: session.durationMinutes,
          outcome: session.metadata?.outcomeCategory || null
        },
        participants: {
          patient: safePatient,
          helper: session.helperId ? { id: session.helperId._id, role: session.helperId.role } : null
        },
        crisisAnalysis: crisisAlert ? {
          severity: crisisAlert.severity,
          confidence: crisisAlert.triggerContent?.confidence || 0,
          categories: crisisAlert.metadata?.categories || [],
          keywordCount: crisisAlert.triggerContent?.keywords?.length || 0,
          status: crisisAlert.status
        } : null,
        timeline: this.buildSessionTimeline(session, messages, crisisEvents),
        interventions: this.extractInterventions(session, crisisEvents),
        outcome: this.analyzeSessionOutcome(session, crisisAlert, crisisEvents),
        complianceNotes: {
          dataClassification: this.classifyData(session),
          retentionPolicy: this.getRetentionPolicy('session_completed'),
          reportClassification: includePersonalInfo && !isAnon ? 'restricted' : 'internal'
        }
      };

      const sanitizedReport = this.sanitizeLogData(rawReport);
      await this.saveReport(sanitizedReport, 'session');
      return sanitizedReport;
    } catch (error) {
      console.error('Error generating session report:', error.message);
      throw error;
    }
  }

  /**
   * Get crisis events by session
   */
  async getCrisisEventsBySession(sessionId) {
    try {
      await this.ensureDirectoryExists(this.logDirectory);
      const logFiles = await fs.readdir(this.logDirectory);
      const events = [];

      for (const file of logFiles) {
        if (file.endsWith('.jsonl') && file.startsWith('crisis_log_')) {
          const filePath = path.join(this.logDirectory, file);
          const content = await fs.readFile(filePath, 'utf8');
          const lines = content.split('\n').filter(line => line.trim());

          for (const line of lines) {
            try {
              const logEntry = JSON.parse(line);
              const decryptedData = logEntry.data?.encrypted ? this.decryptPayload(logEntry.data) : logEntry.data;
              const matchesSession =
                String(logEntry.sessionId) === String(sessionId) ||
                String(decryptedData?.sessionId) === String(sessionId) ||
                String(decryptedData?.session) === String(sessionId);

              if (matchesSession) {
                events.push({ ...logEntry, data: decryptedData });
              }
            } catch {
              continue;
            }
          }
        }
      }

      return events.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    } catch (error) {
      console.error('Error getting crisis events by session:', error.message);
      return [];
    }
  }

  /**
   * Build session timeline
   */
  buildSessionTimeline(session, messages, crisisEvents) {
    const timeline = [];

    timeline.push({
      timestamp: session.createdAt,
      type: 'session_started',
      description: `${session.helperType || 'support'} session started`,
      source: 'session'
    });

    if (session.endedAt) {
      timeline.push({
        timestamp: session.endedAt,
        type: 'session_ended',
        description: `Session ended - ${session.metadata?.outcomeCategory || 'completed'}`,
        source: 'session'
      });
    }

    crisisEvents.forEach(event => {
      timeline.push({
        timestamp: new Date(event.timestamp),
        type: event.eventType,
        description: this.getEventDescription(event),
        severity: event.severity,
        source: 'crisis_log'
      });
    });

    const messageGroups = this.groupMessagesByTime(messages);
    messageGroups.forEach(group => {
      timeline.push({
        timestamp: group.startTime,
        type: 'message_exchange',
        description: `${group.messageCount} messages exchanged`,
        details: {
          messageCount: group.messageCount,
          duration: group.duration,
          averageLength: group.averageLength
        },
        source: 'messages'
      });
    });

    return timeline.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  getEventDescription(event) {
    if (!event) return 'Crisis event recorded';
    return `${event.eventType} (${event.severity || 'medium'})`;
  }

  groupMessagesByTime(messages = []) {
    if (!Array.isArray(messages) || messages.length === 0) return [];
    const groups = [];
    const windowMs = 5 * 60 * 1000;
    let current = null;

    for (const msg of messages) {
      const ts = new Date(msg.createdAt || Date.now());
      const len = typeof msg.message === 'string' ? msg.message.length : 0;

      if (!current || (ts - current.endTime) > windowMs) {
        current = {
          startTime: ts,
          endTime: ts,
          messageCount: 1,
          totalLength: len,
          duration: 0,
          averageLength: len
        };
        groups.push(current);
      } else {
        current.endTime = ts;
        current.messageCount += 1;
        current.totalLength += len;
        current.duration = Math.round((current.endTime - current.startTime) / 1000);
        current.averageLength = Math.round(current.totalLength / current.messageCount);
      }
    }

    return groups;
  }

  assessInterventionEffectiveness(event) {
    if (event?.data?.outcome === 'resolved') return 'effective';
    if (event?.severity === 'critical') return 'urgent_follow_up';
    return 'pending_review';
  }

  determineFinalRiskLevel(crisisEvents = []) {
    if (!Array.isArray(crisisEvents) || crisisEvents.length === 0) return 'unknown';
    const last = crisisEvents[crisisEvents.length - 1];
    return last?.severity || 'unknown';
  }

  /**
   * Extract interventions from session data
   */
  extractInterventions(session, crisisEvents) {
    const interventions = [];

    crisisEvents.forEach(event => {
      if (event.eventType.includes('intervention') ||
          event.eventType.includes('safety') ||
          event.eventType.includes('emergency')) {
        interventions.push({
          timestamp: new Date(event.timestamp),
          type: event.eventType,
          description: this.getEventDescription(event),
          effectiveness: this.assessInterventionEffectiveness(event, crisisEvents),
          outcome: event.data?.outcome || 'unknown'
        });
      }
    });

    return interventions;
  }

  /**
   * Analyze session outcome
   */
  analyzeSessionOutcome(session, crisisAlert, crisisEvents) {
    const outcome = {
      status: session.metadata?.outcomeCategory || session.status || 'completed',
      crisisResolved: crisisAlert?.status === 'resolved',
      interventionsUsed: crisisEvents.filter(e => e.eventType.includes('intervention')).length,
      escalationsRequired: crisisEvents.filter(e => e.eventType.includes('escalation')).length,
      safetyMeasuresImplemented: crisisEvents.filter(e => e.eventType.includes('safety')).length,
      followUpRequired: Boolean(crisisAlert?.response?.followUpRequired),
      riskLevel: {
        initial: crisisAlert?.severity || 'unknown',
        final: this.determineFinalRiskLevel(crisisEvents)
      }
    };

    const lastCrisisEvent = crisisEvents
      .filter(e => e.eventType.includes('crisis'))
      .slice(-1)[0];

    if (lastCrisisEvent && lastCrisisEvent.data?.status === 'resolved') {
      outcome.crisisResolved = true;
    }

    return outcome;
  }

  async checkComplianceViolations(report, logs) {
    const violations = [];
    for (const log of logs) {
      if (['phi', 'pii', 'sensitive'].includes(log.compliance?.dataClassification) &&
          !log.compliance?.encryptionRequired) {
        violations.push({
          eventId: log.eventId,
          issue: 'Sensitive event logged without encryption flag'
        });
      }
    }
    report.summary.complianceViolations = violations;
  }

  generateComplianceRecommendations(report) {
    const recommendations = [];
    if (report.summary.complianceViolations?.length > 0) {
      recommendations.push('Review unencrypted sensitive log entries and ensure CRISIS_LOG_ENCRYPTION_KEY is configured.');
    }
    if (report.summary.criticalEvents > 0) {
      recommendations.push('Audit critical event response times and verify counselor follow-up completion.');
    }
    return recommendations;
  }

  /**
   * Generate compliance audit report
   */
  async generateComplianceAuditReport(startDate, endDate) {
    try {
      const report = {
        reportId: `compliance_audit_${Date.now()}`,
        generatedAt: new Date(),
        period: { startDate, endDate },
        summary: {
          totalCrisisEvents: 0,
          phiEvents: 0,
          criticalEvents: 0,
          complianceViolations: [],
          dataRetentionStatus: {},
          accessAudit: {}
        },
        details: {
          eventsByType: {},
          severityDistribution: {},
          retentionCompliance: {},
          accessPatterns: {}
        },
        recommendations: []
      };

      const logs = await this.getCrisisLogsByDateRange(startDate, endDate);
      report.summary.totalCrisisEvents = logs.length;

      logs.forEach(log => {
        if (log.compliance?.dataClassification === 'phi') {
          report.summary.phiEvents++;
        }
        if (log.severity === 'critical') {
          report.summary.criticalEvents++;
        }
        report.details.eventsByType[log.eventType] =
          (report.details.eventsByType[log.eventType] || 0) + 1;
        report.details.severityDistribution[log.severity] =
          (report.details.severityDistribution[log.severity] || 0) + 1;
      });

      await this.checkComplianceViolations(report, logs);
      report.recommendations = this.generateComplianceRecommendations(report);

      await this.saveReport(report, 'compliance_audit');
      return report;
    } catch (error) {
      console.error('Error generating compliance audit report:', error.message);
      throw error;
    }
  }

  /**
   * Get crisis logs by date range
   */
  async getCrisisLogsByDateRange(startDate, endDate) {
    try {
      await this.ensureDirectoryExists(this.logDirectory);
      const logs = [];
      const logFiles = await fs.readdir(this.logDirectory);
      const start = new Date(startDate);
      const end = new Date(endDate);

      for (const file of logFiles) {
        if (file.endsWith('.jsonl') && file.startsWith('crisis_log_')) {
          const filePath = path.join(this.logDirectory, file);
          const content = await fs.readFile(filePath, 'utf8');
          const lines = content.split('\n').filter(line => line.trim());

          for (const line of lines) {
            try {
              const logEntry = JSON.parse(line);
              const logDate = new Date(logEntry.timestamp);

              if (logDate >= start && logDate <= end) {
                const decryptedData = logEntry.data?.encrypted ? this.decryptPayload(logEntry.data) : logEntry.data;
                logs.push({ ...logEntry, data: decryptedData });
              }
            } catch {
              continue;
            }
          }
        }
      }

      return logs.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    } catch (error) {
      console.error('Error getting crisis logs by date range:', error.message);
      return [];
    }
  }

  /**
   * Save report to file system
   */
  async saveReport(report, reportType) {
    try {
      await this.ensureDirectoryExists(this.reportsDirectory);
      const date = new Date().toISOString().split('T')[0];
      const reportFileName = `${reportType}_${report.reportId}_${date}.json`;
      const reportFilePath = path.join(this.reportsDirectory, reportFileName);

      await fs.writeFile(reportFilePath, JSON.stringify(report, null, 2), 'utf8');
      console.log(`Report saved: ${reportFileName}`);
    } catch (error) {
      console.error('Error saving report:', error.message);
      throw error;
    }
  }

  /**
   * Get real-time crisis statistics
   */
  async getRealTimeCrisisStats() {
    try {
      const now = new Date();
      const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

      const stats = {
        last24Hours: {
          totalEvents: 0,
          criticalEvents: 0,
          interventions: 0,
          escalations: 0,
          resolutions: 0
        },
        currentStatus: {
          activeAlerts: 0,
          activeSessions: 0,
          availableCounselors: 0,
          systemLoad: 0
        },
        trends: {
          eventFrequency: 'stable',
          severityTrend: 'stable',
          responseTime: 'normal'
        }
      };

      const recentLogs = await this.getCrisisLogsByDateRange(oneDayAgo, now);
      stats.last24Hours.totalEvents = recentLogs.length;

      recentLogs.forEach(log => {
        if (log.severity === 'critical') {
          stats.last24Hours.criticalEvents++;
        }
        if (log.eventType.includes('intervention')) {
          stats.last24Hours.interventions++;
        }
        if (log.eventType.includes('escalation')) {
          stats.last24Hours.escalations++;
        }
        if (log.eventType.includes('resolution')) {
          stats.last24Hours.resolutions++;
        }
      });

      stats.currentStatus.activeAlerts = await CrisisAlert.countDocuments({
        status: { $in: ['pending', 'acknowledged', 'in-progress'] }
      });
      stats.currentStatus.activeSessions = await Session.countDocuments({
        status: { $in: ['active', 'escalated'] },
        endedAt: null
      });

      return stats;
    } catch (error) {
      console.error('Error getting real-time crisis stats:', error.message);
      throw error;
    }
  }

  /**
   * Archive old logs based on retention policy
   */
  async archiveOldLogs() {
    try {
      await this.ensureDirectoryExists(this.logDirectory);
      const archiveDate = new Date();
      archiveDate.setFullYear(archiveDate.getFullYear() - 1);

      const logFiles = await fs.readdir(this.logDirectory);
      let archivedFiles = 0;

      for (const file of logFiles) {
        if (file.endsWith('.jsonl')) {
          const filePath = path.join(this.logDirectory, file);
          const stats = await fs.stat(filePath);

          if (stats.mtime < archiveDate) {
            const archiveDir = path.join(this.logDirectory, 'archive');
            await this.ensureDirectoryExists(archiveDir);
            const archivePath = path.join(archiveDir, file);
            await fs.rename(filePath, archivePath);
            archivedFiles++;
          }
        }
      }

      console.log(`Archived ${archivedFiles} old log files`);
    } catch (error) {
      console.error('Error archiving old logs:', error.message);
    }
  }
}

module.exports = CrisisLoggingService;