// Route groups mark domain ownership while the API still runs in one process.
const routeGroups = {
  identity: {
    auth: require('../modules/identity/routes')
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
    messages: require('../routes/messages')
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
