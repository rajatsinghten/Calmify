require('dotenv').config();
const http = require('http');
const { port, validateStartupConfig } = require('./config/runtime');
const { createApp } = require('./http/app');
const { connectDB, connectWithRetry, disconnectDB, isMongoConnected } = require('./infrastructure/mongo');
const { attachRealtimeGateway } = require('@calmify/messaging/realtime');
const { accounts } = require('./infrastructure/repositories/accounts');
const { messaging } = require('./infrastructure/repositories/messaging');
const { care } = require('./infrastructure/repositories/care');
const { safety } = require('./infrastructure/repositories/safety');
const { corsOriginValidator } = require('./config/cors');
const aiChatbot = require('./utils/aiChatbot');
const NotificationService = require('./utils/notificationService');

let shuttingDown = false;
const app = createApp({ isReady: () => !shuttingDown && isMongoConnected() });
const server = http.createServer(app);
const io = attachRealtimeGateway(server, {
  persistence: messaging,
  presence: accounts,
  corsOriginValidator,
  care,
  safety,
  generateAIResponse: (...args) => aiChatbot.generateAIResponse(...args)
});

app.set('io', io);
app.set('notificationService', new NotificationService(io));

const gracefulShutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  io.close(async () => {
    try {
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
  server.listen(port, () => {
    console.log(`Server listening on port ${port}`);
    void connectWithRetry(() => shuttingDown);
  });
}

module.exports = { app, server, io, connectDB };
