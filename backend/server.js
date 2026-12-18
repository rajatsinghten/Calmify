require('dotenv').config();
const http = require('http');
const { port, validateStartupConfig } = require('./config/runtime');
const { getServiceConfig } = require('./config/services');
const { createServiceProxy } = require('./http/service-proxy');
const { mountRoutes } = require('./http/routes');
const { createApp } = require('./http/app');
const { connectDB, connectWithRetry, disconnectDB, isMongoConnected } = require('./infrastructure/mongo');
const { attachRealtimeGateway } = require('@calmify/messaging/realtime');
const { accounts } = require('./infrastructure/repositories/accounts');
const { messaging } = require('./infrastructure/repositories/messaging');
const { care } = require('./infrastructure/repositories/care');
const { safety } = require('./infrastructure/repositories/safety');
const { corsOriginValidator } = require('./config/cors');
const aiChatbot = require('./utils/aiChatbot');
const { closeRedis, connectRedis } = require('./infrastructure/redis');
const { createAssistantClient } = require('./infrastructure/assistant-client');
const { createInternalAssistantRouter } = require('./http/internal-assistant');
const { attachSocketCluster } = require('./infrastructure/socket-cluster');
const NotificationService = require('./utils/notificationService');

const { mode, routeGroups } = getServiceConfig(process.env);
const serviceProxy = createServiceProxy(process.env);
const localGenerator = (...args) => aiChatbot.generateAIResponse(...args);
const realtimeAssistant = createAssistantClient({ localGenerator });
let shuttingDown = false;
let closeSocketCluster = async () => {};
const app = createApp({
  isReady: () => !shuttingDown && isMongoConnected(),
  beforeRoutes: serviceProxy.middleware,
  delegatesAssistant: Boolean(process.env.ASSISTANT_SERVICE_URL),
  mountApiRoutes: app => {
    mountRoutes(app, routeGroups);
    if (mode === 'assistant' && process.env.ASSISTANT_INTERNAL_TOKEN) {
      app.use(createInternalAssistantRouter({ generateAIResponse: localGenerator }));
    }
  }
});
const server = http.createServer(app);
serviceProxy.attach(server);
const io = ((mode === 'all' && !serviceProxy.proxiesSockets) || mode === 'messaging')
  ? attachRealtimeGateway(server, {
      persistence: messaging,
      presence: accounts,
      corsOriginValidator,
      care,
      safety,
      generateAIResponse: realtimeAssistant.generate
    })
  : null;

if (io) {
  app.set('io', io);
  app.set('notificationService', new NotificationService(io));
}

const gracefulShutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  const drain = io ? callback => io.close(callback) : callback => server.close(callback);
  drain(async () => {
    try {
      await closeSocketCluster();
      await closeRedis();
      await disconnectDB();
      process.exit(0);
    } catch (error) {
      console.error('Shutdown failed:', error.name);
      process.exit(1);
    }
  });
};

if (require.main === module) {
  validateStartupConfig();
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
  server.on('error', error => {
    console.error('HTTP server failed:', error.code || error.name);
    process.exit(1);
  });
  void connectRedis();
  attachSocketCluster(io, process.env.REDIS_URL).then(close => {
    closeSocketCluster = close;
    server.listen(port, () => {
      console.log(`Server listening on port ${port} (${mode})`);
      void connectWithRetry(() => shuttingDown);
    });
  }).catch(error => {
    console.error('Socket.IO cluster startup failed:', error.name);
    process.exit(1);
  });
}

module.exports = { app, server, io, connectDB };
