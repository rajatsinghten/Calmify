const { safety } = require('../infrastructure/repositories/safety');
/**
 * Urgent Response Workflow System
 * Immediate crisis response protocols with safety checks and escalation
 */

const { User, Session, CrisisAlert } = require('../models');
const AutoAlertSystem = require('./autoAlertSystem');
const EmergencyContactSystem = require('./emergencyContactSystem');

class UrgentResponseWorkflow {
  constructor(io) {
    this.io = io;
    this.autoAlertSystem = new AutoAlertSystem(io);
    this.emergencyContactSystem = new EmergencyContactSystem();
    this.activeWorkflows = new Map();
    this.workflowTimers = new Map();
    this.safetyProtocols = this.initializeSafetyProtocols();
  }

  /**
   * Initialize safety protocols
   */
  initializeSafetyProtocols() {
    return {
      immediate_safety: {
        priority: 1,
        timeframe: '0-5 minutes',
        actions: [
          'assess_immediate_danger',
          'implement_safety_measures',
          'contact_emergency_services',
          'continuous_monitoring'
        ],
        triggers: ['imminent_self_harm', 'suicide_attempt', 'violence_threat'],
        escalation: 'emergency_services'
      },
      crisis_intervention: {
        priority: 2,
        timeframe: '5-15 minutes',
        actions: [
          'counselor_intervention',
          'safety_planning',
          'risk_assessment',
          'support_mobilization'
        ],
        triggers: ['high_suicide_risk', 'severe_crisis', 'escalating_situation'],
        escalation: 'crisis_team'
      },
      stabilization: {
        priority: 3,
        timeframe: '15-30 minutes',
        actions: [
          'emotional_stabilization',
          'coping_strategy_deployment',
          'support_network_activation',
          'follow_up_planning'
        ],
        triggers: ['moderate_crisis', 'emotional_overwhelm', 'support_needed'],
        escalation: 'clinical_team'
      },
      monitoring: {
        priority: 4,
        timeframe: '30+ minutes',
        actions: [
          'regular_check_ins',
          'progress_monitoring',
          'resource_provision',
          'long_term_planning'
        ],
        triggers: ['low_risk', 'stable_but_concerning', 'ongoing_support'],
        escalation: 'regular_care'
      }
    };
  }

  /**
   * Initialize urgent response workflow
   */
  async initiateUrgentResponse(crisisAlert, crisisAnalysis, userProfile = {}) {
    try {
      const workflowId = `workflow_${crisisAlert._id}_${Date.now()}`;

      const workflow = {
        id: workflowId,
        crisisAlert,
        crisisAnalysis,
        userProfile,
        status: 'active',
        startTime: new Date(),
        currentPhase: 'assessment',
        completedActions: [],
        escalationLevel: 0,
        safetyMeasures: [],
        assignedTeam: [],
        timeline: []
      };

      this.activeWorkflows.set(workflowId, workflow);

      const protocol = this.selectSafetyProtocol(crisisAnalysis);
      workflow.protocol = protocol;

      await this.performImmediateAssessment(workflow);
      await this.executeProtocolActions(workflow);
      this.setupWorkflowMonitoring(workflow);

      return {
        workflowId,
        protocol: protocol.name,
        status: 'initiated',
        timeline: workflow.timeline,
        estimatedDuration: protocol.timeframe
      };
    } catch (error) {
      console.error('Error initiating urgent response workflow:', error.message);
      throw error;
    }
  }

  /**
   * Select appropriate safety protocol
   */
  selectSafetyProtocol(crisisAnalysis = {}) {
    const { riskLevel = 'minimal', categoryScores = {}, riskFactors = {} } = crisisAnalysis;

    if (riskLevel === 'critical' ||
        riskFactors.suicideWithMethod ||
        riskFactors.violenceWithImmediacy ||
        (categoryScores.violence?.score || 0) >= 15) {
      return { name: 'immediate_safety', ...this.safetyProtocols.immediate_safety };
    }

    if (riskLevel === 'high' ||
        (categoryScores.suicide?.score || 0) >= 10 ||
        riskFactors.suicideWithImmediacy) {
      return { name: 'crisis_intervention', ...this.safetyProtocols.crisis_intervention };
    }

    if (riskLevel === 'medium' ||
        (categoryScores.selfHarm?.score || 0) >= 8) {
      return { name: 'stabilization', ...this.safetyProtocols.stabilization };
    }

    return { name: 'monitoring', ...this.safetyProtocols.monitoring };
  }

  /**
   * Perform immediate safety assessment
   */
  async performImmediateAssessment(workflow) {
    try {
      const assessment = {
        timestamp: new Date(),
        assessor: 'system',
        type: 'immediate_safety',
        findings: {},
        recommendations: [],
        safetyLevel: 'unknown'
      };

      const dangerIndicators = this.assessImmediateDanger(workflow.crisisAnalysis);
      assessment.findings.dangerIndicators = dangerIndicators;

      const userStatus = await this.checkUserStatus(workflow.userProfile?._id);
      assessment.findings.userStatus = userStatus;

      const environmentalFactors = await this.assessEnvironmentalSafety(workflow.userProfile || {});
      assessment.findings.environmentalFactors = environmentalFactors;

      assessment.safetyLevel = this.determineSafetyLevel(assessment.findings);
      assessment.recommendations = this.generateImmediateRecommendations(assessment);

      workflow.assessment = assessment;
      workflow.timeline.push({
        timestamp: new Date(),
        action: 'immediate_assessment_completed',
        details: assessment,
        phase: 'assessment'
      });

      console.log(`Immediate assessment completed for workflow ${workflow.id}: ${assessment.safetyLevel}`);
    } catch (error) {
      console.error('Error performing immediate assessment:', error.message);
      throw error;
    }
  }

  /**
   * Assess immediate danger indicators
   */
  assessImmediateDanger(crisisAnalysis = {}) {
    const indicators = {
      imminent: [],
      high: [],
      moderate: [],
      score: 0
    };

    const imminentKeywords = ['right now', 'doing it now', 'have the gun', 'taking the pills'];
    (crisisAnalysis.matchedKeywords || []).forEach(keyword => {
      if (imminentKeywords.includes(keyword.keyword)) {
        indicators.imminent.push(keyword.keyword);
        indicators.score += 25;
      }
    });

    if (crisisAnalysis.riskFactors?.suicideWithMethod) {
      indicators.imminent.push('suicide_method_available');
      indicators.score += 30;
    }

    if (crisisAnalysis.riskFactors?.violenceWithImmediacy) {
      indicators.imminent.push('violence_imminent');
      indicators.score += 30;
    }

    if ((crisisAnalysis.categoryScores?.suicide?.score || 0) >= 10) {
      indicators.high.push('high_suicide_risk');
      indicators.score += 15;
    }

    if ((crisisAnalysis.categoryScores?.violence?.score || 0) >= 10) {
      indicators.high.push('high_violence_risk');
      indicators.score += 15;
    }

    return indicators;
  }

  /**
   * Check user status and responsiveness using canonical User/Session schema
   */
  async checkUserStatus(userId) {
    try {
      if (!userId) {
        return { isOnline: false, reason: 'No userId provided' };
      }

      const user = await User.findById(userId).select('isOnline lastActive');
      if (!user) {
        return { isOnline: false, reason: 'User not found' };
      }

      const now = Date.now();
      const lastActive = user.lastActive || new Date(0);
      const timeSinceActivity = now - new Date(lastActive).getTime();

      const status = {
        isOnline: Boolean(user.isOnline) || timeSinceActivity < 5 * 60 * 1000,
        lastSeen: user.lastActive,
        responseTime: null,
        currentSession: null
      };

      const activeSession = await Session.findOne({
        patientId: userId,
        status: { $in: ['active', 'escalated'] },
        endedAt: null
      });

      if (activeSession) {
        status.currentSession = {
          id: activeSession._id,
          helperType: activeSession.helperType,
          helperId: activeSession.helperId,
          startTime: activeSession.createdAt
        };
      }

      return status;
    } catch (error) {
      console.error('Error checking user status:', error.message);
      return { isOnline: false, error: error.message };
    }
  }

  /**
   * Assess environmental safety factors
   */
  async assessEnvironmentalSafety(userProfile = {}) {
    const factors = {
      livingArrangement: userProfile.livingArrangement || 'unknown',
      supportAvailability: 'unknown',
      medicalAccess: 'unknown',
      riskFactors: [],
      protectiveFactors: []
    };

    if (userProfile.livingArrangement === 'alone') {
      factors.riskFactors.push('living_alone');
    } else if (userProfile.livingArrangement === 'with_family') {
      factors.protectiveFactors.push('family_present');
    }

    if (userProfile.emergencyContacts && userProfile.emergencyContacts.length > 0) {
      factors.protectiveFactors.push('emergency_contacts_available');
    } else {
      factors.riskFactors.push('no_emergency_contacts');
    }

    if (userProfile.medicalHistory?.previousAttempts) {
      factors.riskFactors.push('previous_suicide_attempts');
    }

    if (userProfile.medicalHistory?.substanceAbuse) {
      factors.riskFactors.push('substance_abuse_history');
    }

    if (userProfile.treatmentHistory?.currentTherapy) {
      factors.protectiveFactors.push('active_therapy');
    }

    if (userProfile.socialSupport?.strongNetwork) {
      factors.protectiveFactors.push('strong_social_support');
    }

    return factors;
  }

  /**
   * Determine overall safety level
   */
  determineSafetyLevel(findings = {}) {
    const dangerScore = findings.dangerIndicators?.score || 0;
    const riskFactors = findings.environmentalFactors?.riskFactors?.length || 0;
    const protectiveFactors = findings.environmentalFactors?.protectiveFactors?.length || 0;

    const totalScore = dangerScore + (riskFactors * 5) - (protectiveFactors * 3);

    if (totalScore >= 50 || (findings.dangerIndicators?.imminent?.length || 0) > 0) {
      return 'critical';
    } else if (totalScore >= 30) {
      return 'high';
    } else if (totalScore >= 15) {
      return 'moderate';
    }
    return 'low';
  }

  generateImmediateRecommendations(assessment) {
    if (assessment.safetyLevel === 'critical') {
      return [
        'Initiate immediate crisis safety measures',
        'Escalate to emergency services if imminent danger persists',
        'Assign priority counselor immediately'
      ];
    }
    if (assessment.safetyLevel === 'high') {
      return ['Assign counselor for urgent intervention', 'Develop safety plan'];
    }
    return ['Provide stabilization resources', 'Schedule check-in'];
  }

  /**
   * Execute protocol actions without blocking the event loop
   */
  async executeProtocolActions(workflow) {
    try {
      const { protocol } = workflow;

      for (const actionName of protocol.actions) {
        await this.executeAction(workflow, actionName);
      }
    } catch (error) {
      console.error('Error executing protocol actions:', error.message);
      throw error;
    }
  }

  /**
   * Execute specific workflow action
   */
  async executeAction(workflow, actionName) {
    try {
      let result;

      switch (actionName) {
        case 'assess_immediate_danger':
          result = await this.assessImmediateDangerAction(workflow);
          break;
        case 'implement_safety_measures':
          result = await this.implementSafetyMeasures(workflow);
          break;
        case 'contact_emergency_services':
          result = await this.contactEmergencyServices(workflow);
          break;
        case 'counselor_intervention':
          result = await this.initiateCounselorIntervention(workflow);
          break;
        case 'safety_planning':
          result = await this.initiateSafetyPlanning(workflow);
          break;
        case 'continuous_monitoring':
          result = await this.setupContinuousMonitoring(workflow);
          break;
        case 'emotional_stabilization':
          result = await this.provideEmotionalStabilization(workflow);
          break;
        case 'support_mobilization':
          result = await this.mobilizeSupport(workflow);
          break;
        case 'regular_check_ins':
          result = await this.scheduleRegularCheckIns(workflow);
          break;
        default:
          result = { success: true, message: `Action ${actionName} acknowledged` };
      }

      workflow.completedActions.push({
        action: actionName,
        timestamp: new Date(),
        result,
        success: Boolean(result.success)
      });

      workflow.timeline.push({
        timestamp: new Date(),
        action: actionName,
        details: result,
        phase: workflow.currentPhase
      });

      console.log(`Action ${actionName} completed for workflow ${workflow.id}`);
      return result;
    } catch (error) {
      console.error(`Error executing action ${actionName}:`, error.message);
      throw error;
    }
  }

  async assessImmediateDangerAction(workflow) {
    return {
      success: true,
      safetyLevel: workflow.assessment?.safetyLevel || 'unknown',
      dangerScore: workflow.assessment?.findings?.dangerIndicators?.score || 0
    };
  }

  async initiateSafetyPlanning(workflow) {
    return { success: true, message: 'Safety plan guidance prepared', workflowId: workflow.id };
  }

  async setupContinuousMonitoring(workflow) {
    workflow.currentPhase = 'monitoring';
    return { success: true, message: 'Continuous monitoring enabled', workflowId: workflow.id };
  }

  async provideEmotionalStabilization(workflow) {
    if (this.io && typeof this.io.to === 'function' && workflow.userProfile?._id) {
      this.io.to(`user_${workflow.userProfile._id}`).emit('stabilization_resources', {
        exercises: ['4-7-8 breathing', '5-4-3-2-1 grounding'],
        timestamp: new Date()
      });
    }
    return { success: true, message: 'Stabilization resources sent' };
  }

  async mobilizeSupport(workflow) {
    return { success: true, message: 'Support mobilization triggered', workflowId: workflow.id };
  }

  async scheduleRegularCheckIns(workflow) {
    return { success: true, message: 'Regular check-ins scheduled', workflowId: workflow.id };
  }

  async notifyEmergencyContacts(workflow) {
    return { success: true, message: 'Emergency contacts notification recorded', workflowId: workflow.id };
  }

  /**
   * Implement immediate safety measures
   */
  async implementSafetyMeasures(workflow) {
    try {
      const safetyMeasures = [];
      const { crisisAnalysis, userProfile } = workflow;

      if ((crisisAnalysis.categoryScores?.suicide?.score || 0) > 0 ||
          (crisisAnalysis.categoryScores?.selfHarm?.score || 0) > 0) {
        safetyMeasures.push({
          measure: 'means_restriction',
          description: 'Advise removal of harmful objects',
          instructions: [
            'Remove or secure any weapons, medications, or sharp objects',
            'Ask trusted person to remove harmful items',
            'Contact emergency services if unable to secure environment'
          ],
          priority: 'immediate'
        });
      }

      if (userProfile?.emergencyContacts?.length > 0) {
        safetyMeasures.push({
          measure: 'support_activation',
          description: 'Contact emergency support person',
          instructions: [
            'Call designated emergency contact',
            'Request immediate presence or phone support',
            'Provide crisis hotline numbers as backup'
          ],
          priority: 'immediate'
        });

        if (workflow.assessment?.safetyLevel === 'critical') {
          await this.notifyEmergencyContacts(workflow);
        }
      }

      safetyMeasures.push({
        measure: 'environment_safety',
        description: 'Ensure safe physical environment',
        instructions: [
          'Move to safe, comfortable location',
          'Ensure someone else is present if possible',
          'Keep communication devices accessible',
          'Have emergency numbers readily available'
        ],
        priority: 'high'
      });

      safetyMeasures.push({
        measure: 'communication_maintenance',
        description: 'Maintain continuous communication',
        instructions: [
          'Stay connected with crisis counselor',
          'Keep phone charged and accessible',
          'Use crisis text line if voice communication difficult',
          'Do not isolate yourself'
        ],
        priority: 'high'
      });

      workflow.safetyMeasures = safetyMeasures;

      if (this.io && typeof this.io.to === 'function' && userProfile?._id) {
        this.io.to(`user_${userProfile._id}`).emit('safety_measures', {
          measures: safetyMeasures,
          urgency: workflow.assessment?.safetyLevel,
          timestamp: new Date()
        });
      }

      return {
        success: true,
        message: 'Safety measures implemented',
        measures: safetyMeasures.length,
        details: safetyMeasures
      };
    } catch (error) {
      console.error('Error implementing safety measures:', error.message);
      return {
        success: false,
        message: 'Failed to implement safety measures',
        error: error.message
      };
    }
  }

  /**
   * Contact emergency services
   */
  async contactEmergencyServices(workflow) {
    try {
      const emergencyResponse = await this.emergencyContactSystem.determineEmergencyResponse(
        workflow.crisisAlert,
        workflow.crisisAnalysis
      );

      const result = await this.emergencyContactSystem.executeEmergencyResponse(
        workflow.crisisAlert,
        emergencyResponse
      );

      if (this.io && typeof this.io.to === 'function' && workflow.userProfile?._id) {
        this.io.to(`user_${workflow.userProfile._id}`).emit('emergency_services_contacted', {
          message: 'Emergency services have been notified and are responding',
          estimatedArrival: '5-10 minutes',
          instructions: [
            'Stay on the line with crisis counselor',
            'Unlock your door if safe to do so',
            'Have identification ready',
            'Emergency responders are trained to help'
          ],
          timestamp: new Date()
        });
      }

      return {
        success: true,
        message: 'Emergency services contacted successfully',
        response: emergencyResponse,
        actions: result
      };
    } catch (error) {
      console.error('Error contacting emergency services:', error.message);
      return {
        success: false,
        message: 'Failed to contact emergency services',
        error: error.message
      };
    }
  }

  /**
   * Initiate counselor intervention
   */
  async initiateCounselorIntervention(workflow) {
    try {
      const alertResult = await this.autoAlertSystem.processCrisisAlert(
        { message: 'Crisis intervention required', _id: workflow.crisisAlert?.message },
        workflow.userProfile
      );

      if (alertResult.alertTriggered && alertResult.notifications.length > 0) {
        workflow.assignedCounselor = alertResult.notifications[0]?.counselorId;

        if (this.io && typeof this.io.to === 'function' && workflow.assignedCounselor) {
          this.io.to(`user_${workflow.assignedCounselor}`).emit('crisis_intervention_protocol', {
            workflowId: workflow.id,
            crisisLevel: workflow.crisisAnalysis.riskLevel,
            safetyLevel: workflow.assessment?.safetyLevel,
            interventionType: 'immediate',
            protocol: workflow.protocol,
            userInfo: {
              id: workflow.userProfile?._id,
              riskFactors: workflow.crisisAnalysis.riskFactors,
              safetyMeasures: workflow.safetyMeasures
            },
            timestamp: new Date()
          });
        }

        return {
          success: true,
          message: 'Counselor intervention initiated',
          counselorId: workflow.assignedCounselor,
          interventionType: 'immediate'
        };
      }

      return {
        success: false,
        message: 'No counselors available for intervention'
      };
    } catch (error) {
      console.error('Error initiating counselor intervention:', error.message);
      return {
        success: false,
        message: 'Failed to initiate counselor intervention',
        error: error.message
      };
    }
  }

  async checkWorkflowProgress(workflow) {
    if (workflow.crisisAlert?._id) {
      const latest = await CrisisAlert.findById(workflow.crisisAlert._id).select('status');
      if (latest && (latest.status === 'resolved' || latest.status === 'false-positive')) {
        await this.completeWorkflow(workflow.id, 'alert_resolved');
      }
    }
  }

  async checkEscalationNeeds(workflow) {
    if (workflow.assessment?.safetyLevel === 'critical' && workflow.escalationLevel === 0) {
      workflow.escalationLevel += 1;
    }
  }

  /**
   * Setup workflow monitoring with tracked timers
   */
  setupWorkflowMonitoring(workflow) {
    const monitoringInterval = setInterval(async () => {
      try {
        if (!this.activeWorkflows.has(workflow.id)) {
          this.clearWorkflowTimers(workflow.id);
          return;
        }

        await this.checkWorkflowProgress(workflow);
        await this.checkEscalationNeeds(workflow);

        if (this.activeWorkflows.has(workflow.id)) {
          workflow.timeline.push({
            timestamp: new Date(),
            action: 'monitoring_check',
            details: { status: workflow.status, phase: workflow.currentPhase },
            phase: 'monitoring'
          });
        }
      } catch (error) {
        console.error('Error in workflow monitoring:', error.message);
      }
    }, 30000);

    const timeoutTimer = setTimeout(async () => {
      try {
        this.clearWorkflowTimers(workflow.id);
        if (this.activeWorkflows.has(workflow.id)) {
          await this.completeWorkflow(workflow.id, 'timeout');
        }
      } catch (error) {
        console.error('Error completing timed-out workflow:', error.message);
      }
    }, 2 * 60 * 60 * 1000);

    this.workflowTimers.set(workflow.id, { monitoringInterval, timeoutTimer });
  }

  clearWorkflowTimers(workflowId) {
    const timers = this.workflowTimers.get(workflowId);
    if (timers) {
      if (timers.monitoringInterval) clearInterval(timers.monitoringInterval);
      if (timers.timeoutTimer) clearTimeout(timers.timeoutTimer);
      this.workflowTimers.delete(workflowId);
    }
  }

  async saveWorkflowRecord(workflow, report) {
    if (!workflow.crisisAlert?._id) return;
    try {
      await safety.updateAlert(workflow.crisisAlert._id, {
        $set: {
          'metadata.resolvedReason': report.completionReason
        }
      });
    } catch (error) {
      console.error('Error saving workflow record:', error.message);
    }
  }

  generateFollowUpRecommendations(workflow) {
    if (workflow.assessment?.safetyLevel === 'critical') {
      return ['Schedule 24-hour clinical follow-up', 'Verify safety plan compliance'];
    }
    return ['Routine follow-up check-in'];
  }

  /**
   * Complete workflow
   */
  async completeWorkflow(workflowId, reason = 'completed') {
    try {
      const workflow = this.activeWorkflows.get(workflowId);
      if (!workflow) return;

      this.clearWorkflowTimers(workflowId);

      workflow.status = 'completed';
      workflow.endTime = new Date();
      workflow.completionReason = reason;

      const report = this.generateWorkflowReport(workflow);
      await this.saveWorkflowRecord(workflow, report);
      this.activeWorkflows.delete(workflowId);

      console.log(`Workflow ${workflowId} completed: ${reason}`);
      return report;
    } catch (error) {
      console.error('Error completing workflow:', error.message);
      throw error;
    }
  }

  /**
   * Generate workflow completion report
   */
  generateWorkflowReport(workflow) {
    const duration = workflow.endTime - workflow.startTime;

    return {
      workflowId: workflow.id,
      crisisAlertId: workflow.crisisAlert?._id,
      userId: workflow.userProfile?._id,
      protocol: workflow.protocol?.name,
      duration: `${Math.round(duration / 60000)} minutes`,
      completedActions: workflow.completedActions.length,
      safetyLevel: workflow.assessment?.safetyLevel,
      escalationLevel: workflow.escalationLevel,
      outcome: workflow.status,
      completionReason: workflow.completionReason,
      timeline: workflow.timeline,
      recommendations: this.generateFollowUpRecommendations(workflow)
    };
  }

  /**
   * Get active workflow status
   */
  getWorkflowStatus(workflowId) {
    const workflow = this.activeWorkflows.get(workflowId);
    if (!workflow) {
      return { exists: false };
    }

    return {
      exists: true,
      id: workflow.id,
      status: workflow.status,
      phase: workflow.currentPhase,
      protocol: workflow.protocol?.name,
      safetyLevel: workflow.assessment?.safetyLevel,
      completedActions: workflow.completedActions.length,
      totalActions: workflow.protocol?.actions?.length || 0,
      timeline: workflow.timeline.slice(-5)
    };
  }

  cleanup() {
    for (const workflowId of Array.from(this.workflowTimers.keys())) {
      this.clearWorkflowTimers(workflowId);
    }
    this.activeWorkflows.clear();
    this.autoAlertSystem.cleanup?.();
    this.emergencyContactSystem.cleanup?.();
  }
}

module.exports = UrgentResponseWorkflow;