const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

const outboxSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true, immutable: true },
  dedupeKey: { type: String, required: true, unique: true, immutable: true },
  type: { type: String, required: true, index: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['pending', 'processing', 'delivered', 'failed'], default: 'pending' },
  attempts: { type: Number, default: 0, min: 0 },
  maxAttempts: { type: Number, default: 8, min: 1 },
  availableAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date, default: null },
  leaseId: { type: String, default: null },
  deliveredAt: { type: Date, default: null },
  lastError: { type: String, default: null }
}, { timestamps: true, collection: 'event_outbox' });

outboxSchema.index({ status: 1, availableAt: 1 });
outboxSchema.index({ status: 1, leaseUntil: 1 });

const EventOutbox = mongoose.models.EventOutbox || mongoose.model('EventOutbox', outboxSchema);
let indexesReady;

function ensureIndexes() {
  indexesReady ??= EventOutbox.createIndexes().catch(error => {
    indexesReady = undefined;
    throw error;
  });
  return indexesReady;
}

const enqueue = async ({ type, payload, dedupeKey, maxAttempts = 8 }) => {
  if (!type || !dedupeKey) throw new Error('Outbox event type and dedupeKey are required');
  await ensureIndexes();
  const eventId = uuidv4();
  let result;
  try {
    result = await EventOutbox.updateOne(
      { dedupeKey },
      { $setOnInsert: { eventId, dedupeKey, type, payload, maxAttempts, status: 'pending', availableAt: new Date() } },
      { upsert: true }
    );
  } catch (error) {
    // A concurrent upsert may lose the unique-index race. The winner owns the
    // dedupe key, so returning its event is the correct idempotent result.
    if (error?.code !== 11000) throw error;
    result = { upsertedCount: 0 };
  }
  const event = await EventOutbox.findOne({ dedupeKey }).lean();
  return { event, inserted: result.upsertedCount === 1 };
};

const claimNext = async ({ leaseMs = 30000 } = {}) => {
  const now = new Date();
  await EventOutbox.updateMany(
    { status: 'processing', leaseUntil: { $lte: now }, $expr: { $gte: ['$attempts', '$maxAttempts'] } },
    { $set: { status: 'failed', leaseUntil: null, leaseId: null, lastError: 'Delivery lease expired' } }
  );
  const leaseId = uuidv4();
  return EventOutbox.findOneAndUpdate(
    { $expr: { $lt: ['$attempts', '$maxAttempts'] }, $or: [
      { status: 'pending', availableAt: { $lte: now } },
      { status: 'processing', leaseUntil: { $lte: now } }
    ] },
    { $set: { status: 'processing', leaseId, leaseUntil: new Date(now.getTime() + leaseMs) }, $inc: { attempts: 1 } },
    { new: true, sort: { availableAt: 1, createdAt: 1 } }
  ).lean();
};

const markDelivered = event => EventOutbox.updateOne(
  { eventId: event.eventId, status: 'processing', attempts: event.attempts, leaseId: event.leaseId },
  { $set: { status: 'delivered', deliveredAt: new Date(), leaseUntil: null, leaseId: null, lastError: null } }
);

const markFailed = async (event, error) => {
  const terminal = event.attempts >= event.maxAttempts;
  const delayMs = Math.min(60000, 1000 * (2 ** Math.max(0, event.attempts - 1)));
  return EventOutbox.updateOne(
    { eventId: event.eventId, status: 'processing', attempts: event.attempts, leaseId: event.leaseId },
    { $set: {
      status: terminal ? 'failed' : 'pending',
      availableAt: terminal ? event.availableAt : new Date(Date.now() + delayMs),
      leaseUntil: null,
      leaseId: null,
      lastError: String(error && error.message ? error.message : error).slice(0, 1000)
    } }
  );
};

module.exports = { EventOutbox, ensureIndexes, enqueue, claimNext, markDelivered, markFailed };
