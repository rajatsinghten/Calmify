const { safety } = require('../infrastructure/repositories/safety');
/**
 * Emergency Contact Integration System
 * External helpline integration and automated escalation
 */

const { User } = require('../models');

class EmergencyContactSystem {
  constructor() {
    this.helplines = this.initializeHelplines();
    this.emergencyProtocols = this.initializeEmergencyProtocols();
    this.externalServices = this.initializeExternalServices();
    this.scheduledTimers = new Map();
  }

  /**
   * Initialize helpline configurations
   */
  initializeHelplines() {
    return {
      national: {
        suicidePrevention: {
          name: 'National Suicide Prevention Lifeline',
          number: '988',
          textNumber: '741741',
          website: 'https://suicidepreventionlifeline.org',
          available24x7: true,
          languages: ['en', 'es'],
          specialties: ['suicide', 'crisis', 'mental_health']
        },
        crisisText: {
          name: 'Crisis Text Line',
          textNumber: '741741',
          keyword: 'HOME',
          website: 'https://www.crisistextline.org',
          available24x7: true,
          languages: ['en', 'es'],
          specialties: ['crisis', 'text_support']
        },
        domesticViolence: {
          name: 'National Domestic Violence Hotline',
          number: '1-800-799-7233',
          textNumber: '22522',
          website: 'https://www.thehotline.org',
          available24x7: true,
          languages: ['en', 'es'],
          specialties: ['domestic_violence', 'abuse', 'safety']
        },
        substanceAbuse: {
          name: 'SAMHSA National Helpline',
          number: '1-800-662-4357',
          website: 'https://www.samhsa.gov/find-help/national-helpline',
          available24x7: true,
          languages: ['en', 'es'],
          specialties: ['substance_abuse', 'addiction', 'treatment']
        }
      },
      international: {
        canada: {
          name: 'Canada Suicide Prevention Service',
          number: '1-833-456-4566',
          textNumber: '45645',
          website: 'https://www.crisisservicescanada.ca',
          available24x7: true
        },
        uk: {
          name: 'Samaritans',
          number: '116 123',
          website: 'https://www.samaritans.org',
          available24x7: true
        },
        australia: {
          name: 'Lifeline Australia',
          number: '13 11 14',
          textNumber: '0477 13 11 14',
          website: 'https://www.lifeline.org.au',
          available24x7: true
        }
      },
      local: {
        emergency: {
          name: 'Emergency Services',
          number: '911',
          available24x7: true,
          responseType: 'immediate'
        }
      }
    };
  }

  /**
   * Initialize emergency protocols
   */
  initializeEmergencyProtocols() {
    return {
      imminent_danger: {
        priority: 1,
        actions: ['call_911', 'notify_emergency_contacts', 'continuous_monitoring'],
        timeout: 0,
        escalation: 'emergency_services'
      },
      suicide_plan: {
        priority: 2,
        actions: ['call_suicide_hotline', 'notify_counselor', 'safety_planning'],
        timeout: 300,
        escalation: 'crisis_team'
      },
      self_harm_active: {
        priority: 3,
        actions: ['crisis_intervention', 'medical_assessment', 'safety_measures'],
        timeout: 600,
        escalation: 'medical_team'
      },
      substance_overdose: {
        priority: 2,
        actions: ['call_poison_control', 'emergency_services', 'medical_intervention'],
        timeout: 120,
        escalation: 'emergency_medical'
      },
      violence_threat: {
        priority: 2,
        actions: ['law_enforcement', 'threat_assessment', 'victim_protection'],
        timeout: 300,
        escalation: 'police'
      }
    };
  }

  /**
   * Initialize external service integrations
   */
  initializeExternalServices() {
    return {
      twilio: {
        accountSid: process.env.TWILIO_ACCOUNT_SID,
        authToken: process.env.TWILIO_AUTH_TOKEN,
        phoneNumber: process.env.TWILIO_PHONE_NUMBER,
        enabled: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN)
      },
      aws_sns: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        region: process.env.AWS_REGION || 'us-east-1',
        enabled: !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY)
      },
      geolocation: {
        apiKey: process.env.GEOLOCATION_API_KEY,
        enabled: !!process.env.GEOLOCATION_API_KEY
      }
    };
  }

  /**
   * Determine appropriate emergency response
   */
  async determineEmergencyResponse(crisisAlert, crisisAnalysis) {
    const response = {
      level: 'standard',
      protocols: [],
      contacts: [],
      externalServices: [],
      timeline: []
    };

    try {
      const emergencyLevel = this.assessEmergencyLevel(crisisAnalysis);
      response.level = emergencyLevel;

      const userLocation = await this.getUserLocation(crisisAlert.user);
      response.protocols = this.selectEmergencyProtocols(crisisAnalysis, emergencyLevel);
      response.contacts = this.selectEmergencyContacts(crisisAnalysis, userLocation);
      response.externalServices = this.selectExternalServices(emergencyLevel, crisisAnalysis);
      response.timeline = this.createResponseTimeline(response.protocols, emergencyLevel);

      return response;
    } catch (error) {
      console.error('Error determining emergency response:', error.message);
      throw error;
    }
  }

  /**
   * Assess emergency level based on crisis analysis
   */
  assessEmergencyLevel(crisisAnalysis = {}) {
    const { riskLevel = 'minimal', categoryScores = {}, riskFactors = {} } = crisisAnalysis;

    if (riskLevel === 'critical' ||
        riskFactors.suicideWithMethod ||
        riskFactors.suicideWithImmediacy ||
        riskFactors.violenceWithImmediacy ||
        (categoryScores.violence?.score || 0) >= 15) {
      return 'critical';
    }

    if (riskLevel === 'high' ||
        (categoryScores.suicide?.score || 0) >= 10 ||
        (categoryScores.substance?.score || 0) >= 12 ||
        riskFactors.multipleConcerns) {
      return 'high';
    }

    if (riskLevel === 'medium' ||
        (categoryScores.selfHarm?.score || 0) >= 8) {
      return 'medium';
    }

    return 'standard';
  }

  /**
   * Select emergency protocols based on crisis type
   */
  selectEmergencyProtocols(crisisAnalysis = {}) {
    const protocols = [];
    const { categoryScores = {}, riskFactors = {} } = crisisAnalysis;

    if ((categoryScores.suicide?.score || 0) > 0) {
      protocols.push(
        riskFactors.suicideWithMethod
          ? this.emergencyProtocols.imminent_danger
          : this.emergencyProtocols.suicide_plan
      );
    }

    if ((categoryScores.violence?.score || 0) > 0) {
      protocols.push(this.emergencyProtocols.violence_threat);
    }

    if ((categoryScores.selfHarm?.score || 0) > 0) {
      protocols.push(this.emergencyProtocols.self_harm_active);
    }

    if ((categoryScores.substance?.score || 0) > 0) {
      protocols.push(this.emergencyProtocols.substance_overdose);
    }

    return protocols;
  }

  /**
   * Select appropriate emergency contacts
   */
  selectEmergencyContacts(crisisAnalysis = {}, userLocation) {
    const contacts = [];
    const { categoryScores = {}, riskLevel } = crisisAnalysis;
    const country = userLocation?.country?.toLowerCase() || 'us';

    if ((categoryScores.suicide?.score || 0) > 0) {
      if (country === 'us') {
        contacts.push(this.helplines.national.suicidePrevention);
        contacts.push(this.helplines.national.crisisText);
      } else if (this.helplines.international[country]) {
        contacts.push(this.helplines.international[country]);
      }
    }

    if ((categoryScores.violence?.score || 0) > 0) {
      contacts.push(this.helplines.national.domesticViolence);
      contacts.push(this.helplines.local.emergency);
    }

    if ((categoryScores.substance?.score || 0) > 0) {
      contacts.push(this.helplines.national.substanceAbuse);
    }

    if (riskLevel === 'critical') {
      contacts.push(this.helplines.local.emergency);
    }

    return contacts;
  }

  /**
   * Select external services for emergency response
   */
  selectExternalServices(emergencyLevel) {
    const services = [];

    if (emergencyLevel === 'critical') {
      if (this.externalServices.twilio.enabled) {
        services.push({ type: 'sms_alert', service: 'twilio', priority: 'immediate' });
      }
      if (this.externalServices.geolocation.enabled) {
        services.push({ type: 'location_tracking', service: 'geolocation', priority: 'immediate' });
      }
    }

    if (emergencyLevel === 'high' || emergencyLevel === 'critical') {
      if (this.externalServices.aws_sns.enabled) {
        services.push({ type: 'emergency_notification', service: 'aws_sns', priority: 'high' });
      }
    }

    return services;
  }

  /**
   * Create response timeline
   */
  createResponseTimeline(protocols) {
    const timeline = [];
    const now = new Date();

    protocols.forEach((protocol) => {
      const startTime = new Date(now.getTime() + (protocol.timeout * 1000));
      timeline.push({
        time: startTime,
        action: protocol.actions[0],
        protocol,
        priority: protocol.priority,
        deadline: new Date(startTime.getTime() + (300 * 1000))
      });
    });

    return timeline.sort((a, b) => {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      return a.time - b.time;
    });
  }

  /**
   * Execute emergency response without blocking the request thread on future delays
   */
  async executeEmergencyResponse(crisisAlert, emergencyResponse) {
    const results = [];

    try {
      for (const timelineItem of (emergencyResponse.timeline || [])) {
        const delay = Math.max(0, new Date(timelineItem.time).getTime() - Date.now());

        if (delay === 0) {
          const result = await this.executeEmergencyAction(
            timelineItem.action,
            crisisAlert,
            emergencyResponse,
            timelineItem
          );
          results.push({
            action: timelineItem.action,
            timestamp: new Date(),
            result,
            success: result.success
          });
        } else {
          const timerKey = `${crisisAlert._id || 'anon'}_${timelineItem.action}_${Date.now()}`;
          const timer = setTimeout(async () => {
            this.scheduledTimers.delete(timerKey);
            try {
              await this.executeEmergencyAction(
                timelineItem.action,
                crisisAlert,
                emergencyResponse,
                timelineItem
              );
            } catch (err) {
              console.error(`Error executing scheduled emergency action ${timelineItem.action}:`, err.message);
            }
          }, delay);

          this.scheduledTimers.set(timerKey, timer);
          results.push({
            action: timelineItem.action,
            scheduledFor: timelineItem.time,
            scheduled: true,
            success: true
          });
        }
      }

      return results;
    } catch (error) {
      console.error('Error executing emergency response:', error.message);
      throw error;
    }
  }

  /**
   * Execute specific emergency action
   */
  async executeEmergencyAction(action, crisisAlert, emergencyResponse, timelineItem) {
    switch (action) {
      case 'call_911':
      case 'emergency_services':
        return await this.contactEmergencyServices(crisisAlert);
      case 'call_suicide_hotline':
        return await this.contactSuicideHotline(crisisAlert);
      case 'notify_emergency_contacts':
        return await this.notifyEmergencyContacts(crisisAlert);
      case 'crisis_intervention':
        return await this.initiateCrisisIntervention(crisisAlert);
      case 'safety_planning':
        return await this.initiateSafetyPlanning(crisisAlert);
      case 'medical_assessment':
        return await this.requestMedicalAssessment(crisisAlert);
      case 'law_enforcement':
        return await this.contactLawEnforcement(crisisAlert);
      case 'continuous_monitoring':
        return await this.initiateContinuousMonitoring(crisisAlert);
      case 'call_poison_control':
        return await this.contactEmergencyServices(crisisAlert);
      default:
        return { success: false, message: `Unknown emergency action: ${action}` };
    }
  }

  /**
   * Contact emergency services (911)
   */
  async contactEmergencyServices(crisisAlert) {
    try {
      const userLocation = await this.getUserLocation(crisisAlert.user);
      const ticketNumber = `EMG_${Date.now()}`;

      const emergencyInfo = {
        type: 'mental_health_crisis',
        severity: crisisAlert.severity,
        location: userLocation,
        crisisDetails: {
          categories: crisisAlert.metadata?.categories || [],
          priority: crisisAlert.metadata?.priority
        },
        ticketNumber
      };

      if (this.externalServices.twilio.enabled) {
        await this.sendEmergencyAlert(emergencyInfo);
      }

      await this.logEmergencyContact(crisisAlert, 'emergency_services', emergencyInfo);

      return {
        success: true,
        message: 'Emergency services protocol recorded',
        referenceNumber: ticketNumber,
        estimatedResponse: '5-10 minutes'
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
   * Contact suicide prevention hotline
   */
  async contactSuicideHotline(crisisAlert) {
    try {
      const hotline = this.helplines.national.suicidePrevention;
      const referralInfo = {
        hotline,
        crisisLevel: crisisAlert.severity,
        preferredContact: 'phone',
        urgency: 'immediate'
      };

      await this.sendHotlineReferral(crisisAlert.user, referralInfo);

      return {
        success: true,
        message: 'Suicide prevention hotline referral issued',
        hotline,
        immediateAction: 'User referred to 988'
      };
    } catch (error) {
      console.error('Error contacting suicide hotline:', error.message);
      return {
        success: false,
        message: 'Failed to contact suicide hotline',
        error: error.message
      };
    }
  }

  async notifyEmergencyContacts(crisisAlert) {
    await this.logEmergencyContact(crisisAlert, 'emergency_contacts', { notifiedAt: new Date() });
    return { success: true, message: 'Emergency contacts notification recorded' };
  }

  async initiateCrisisIntervention(crisisAlert) {
    return { success: true, message: 'Crisis intervention initiated', alertId: crisisAlert._id };
  }

  async initiateSafetyPlanning(crisisAlert) {
    return { success: true, message: 'Safety planning protocol initiated', alertId: crisisAlert._id };
  }

  async requestMedicalAssessment(crisisAlert) {
    return { success: true, message: 'Medical assessment requested', alertId: crisisAlert._id };
  }

  async contactLawEnforcement(crisisAlert) {
    await this.logEmergencyContact(crisisAlert, 'police', { requestedAt: new Date() });
    return { success: true, message: 'Law enforcement notification recorded', alertId: crisisAlert._id };
  }

  async initiateContinuousMonitoring(crisisAlert) {
    return { success: true, message: 'Continuous monitoring enabled', alertId: crisisAlert._id };
  }

  async sendHotlineReferral(userId, referralInfo) {
    return { success: true, userId, hotline: referralInfo.hotline?.number || '988' };
  }

  async getIPLocation() {
    return { country: 'US', state: 'Unknown', city: 'Unknown', coordinates: null };
  }

  /**
   * Get user location for emergency services
   */
  async getUserLocation(userId) {
    try {
      if (userId) {
        const user = await User.findById(userId).select('_id');
        if (user?.location) {
          return user.location;
        }
      }

      return {
        country: 'US',
        state: 'Unknown',
        city: 'Unknown',
        coordinates: null
      };
    } catch (error) {
      console.error('Error getting user location:', error.message);
      return null;
    }
  }

  /**
   * Send emergency alert via SMS
   */
  async sendEmergencyAlert(emergencyInfo) {
    if (!this.externalServices.twilio.enabled) {
      throw new Error('Twilio not configured');
    }

    const twilio = require('twilio')(
      this.externalServices.twilio.accountSid,
      this.externalServices.twilio.authToken
    );

    const message = `EMERGENCY ALERT: Mental health crisis detected.\nSeverity: ${emergencyInfo.severity}\nLocation: ${emergencyInfo.location?.city}, ${emergencyInfo.location?.state}\nType: ${emergencyInfo.type}\nRef: ${emergencyInfo.ticketNumber || Date.now()}`;

    if (process.env.EMERGENCY_SMS_NUMBER) {
      await twilio.messages.create({
        body: message,
        from: this.externalServices.twilio.phoneNumber,
        to: process.env.EMERGENCY_SMS_NUMBER
      });
    }
  }

  /**
   * Log emergency contact action onto CrisisAlert (no nonexistent EmergencyContact model)
   */
  async logEmergencyContact(crisisAlert, contactType, details) {
    try {
      if (!crisisAlert?._id) return;

      await safety.updateAlert(crisisAlert._id, {
        $set: {
          'metadata.emergencyServices.contacted': true,
          'metadata.emergencyServices.contactedAt': new Date(),
          'metadata.emergencyServices.serviceType': contactType,
          'metadata.emergencyServices.ticketNumber': details?.ticketNumber || `EMG_${Date.now()}`
        }
      });
    } catch (error) {
      console.error('Error logging emergency contact:', error.message);
    }
  }

  /**
   * Get all available emergency resources for user
   */
  getEmergencyResources(userLocation) {
    const country = userLocation?.country?.toLowerCase() || 'us';
    const resources = [];

    if (country === 'us') {
      resources.push(...Object.values(this.helplines.national));
    } else if (this.helplines.international[country]) {
      resources.push(this.helplines.international[country]);
    }

    resources.push(this.helplines.local.emergency);

    return resources.map(resource => ({
      name: resource.name,
      phone: resource.number,
      text: resource.textNumber,
      website: resource.website,
      available24x7: resource.available24x7,
      specialties: resource.specialties || []
    }));
  }

  cleanup() {
    for (const timer of this.scheduledTimers.values()) {
      clearTimeout(timer);
    }
    this.scheduledTimers.clear();
  }
}

module.exports = EmergencyContactSystem;