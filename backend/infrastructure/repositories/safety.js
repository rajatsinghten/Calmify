const { CrisisAlert, Message } = require('../../models');
const { snapshot } = require('./snapshot');

const safety = {
  createAlert(input) {
    return CrisisAlert.create(input);
  },
  saveAlert(alert) {
    return alert.save();
  },
  resolveAlert(alert, ...details) {
    return alert.resolve(...details);
  },
  escalateAlert(alert, severity, reason, actorId) {
    return alert.escalate(severity, reason, actorId);
  },
  acknowledgePendingAlert(id, actorId) {
    return CrisisAlert.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status: 'acknowledged', assignedTo: actorId } },
      { new: true }
    ).populate('user', 'username email profile preferences anonymousId');
  },
  claimAlert(id, counselorId) {
    return CrisisAlert.findOneAndUpdate(
      { _id: id, status: { $in: ['pending', 'acknowledged'] }, assignedTo: null },
      { $set: { status: 'acknowledged', assignedTo: counselorId } },
      { new: true }
    );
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
    return snapshot(await alert.populate('user', participantFields));
  },
  async processStoredMessageForCrisis(id) {
    const { processMessageForCrisis } = require('../../utils/crisisDetection');
    const result = await processMessageForCrisis(await Message.findById(id).orFail());
    return snapshot(result);
  }
};

module.exports = { safety };
