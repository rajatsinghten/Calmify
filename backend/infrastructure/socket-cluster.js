async function attachSocketCluster(io, redisUrl) {
  if (!io || !redisUrl) return async () => {};

  const { createClient } = require('redis');
  const { createAdapter } = require('@socket.io/redis-adapter');
  const publisher = createClient({ url: redisUrl, disableOfflineQueue: true });
  const subscriber = publisher.duplicate();
  for (const client of [publisher, subscriber]) {
    client.on('error', error => console.error('Socket.IO Redis error:', error.name));
  }

  const close = async () => {
    await Promise.allSettled([publisher, subscriber].map(client => {
      if (client.isReady) return client.quit();
      if (client.isOpen) return client.disconnect();
    }));
  };
  try {
    await Promise.all([publisher.connect(), subscriber.connect()]);
    io.adapter(createAdapter(publisher, subscriber));
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { attachSocketCluster };
