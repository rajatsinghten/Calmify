const { CrisisAlert, Message } = require('../../models');
const { processMessageForCrisis } = require('../../utils/crisisDetection');
const { snapshot } = require('./snapshot');

const safety = {
  async createCrisisAlert({ user, session, severity, text, location }) {
    const alert = await CrisisAlert.create({
      user, session, severity, type: 'user-report',
      triggerContent: { text },
      metadata: { userLocation: location, socketTriggered: true }
    });
    return snapshot(await alert.populate('user', participantFields));
  },
  async processStoredMessageForCrisis(id) {
    const result = await processMessageForCrisis(await Message.findById(id).orFail());
    return snapshot(result);
  }
};

module.exports = { safety };
