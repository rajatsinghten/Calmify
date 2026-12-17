const { createIdentityRouter } = require('@calmify/identity');
const { createMessagingRouter } = require('@calmify/messaging');
const { auth, jwt, validation } = require('../utils');
const { processMessageForCrisis } = require('../utils/crisisDetection');
const { accounts } = require('../infrastructure/repositories/accounts');
const { messaging } = require('../infrastructure/repositories/messaging');

// Route groups mark domain ownership while the API still runs in one process.
const routeGroups = {
  identity: {
    auth: createIdentityRouter({ accounts, auth, jwt, validation })
  },
  care: {
    sessions: require('../routes/sessions'),
    questionnaires: require('../routes/questionnaires'),
    responses: require('../routes/responses'),
    results: require('../routes/results'),
    assessment: require('../routes/assessment'),
    notes: require('../routes/notes')
  },
  messaging: {
    messages: createMessagingRouter({ persistence: messaging, auth, validation, processMessageForCrisis })
  },
  safety: {
    crisis: require('../routes/crisis'),
    urgent: require('../routes/urgent')
  },
  assistant: {
    ai: require('../routes/ai'),
    chatbot: require('../routes/chatbot')
  },
  administration: {
    admin: require('../routes/admin')
  }
};

function mountRoutes(app) {
  for (const routes of Object.values(routeGroups)) {
    for (const [path, router] of Object.entries(routes)) {
      app.use(`/api/${path}`, router);
    }
  }
}

module.exports = { mountRoutes };
