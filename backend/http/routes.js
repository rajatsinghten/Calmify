const { createIdentityRouter } = require('@calmify/identity');
const { createMessagingRouter } = require('@calmify/messaging');
const { auth, jwt, validation } = require('../utils');
const { accounts } = require('../infrastructure/repositories/accounts');
const { messaging } = require('../infrastructure/repositories/messaging');
const { care } = require('../infrastructure/repositories/care');
const { safety } = require('../infrastructure/repositories/safety');
const { createRateLimitStore } = require('../infrastructure/rate-limit-store');
const { rateLimits } = require('../config/runtime');

const domainAuth = {
  requireAdmin: auth.requireAdmin,
  authenticateToken(req, res, next) {
    return auth.authenticateToken(req, res, () => {
      req.user = { _id: String(req.user._id), role: req.user.role };
      next();
    });
  }
};

// Each service process mounts only the routes in its own group.
const routeGroups = {
  identity: {
    auth: () => createIdentityRouter({
      accounts, auth: domainAuth, jwt, validation,
      rateLimitStore: createRateLimitStore,
      loginFailureLimit: rateLimits.auth
    })
  },
  care: {
    sessions: () => require('../routes/sessions'),
    questionnaires: () => require('../routes/questionnaires'),
    responses: () => require('../routes/responses'),
    results: () => require('../routes/results'),
    assessment: () => require('../routes/assessment'),
    notes: () => require('../routes/notes')
  },
  messaging: {
    messages: () => createMessagingRouter({ persistence: messaging, care, safety, auth: domainAuth, validation })
  },
  safety: {
    crisis: () => require('../routes/crisis'),
    urgent: () => require('../routes/urgent')
  },
  assistant: {
    ai: () => require('../routes/ai'),
    knowledge: () => require('../routes/knowledge'),
    chatbot: () => require('../routes/chatbot')
  },
  administration: {
    admin: () => require('../routes/admin')
  }
};

function mountRoutes(app, groups = Object.keys(routeGroups)) {
  for (const group of groups) {
    const routes = routeGroups[group];
    for (const [path, createRouter] of Object.entries(routes)) {
      app.use(`/api/${path}`, createRouter());
    }
  }
}

module.exports = { mountRoutes };
