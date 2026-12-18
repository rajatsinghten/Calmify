const mongoose = require('mongoose');
const { mongoUri } = require('../config/runtime');
const { logger } = require('../config/logger');

function connectionFailure(error) {
  const errors = [error, error.cause];
  for (const server of error.reason?.servers?.values?.() ?? []) {
    errors.push(server.error, server.error?.cause);
  }
  const codes = new Set(errors.map(entry => entry?.code));
  if (codes.has(18) || codes.has(8000)) return 'authentication';
  if (codes.has('ENOTFOUND') || codes.has('EAI_AGAIN') || codes.has('ENODATA')) return 'dns';
  if ([...codes].some(code => typeof code === 'string' && (
    code.startsWith('ERR_SSL_') || code.startsWith('ERR_TLS_') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
  ))) return 'tls';
  if (error.name === 'MongooseServerSelectionError' || error.name === 'MongoServerSelectionError') {
    return 'server_selection';
  }
  return 'connection';
}

const connectDB = async () => {
  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000
  });
};

const connectWithRetry = async (isShuttingDown) => {
  for (let delay = 1000; !isShuttingDown(); delay = Math.min(delay * 2, 15000)) {
    try {
      await connectDB();
      logger.info('mongodb.connected');
      return;
    } catch (error) {
      logger.error('mongodb.connection.retry', {
        failure: connectionFailure(error),
        retryInMs: delay,
      });
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
};

const isMongoConnected = () => mongoose.connection.readyState === 1;
const disconnectDB = () => mongoose.disconnect();

module.exports = { connectDB, connectWithRetry, disconnectDB, isMongoConnected };
