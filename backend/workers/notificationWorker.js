require('dotenv').config();
const { connectWithRetry, disconnectDB } = require('../infrastructure/mongo');
const { EventWorker } = require('../infrastructure/events/worker');
const { ensureIndexes } = require('../infrastructure/events/outbox');
const { createSocketFanout } = require('../infrastructure/events/socketFanout');
const { CrisisAlert } = require('../models');
const { sendEmergencyNotifications } = require('../services/crisisNotifications');

let stopping = false;
let worker;
let fanout;

const start = async () => {
  await connectWithRetry(() => stopping);
  if (stopping) return;
  await ensureIndexes();
  if (stopping) return;
  fanout = await createSocketFanout();
  if (!fanout) throw new Error('REDIS_URL is required for the notification worker Socket.IO fanout');
  worker = new EventWorker({
    handlers: {
      'crisis.notification.requested': async ({ alertId }, event) => {
        const alert = await CrisisAlert.findById(alertId).populate('user', 'username email profile preferences anonymousId').orFail();
        await sendEmergencyNotifications(alert, fanout, {
          skipOutbox: true,
          skipSystemMessage: true,
          deliveryId: event.eventId,
          throwOnError: true
        });
      }
    },
    pollMs: Number(process.env.EVENT_WORKER_POLL_MS) || 1000,
    leaseMs: Number(process.env.EVENT_WORKER_LEASE_MS) || 30000
  });
  worker.start();
  console.log('Notification outbox worker started');
};

const stop = async () => {
  if (stopping) return;
  stopping = true;
  if (worker) await worker.stop();
  if (fanout) await fanout.close();
  await disconnectDB();
};

if (require.main === module) {
  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());
  start().catch(error => { console.error('Notification worker failed:', error.message); process.exit(1); });
}

module.exports = { start, stop };
