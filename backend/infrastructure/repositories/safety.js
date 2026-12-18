const { CrisisAlert, Message } = require('../../models');
const { snapshot } = require('./snapshot');
const participantFields = 'username profile anonymousId role preferences';

const safety = {
  async createAlert(input) {
    const alert = await CrisisAlert.create(input);
    return snapshot(await alert.populate('user', 'username email profile preferences anonymousId'));
  },
  async resolveAlert({ id, actorId, action, notes, followUpRequired, followUpDate }) {
    const alert = await CrisisAlert.findById(id).orFail();
    await alert.resolve(actorId, action, notes, {
      followUpRequired,
      followUpDate: followUpDate ? new Date(followUpDate) : null
    });
    return snapshot(await alert.populate('user', 'username email profile preferences anonymousId'));
  },
  async escalateAlert({ id, severity, reason, actorId, actorName }) {
    const alert = await CrisisAlert.findById(id).orFail();
    await alert.escalate(severity, reason, actorId);
    if (reason) {
      const line = `Escalated by ${actorName}: ${reason}`;
      const notes = alert.response?.notes;
      alert.set('response.notes', (notes ? `${notes}\n${line}` : line).slice(0, 1000));
      await alert.save();
    }
    return snapshot(await alert.populate('user', 'username email profile preferences anonymousId'));
  },
  async patchAlert(id, fields) {
    const alert = await CrisisAlert.findById(id).orFail();
    alert.set(fields);
    await alert.save();
    return snapshot(alert);
  },
  async acknowledgePendingAlert(id, actorId) {
    return snapshot(await CrisisAlert.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status: 'acknowledged', assignedTo: actorId } },
      { new: true }
    ).populate('user', 'username email profile preferences anonymousId'));
  },
  async claimAlert(id, counselorId) {
    return snapshot(await CrisisAlert.findOneAndUpdate(
      { _id: id, status: { $in: ['pending', 'acknowledged'] }, assignedTo: null },
      { $set: { status: 'acknowledged', assignedTo: counselorId } },
      { new: true }
    ));
  },
  updateAlert(id, update, options) {
    return CrisisAlert.findByIdAndUpdate(id, update, options);
  },
  async createCrisisAlert({ user, session, severity, text, location }) {
    const alert = await CrisisAlert.create({
      user, session, severity, type: 'user-report',
      triggerContent: { text },
      metadata: { userLocation: location, socketTriggered: true }
    });
    const record = snapshot(await alert.populate('user', participantFields));
    const notificationQueued = process.env.CRISIS_NOTIFICATION_OUTBOX_ENABLED === 'true';
    if (notificationQueued) {
      const { sendEmergencyNotifications } = require('../../services/crisisNotifications');
      await sendEmergencyNotifications(record, null, { skipSystemMessage: true, throwOnError: true });
    }
    return { ...record, notificationQueued };
  },
  async processStoredMessageForCrisis(id) {
    const { processMessageForCrisis } = require('../../utils/crisisDetection');
    const result = await processMessageForCrisis(await Message.findById(id).orFail());
    return snapshot(result);
  }
};

module.exports = { safety };
