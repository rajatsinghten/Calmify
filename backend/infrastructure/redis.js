const { createClient } = require('redis');

const redisUrl = process.env.REDIS_URL;
let sharedClient;
let connectPromise;
let lastErrorLogAt = 0;

const logRedisError = (error) => {
  const now = Date.now();
  if (now - lastErrorLogAt < 30_000) return;
  lastErrorLogAt = now;
  console.warn(`Redis is unavailable; using local fallbacks (${error.name || 'Error'}).`);
};

const isRedisConfigured = () => Boolean(redisUrl);

const createRedisConnection = ({ name = 'calmify' } = {}) => {
  if (!isRedisConfigured()) return undefined;

  const client = createClient({
    url: redisUrl,
    name,
    disableOfflineQueue: true,
    socket: {
      reconnectStrategy: (retries) => Math.min(250 * (retries + 1), 5_000)
    }
  });

  // node-redis requires an error listener. The caller can safely continue with
  // its in-process fallback while this client reconnects in the background.
  client.on('error', logRedisError);
  return client;
};

const getRedisClient = () => {
  if (!isRedisConfigured()) return undefined;
  if (!sharedClient) sharedClient = createRedisConnection({ name: 'calmify-rate-limit' });
  return sharedClient;
};

const connectRedis = async () => {
  const client = getRedisClient();
  if (!client || client.isReady) return client;

  if (!connectPromise) {
    connectPromise = client.connect()
      .catch((error) => {
        logRedisError(error);
        return undefined;
      })
      .finally(() => {
        connectPromise = undefined;
      });
  }

  await connectPromise;
  return client.isReady ? client : undefined;
};

const closeRedis = async () => {
  if (!sharedClient) return;
  const client = sharedClient;
  sharedClient = undefined;
  connectPromise = undefined;
  if (client.isOpen) await client.quit();
};

module.exports = {
  isRedisConfigured,
  createRedisConnection,
  getRedisClient,
  connectRedis,
  closeRedis
};
