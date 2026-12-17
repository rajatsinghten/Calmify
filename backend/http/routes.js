const { createIdentityRouter } = require('@calmify/identity');
const { createMessagingRouter } = require('@calmify/messaging');
const { auth, jwt, validation } = require('../utils');
const { accounts } = require('../infrastructure/repositories/accounts');
const { messaging } = require('../infrastructure/repositories/messaging');
const { care } = require('../infrastructure/repositories/care');
const { safety } = require('../infrastructure/repositories/safety');

const domainAuth = {
  requireAdmin: auth.requireAdmin,
  authenticateToken(req, res, next) {
    return auth.authenticateToken(req, res, () => {
      req.user = { _id: String(req.user._id), role: req.user.role };
      next();
    });
  }
};

// Route groups mark domain ownership while the API still runs in one process.
const routeGroups = {
  identity: {
    auth: createIdentityRouter({ accounts, auth: domainAuth, jwt, validation })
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
    messages: createMessagingRouter({ persistence: messaging, care, safety, auth: domainAuth, validation })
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
