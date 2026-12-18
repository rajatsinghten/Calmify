const groups = {
  identity: ['identity'],
  messaging: ['messaging'],
  safety: ['safety'],
  assistant: ['assistant']
};

function getServiceConfig(env) {
  const mode = env.BACKEND_SERVICE || 'all';
  if (mode !== 'all' && !Object.hasOwn(groups, mode)) {
    throw new Error('BACKEND_SERVICE must be all, identity, messaging, safety, or assistant');
  }
  if (mode !== 'all' && ['IDENTITY', 'MESSAGING', 'SAFETY', 'ASSISTANT'].some(
    service => env[service + '_SERVICE_URL']
  )) {
    throw new Error('Service proxy URLs belong on the frontend API gateway');
  }
  return { mode, routeGroups: groups[mode] };
}

module.exports = { getServiceConfig };
