const createSocketFanout = async () => {
  if (!process.env.REDIS_URL) return null;

  let createClient;
  let Emitter;
  try {
    ({ createClient } = require('redis'));
    ({ Emitter } = require('@socket.io/redis-emitter'));
  } catch (error) {
    throw new Error('Redis Socket.IO fanout requires redis and @socket.io/redis-emitter');
  }

  const publisher = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
  publisher.on('error', error => console.error('Redis event fanout error:', error.message));
  await publisher.connect();
  return {
    to: room => ({
      emit: async (event, payload) => {
        const publications = [];
        const emitter = new Emitter({
          publish(channel, message) {
            const pending = publisher.publish(channel, message);
            publications.push(pending);
            return pending;
          }
        });
        const published = emitter.to(room).emit(event, payload);
        await Promise.all(publications);
        if (published === false) throw new Error(`Socket.IO fanout was not published for ${event}`);
        return published;
      }
    }),
    close: () => publisher.quit()
  };
};

module.exports = { createSocketFanout };
